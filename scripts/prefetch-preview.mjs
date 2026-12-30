// Deterministic pre-fill of docs/data/matches/<slug>.json for upcoming fixtures
// that don't have a full research pack yet. NO AI — no hallucination risk, no
// AI-token cost. Everything comes from API-Football (api-sports.io v3):
//
//   - full squad for both teams (shirt no., age, nationality, height, weight,
//     role and current-season stats: goals, assists, minutes, appearances,
//     cards, rating)
//   - head coach: name, age, nationality, managerial career, tenure start
//   - injuries / suspensions -> teams.<side>.absences[]
//   - referee name, venue (name / city / capacity)
//   - the confirmed lineup + formation, once API-Football publishes it (usually
//     ~1h before kickoff)
//   - league standings row + home/away split -> teams.<side>.form
//   - a form guide (last ~6 results, this team's perspective) -> form.recent
//   - Opta-style team aggregates (goal-timing split, clean sheets, penalty
//     share, formations used, biggest streak) -> form.stats
//   - head-to-head (last meetings + W-D-L summary) -> h2h
//   - a short club-history career string per player -> squad[].career
//     (players/teams, then rebuilt from transfers?player= so loans and short spells show up; capped per run)
//   - the coach's trophy record (competition, season, place) -> coach.trophies[]
//   - transfers in/out within the current window, with fee when disclosed ->
//     teams.<side>.mercatoIn[] / mercatoOut[]
//   - API-Football's own algorithmic pre-match model (win/draw/away percent,
//     an advice string, attack/defence/form/poisson comparison) -> predictions
//   - raw dated RSS headlines, from curated per-league outlet feeds
//     (scripts/news-sources.mjs), Inoreader web feeds for sites with no RSS
//     of their own (official league sites, Goal.com, footmercato.net,
//     Gazzetta, Superliga.ro — optional, needs INOREADER_APP_ID/APP_KEY/
//     REFRESH_TOKEN), plus a Google News search per team ->
//     teams.<side>.newsCandidates[] (no key besides Inoreader's)
//   - kickoff-hour weather forecast at the venue -> venue.weather (Open-Meteo,
//     free, no key — geocoded from venue.city)
//
// predictions and coach.trophies are numbers/facts computed or recorded by
// the provider itself, not written by a model — same "no invented facts"
// guarantee as everything else here.
//
// The file is written schema-valid with "partial": true. The match-data-json
// skill later upgrades the SAME file with the editorial layer and removes the
// flag. Nothing here ever sets fixtures.json `ready`.
//
// Even once a pack is "ready" (editorial pass done), this script keeps
// running against it every day within 72h of kickoff to refresh whatever
// only becomes accurate/available that close in: referee, confirmed XI, kit
// colours, weather, and fresher news headlines (added alongside, not instead
// of, any curated news[] the editorial pass already wrote).
//
// Per-team squads are cached at docs/data/teams/<teamId>.json (TTL 3 days).
// Standings, team stats, H2H, player careers and coach trophies are cached in
// docs/data/teams/_afcache.json (2 / 2 / 14 / 30 / 60 days). predictions and
// weather are refetched each run in that window (both change hourly/daily);
// geocoded venue coordinates are cached forever.
//
// Requires Node 18+ (global fetch) and env APIFOOTBALL_KEY.
// Run daily by .github/workflows/prefetch-preview.yml, after refresh-fixtures.

import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { NEWS_SOURCES } from './news-sources.mjs';
import { relevantNews, googleNewsSearches } from './lib/news.mjs';
import { cleanCareerString, isNationalName } from './lib/career.mjs';
import { cc3, isCountryName } from './lib/nations.mjs';
import { applyNatAnswer } from './lib/nat-team.mjs';
import { syncKickoff } from './lib/fixture-pack.mjs';
import { isFinished, parseDetails, lastMatchesQuery, nextMatchesQuery } from './lib/fixture-details.mjs';
import { statRowFor, takeStats, sameCompetition, resultSinceFetch, lastPlayedDate, kickedOff } from './lib/season-stats.mjs';
import { currentLoans, applyLoanList, loanFromCareer } from './lib/loans.mjs';
import { computeWatch } from './lib/watch.mjs';
import { serializeCache, pruneCache, touchUsed } from './lib/api-cache.mjs';
import { applyCoachChanges, samePerson } from './lib/coach-changes.mjs';
import { computeLinkLines, formatHonours, formatInjuries, xiPlayers, applyAges, decodeDeep, applyAbsenceStatus, applyLineupNumbers, careerFromTransfers, applyStoredFacts } from './lib/enrich-pack.mjs';

const HOST = 'https://v3.football.api-sports.io';
const API_KEY = process.env.APIFOOTBALL_KEY;
if (!API_KEY) {
  console.error('Missing APIFOOTBALL_KEY env var.');
  process.exit(1);
}
const HEADERS = { 'x-apisports-key': API_KEY };

const DAYS_AHEAD = 6;
// PITCH_FACTS_ONLY=1: only national teams and loans for the matches of the next PITCH_DAYS days (a few hundred calls at
// most, safe to run on a match day)
const PITCH_FACTS_ONLY = !!process.env.PITCH_FACTS_ONLY;
const PITCH_DAYS = process.env.PITCH_DAYS ? Number(process.env.PITCH_DAYS) : DAYS_AHEAD;   // 0 = today only
const SQUAD_TTL_DAYS = 3;
const STANDINGS_TTL = 1;   // a new day is a new table: England plays twice a week, two days left it a round behind
const TEAMSTATS_TTL = 1;
const H2H_TTL = 14;
const CAREER_TTL = 30;
const CAREER_EMPTY_TTL = 7;   // a cached "no career" result is re-checked this often
const TRANSFERS_TTL = 7;
const TRANSFER_WINDOW_DAYS = 120; // covers a full summer (or winter) window without dragging in older history
const AF_CALL_BUDGET = 5500;   // ceiling on the 7500/day Pro tier (refresh-fixtures uses ~8, build-match-data 0)
const AF_THROTTLE_MS = 250;    // ~240 req/min, under the 300/min Pro limit
// One-off catch-up mode: re-fetch h2h.recent[] / teams.<side>.form.recent[]
// for EVERY already-"ready" match file (not just upcoming ones), so the
// `formation` / `events` fields added after those packs were built get
// filled in too. Normal daily runs never need this -- a fresh match only
// gets h2h/form once, while still partial, and that one fetch already
// includes formation/events going forward. Set BACKFILL_HISTORY=1 to run it
// (see the "Backfill match history" step in prefetch-preview.yml).
const BACKFILL_HISTORY = !!process.env.BACKFILL_HISTORY;
// transfers?player= per player (full club history with loans, see applyTransferCareers). Each call is cached 30
// days, so this is a one-time catch-up of the squads in upcoming packs, nearest kick-off and starters first.
const TRANSFER_CAREER_BUDGET = Number(process.env.TRANSFER_CAREER_BUDGET) || 250;
const CAREER_MAX_PLAYERS = 30; // per team, per match — cache careers for the full normal squad, not only the likely XI

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = ROOT + 'docs/data/fixtures.json';
const MATCHES_DIR = ROOT + 'docs/data/matches';
const TEAMS_DIR = ROOT + 'docs/data/teams';
const PREVIEWS = ROOT + 'docs/data/previews.json';
const CACHE_FILE = `${TEAMS_DIR}/_afcache.json`;
const PLAYERS_DIR = ROOT + 'docs/data/players';

const SOURCE = {
  name: 'API-Football (api-sports.io)',
  url: 'https://www.api-football.com/',
};

const AF_LEAGUE_ID = {
  'Premier League': 39, 'Ligue 1': 61, 'LaLiga': 140, 'Serie A': 135,
  'Bundesliga': 78, '2. Bundesliga': 79, 'Superliga': 283, 'Liga 2': 284,
  'Coppa Italia': 137,
  'Champions League': 2, 'Europa League': 3, 'Conference League': 848,
  'Primeira Liga': 94, 'Cupa României': 285, 'AFC Champions League': 17,
};

/* ---------- small helpers ---------- */
function todayISO() { return new Date().toISOString(); }
function todayDate() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' }); }
function daysBetween(a, b) { return Math.round((new Date(a) - new Date(b)) / 86400000); }
function num(v) { const n = parseInt(v, 10); return Number.isNaN(n) ? null : n; }
function fnum(v) { const n = parseFloat(v); return Number.isNaN(n) ? null : n; }
function has(v) { return v != null && v !== '' && v !== 'n/d'; }
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

function currentSeason(d = new Date()) {
  const y = d.getFullYear();
  return d.getMonth() >= 6 ? y : y - 1;
}

function readJSON(path) {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'));
    decodeDeep(j);   // "O&apos;Nien" -> "O'Nien" (see decodeText())
    return j;
  } catch { return null; }
}
function writeJSON(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  decodeDeep(obj);   // never write "&apos;"-style entities (names from the API)
  writeFileSync(path, JSON.stringify(obj, null, 2) + '\n');
}

// The API cache is committed to the repo (GitHub refuses a file over 100 MB): saved compact, one entry per
// line, and with the entries nobody asks for any more dropped (see scripts/lib/api-cache.mjs).
function saveCache(cache) {
  const gone = pruneCache(cache, todayDate());
  const n = gone.fixtureDetails + gone.h2h + gone.careers;
  if (n) console.log(`  cache: dropped ${gone.fixtureDetails} unused fixture(s), ${gone.h2h} old head-to-head(s), ${gone.careers} old career(s)`);
  decodeDeep(cache);   // same rule as writeJSON(): no entities, no double-encoded letters
  mkdirSync(dirname(CACHE_FILE), { recursive: true });
  writeFileSync(CACHE_FILE, serializeCache(cache));
}

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD')
    .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
}

/* ---------- API-Football client ---------- */
let _calls = 0;
let _last = 0;
async function af(path, params) {
  if (_calls >= AF_CALL_BUDGET) { console.error(`  af: call budget reached, skipping ${path}`); return null; }
  const qs = Object.entries(params || {})
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const url = `${HOST}/${path}${qs ? '?' + qs : ''}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const gap = Date.now() - _last;
    if (gap < AF_THROTTLE_MS) await sleep(AF_THROTTLE_MS - gap);
    _calls++;
    _last = Date.now();
    let r;
    try {
      r = await fetch(url, { headers: HEADERS });
    } catch (e) {
      console.error(`  af ${path}: ${e.message}`);
      return null;
    }
    if ((r.status === 429 || r.status >= 500) && attempt < 2) { await sleep(1500); continue; }
    if (!r.ok) { console.error(`  af ${path}: HTTP ${r.status}`); return null; }
    let j;
    try { j = await r.json(); } catch { return null; }
    const errs = j && j.errors;
    const errCount = Array.isArray(errs) ? errs.length : (errs ? Object.keys(errs).length : 0);
    if (errCount) {
      console.error(`  af ${path}: ${JSON.stringify(errs)}`);
      return null;
    }
    decodeDeep(j);   // before any name is matched or copied (entities, double-encoded letters)
    return j;   // { response, paging, results, ... }
  }
  return null;
}

/* ---------- country name -> FIFA 3-letter code ----------
   API-Football returns full country names ("Netherlands"); the schema wants a
   3-letter code. This covers the football nations that actually turn up in our
   eight leagues; anything unmapped falls back to the first three letters. */
function looksNational(teamName) {
  const k = String(teamName || '').toLowerCase().trim();
  if (/\bu-?\d{2}\b/.test(k) || /\bolympic|olympics\b/.test(k)) return true;
  return isCountryName(teamName) || isNationalName(teamName);
}

/* ---------- role mapping ---------- */
const ROLE_BY_POS = { goalkeeper: 'GK', defender: 'DEF', midfielder: 'MID', attacker: 'ATT' };
function roleFrom(position) {
  const k = String(position || '').toLowerCase();
  return ROLE_BY_POS[k] || 'MID';
}

/* ---------- squad (players/squads + players) ---------- */
function statsFrom(row) {
  if (!row) return null;
  const g = row.games || {}, go = row.goals || {}, c = row.cards || {};
  // The bulk players?team= call already returns these sub-objects for every
  // squad member alongside games/goals/cards -- no extra API call needed to
  // capture them.
  const sh = row.shots || {}, ps = row.passes || {}, tk = row.tackles || {},
    du = row.duels || {}, dr = row.dribbles || {}, fo = row.fouls || {}, pen = row.penalty || {};
  const red = (num(c.red) || 0) + (num(c.yellowred) || 0);
  const s = {
    goals: num(go.total), assists: num(go.assists),
    minutes: num(g.minutes), apps: num(g.appearences),
    yellow: num(c.yellow), red: red || null,
    rating: num(g.appearences) ? fnum(g.rating) : null,   // a 0-app "rating" of 0 is noise
    conceded: num(go.conceded), saves: num(go.saves),
    shotsTotal: num(sh.total), shotsOn: num(sh.on),
    passesTotal: num(ps.total), passesKey: num(ps.key), passesAccuracy: num(ps.accuracy),
    tacklesTotal: num(tk.total), tacklesBlocks: num(tk.blocks), tacklesInterceptions: num(tk.interceptions),
    duelsTotal: num(du.total), duelsWon: num(du.won),
    dribblesAttempts: num(dr.attempts), dribblesSuccess: num(dr.success), dribblesPast: num(dr.past),
    foulsDrawn: num(fo.drawn), foulsCommitted: num(fo.committed),
    // API-Football spells this field "commited" (one T) in its own response;
    // we correct the spelling in our own schema.
    penaltyWon: num(pen.won), penaltyCommitted: num(pen.commited),
    penaltyScored: num(pen.scored), penaltyMissed: num(pen.missed), penaltySaved: num(pen.saved),
  };
  return Object.values(s).some((v) => v != null) ? s : null;
}

// API-Football's registered squad role is the best primary-position signal. A
// player can also have a different games.position in another competition; keep
// the distinct values so the UI can surface that versatility without AI calls.
function positionCode(position) {
  const raw = String(position || '').trim();
  const k = raw.toLowerCase();
  if (!raw) return null;
  if (k === 'goalkeeper') return 'GK';
  if (k === 'defender') return 'DEF';
  if (k === 'midfielder') return 'MID';
  if (k === 'attacker') return 'ATT';
  return raw;
}
function positionsFrom(position, row) {
  const raw = [position].concat(((row && row.statistics) || []).map((s) => s && s.games && s.games.position));
  return [...new Set(raw.map(positionCode).filter(Boolean))];
}

// API-Football's own `name` field is inconsistent: for well-known players
// it's already abbreviated ("B. Samba"), for fringe/academy players it's
// already a normal full name ("António Silva", "Ayoube Akabou") — that
// second case needs no fixing. Only reconstruct from firstname+lastname
// (present on a detailed /players bio object) when the given name actually
// looks like the abbreviated "X. Surname" form, so the UI's own shortName()
// has something to abbreviate for pitch labels. Reconstructing
// unconditionally risks an incomplete legal name for multi-part surnames
// (firstname/lastname splits are themselves inconsistent on API-Football).
// Returns the expanded name, or null if no (safe) expansion applies — the
// caller keeps whatever name it already had in that case. Shared by
// pushPlayer() (first pass, using the team-scoped bulk lookup) and the
// per-player backfill loop below (which often succeeds with a bio object
// even when the team-scoped lookup had none at all — that gap used to leave
// the name permanently abbreviated even after nat/height/photo got filled).
function expandAbbreviatedName(baseName, pl) {
  if (!baseName || !pl) return null;
  if (!/^\S+\.\s/.test(baseName)) return null;
  if (!has(pl.firstname) || !has(pl.lastname)) return null;
  const reconstructed = `${pl.firstname} ${pl.lastname}`.trim();
  // Sanity check: API-Football's firstname/lastname split can silently drop
  // part of a compound surname (seen for "J. Maja" -> reconstructed name
  // missing "Maja" entirely). Reject the reconstruction if it doesn't even
  // contain the surname everyone already knows the player by; keep the
  // abbreviated form instead of publishing a subtly wrong name.
  const surname = baseName.replace(/^\S+\.\s*/, '');
  return norm(reconstructed).includes(norm(surname)) ? reconstructed : null;
}

// statsFrom() of the right row, marked with whether that row is this competition's
function statsFor(statistics, leagueId, teamId) {
  const row = statRowFor(statistics, leagueId, teamId);
  const st = statsFrom(row);
  if (st) st.sameComp = sameCompetition(row, leagueId);
  return st;
}

async function getSquad(teamId, teamName, leagueId, season, lastPlayed) {
  const cachePath = `${TEAMS_DIR}/${teamId}.json`;
  const cached = readJSON(cachePath);
  // pushPlayer() has written an explicit `photo` key (even when null) on
  // every squad entry since the player.photo field was added -- a cache
  // that predates that still has the key entirely absent. Force a rebuild
  // for that one-time migration regardless of TTL, otherwise a team fetched
  // just before the field shipped sits with zero player photos for up to
  // SQUAD_TTL_DAYS (seen for Barcelona: fetched 3 days before the field
  // existed, still not due for a routine refresh). Runs once per team, since
  // the rebuilt cache always carries the key from then on.
  const cacheHasPhotoField = !!(cached && cached.squad && cached.squad.length &&
    Object.prototype.hasOwnProperty.call(cached.squad[0], 'photo'));
  // Same one-time-migration idea for the shots/passes/tackles/duels/dribbles/
  // fouls/penalty fields statsFrom() added to squad[].stats: a cache fetched
  // before that still has the old, narrower stats shape and would otherwise
  // sit without the new fields for up to SQUAD_TTL_DAYS. Vacuously "has it"
  // when no squad member has any stats at all -- nothing to migrate there.
  const statsSample = cached && cached.squad && cached.squad.find((p) => p.stats);
  const cacheHasExtendedStats = !statsSample || Object.prototype.hasOwnProperty.call(statsSample.stats, 'shotsTotal');
  // ...and for birthDate (the exact age is derived from it, see applyAges()): a cache written before
  // the field existed is rebuilt once.
  const cacheHasBirthDate = !!(cached && cached.squad && cached.squad.length &&
    Object.prototype.hasOwnProperty.call(cached.squad[0], 'birthDate'));
  // numbers are per club AND per competition: a cache written for another one (or before that rule) is rebuilt
  const cacheStatsFit = !!(cached && cached.statsV === 2 && cached.statsLeague === leagueId);
  if (cached && cached.fetchedAt && cacheStatsFit && cacheHasPhotoField && cacheHasExtendedStats && cacheHasBirthDate && daysBetween(todayISO(), cached.fetchedAt) < SQUAD_TTL_DAYS && !resultSinceFetch(cached.fetchedAt, lastPlayed)) {
    return cached;
  }

  const rosterJ = await af('players/squads', { team: teamId });
  const roster = (rosterJ && rosterJ.response && rosterJ.response[0] && rosterJ.response[0].players) || [];

  // per-player bio + season stats, paginated
  const byId = new Map();
  const first = await af('players', { team: teamId, season, page: 1 });
  const pages = (first && first.paging && first.paging.total) || 1;
  const collect = (j) => {
    for (const row of (j && j.response) || []) {
      if (row.player && row.player.id != null) byId.set(row.player.id, row);
    }
  };
  collect(first);
  for (let p = 2; p <= Math.min(pages, 6); p++) {
    collect(await af('players', { team: teamId, season, page: p }));
  }

  const seen = new Set();
  // API-Football occasionally carries the same real player under two
  // different ids at once (seen repeatedly: a transfer/loan mints a new
  // player id that never gets merged with the old one) -- the roster
  // endpoint returns one id, the season-stats endpoint's leftover pass
  // below returns the other, and id-only dedup let both through as two
  // squad entries sharing one shirt number. Deduping on the normalized
  // name too closes that (verified against production data: ~60 duplicate
  // pairs across current match files, e.g. Gudmundsson at Leeds twice
  // under apiId 47969 and 545996, both with identical stats).
  const seenNames = new Map(); // normalized name -> the squad[] entry already pushed for it
  const squad = [];
  const pushPlayer = (id, name, age, number, position) => {
    if (id != null && seen.has(id)) return;
    const row = id != null ? byId.get(id) : null;
    const pl = row && row.player;
    const st = statsFor(row && row.statistics, leagueId, teamId);
    const positions = positionsFrom(position || (st && st.position), row);
    const injured = !!(pl && pl.injured);
    const baseName = name || (pl && pl.name) || null;
    const fullName = expandAbbreviatedName(baseName, pl);
    const finalName = fullName || baseName;
    const nameKey = finalName ? norm(finalName) : null;
    if (id != null) seen.add(id);
    const dupe = nameKey && seenNames.get(nameKey);
    if (dupe) {
      // Same real player under a second id -- keep the one entry, but don't
      // let it end up worse than either source: fill whichever fields this
      // pass found and the earlier pass left null (most commonly stats,
      // when the roster pass hit a season-stats row this pass didn't).
      if (dupe.stats == null && st != null) dupe.stats = st;
      if (dupe.photo == null && pl && pl.photo) dupe.photo = pl.photo;
      if (dupe.nat == null && pl) dupe.nat = cc3(pl.nationality);
      if (dupe.height == null && pl) dupe.height = num(String(pl.height || '').replace(/[^0-9]/g, ''));
      if (dupe.weight == null && pl) dupe.weight = num(String(pl.weight || '').replace(/[^0-9]/g, ''));
      if (dupe.birthCountry == null && pl && pl.birth) dupe.birthCountry = pl.birth.country || null;
      if (dupe.birthDate == null && pl && pl.birth) dupe.birthDate = pl.birth.date || null;
      if (dupe.number == null && number != null) dupe.number = num(number);
      return;
    }
    const entry = {
      apiId: id,   // API-Football player id — stable identity for the mc_entities table (docs/supabase.sql)
      number: num(number),
      name: finalName,
      photo: (pl && pl.photo) || null,
      pos: positions[0] || null,
      positions,
      role: roleFrom(position || (st && st.position)),
      age: num(age != null ? age : (pl && pl.age)),
      height: pl ? num(String(pl.height || '').replace(/[^0-9]/g, '')) : null,
      weight: pl ? num(String(pl.weight || '').replace(/[^0-9]/g, '')) : null,
      foot: null,
      nat: pl ? cc3(pl.nationality) : null,
      natTeam: null,
      birthCountry: (pl && pl.birth && pl.birth.country) || null,
      birthDate: (pl && pl.birth && pl.birth.date) || null,
      pronunciation: null,
      career: null,
      lastSeason: null,
      funfact: null,
      linkLine: null,
      status: injured ? 'out' : 'available',
      statusNote: injured ? 'Accidentat' : null,
      stats: st,
    };
    if (nameKey) seenNames.set(nameKey, entry);
    squad.push(entry);
  };

  for (const m of roster) pushPlayer(m.id, m.name, m.age, m.number, m.position);
  // players with season minutes who aren't in the published roster list (loaned
  // back, late list changes) — include them too so stats aren't lost
  for (const [id, row] of byId) {
    if (seen.has(id)) continue;
    const g = row.statistics && statRowFor(row.statistics, leagueId, teamId);
    if (!g || !(g.games && g.games.minutes)) continue;
    pushPlayer(id, row.player.name, row.player.age, g.games.number, g.games.position);
  }

  // `players?team=&season=` (used above) sometimes has no row at all for a
  // squad member — seen for players just transferred in, or whose current
  // season stats API-Football hasn't aggregated under this team yet — which
  // leaves bio (nat/height/weight) and stats null even though the data
  // exists. Backfill with a direct per-player lookup (no team filter, so
  // it isn't limited to this team-season pairing).
  for (const p of squad) {
    if (p.apiId == null) continue;
    // Still attempt the id-scoped lookup when only the name is left
    // abbreviated, even if nat/stats/photo are already filled -- the
    // team-scoped bulk endpoint used for the initial pass sometimes returns
    // a sparser bio (no firstname/lastname) than this same id-scoped lookup
    // for the exact same player, which otherwise left the name permanently
    // stuck as "G. Ursu" even once everything else was complete.
    const stillAbbreviated = /^\S+\.\s/.test(p.name || '');
    if (p.nat != null && (p.stats != null || byId.has(p.apiId)) && p.photo != null && !stillAbbreviated) continue;
    const j = await af('players', { id: p.apiId, season });
    const row = j && j.response && j.response[0];
    const pl = row && row.player;
    if (pl) {
      if (p.nat == null) p.nat = cc3(pl.nationality);
      if (p.height == null) p.height = num(String(pl.height || '').replace(/[^0-9]/g, ''));
      if (p.weight == null) p.weight = num(String(pl.weight || '').replace(/[^0-9]/g, ''));
      if (p.birthCountry == null) p.birthCountry = (pl.birth && pl.birth.country) || null;
      if (p.birthDate == null) p.birthDate = (pl.birth && pl.birth.date) || null;
      if (p.photo == null) p.photo = pl.photo || null;
      if (p.stats == null) p.stats = statsFor(row.statistics, leagueId, teamId);
      const expanded = expandAbbreviatedName(p.name, pl);
      if (expanded) p.name = expanded;
    }
    // bio-only fallback to the previous season (immutable fields only — never
    // mislabel a prior season's apps/goals as the current season's stats).
    if (p.nat == null) {
      const j2 = await af('players', { id: p.apiId, season: season - 1 });
      const row2 = j2 && j2.response && j2.response[0];
      const pl2 = row2 && row2.player;
      if (pl2) {
        p.nat = cc3(pl2.nationality);
        if (p.height == null) p.height = num(String(pl2.height || '').replace(/[^0-9]/g, ''));
        if (p.weight == null) p.weight = num(String(pl2.weight || '').replace(/[^0-9]/g, ''));
        if (p.birthCountry == null) p.birthCountry = (pl2.birth && pl2.birth.country) || null;
        if (p.birthDate == null) p.birthDate = (pl2.birth && pl2.birth.date) || null;
        if (p.photo == null) p.photo = pl2.photo || null;
        const expanded2 = expandAbbreviatedName(p.name, pl2);
        if (expanded2) p.name = expanded2;
      }
    }
  }

  if (!squad.length) {
    if (cached) { console.log(`  team ${teamId}: API empty, keeping cache from ${cached.fetchedAt}`); return cached; }
    console.log(`  team ${teamId}: no squad`);
    return null;
  }

  const coach = await getCoach(teamId);
  const rec = {
    teamId, name: teamName || (cached && cached.name) || null,
    fetchedAt: todayISO(), source: SOURCE.url,
    coach, squad, statsV: 2, statsLeague: leagueId,
  };
  // `nickname` / `venueStories` are researched and written here by the AI
  // editorial skill (match-data-json), not by this deterministic script --
  // carry them over so a routine cache rebuild (SQUAD_TTL_DAYS) doesn't
  // silently wipe them, the same class of bug fixed for other overlay fields
  // this session.
  if (cached && cached.nickname) rec.nickname = cached.nickname;
  if (cached && cached.venueStories) rec.venueStories = cached.venueStories;
  writeJSON(cachePath, rec);
  console.log(`  team ${teamId} (${rec.name}): cached ${squad.length} players`);
  return rec;
}

// A confirmed/predicted lineup slot can reference a player who isn't in
// squad[] at all: fixtures/lineups (confirmedXI/predictedXI/substitutes)
// and the squad-building endpoints (players/squads, players?team=) are
// fetched independently, and API-Football doesn't always agree between
// them -- a very late signing eligible to play but not yet folded into
// the general roster endpoint, seen live on 6 matches (e.g. Sudtirol's
// L. Anghelè, apiId 349218, present in a confirmed XI with zero matching
// squad entry). That leaves the pitch card with no bio/stats at all.
// Backfills that one player directly by id, same shape as getSquad()'s
// own per-player entries.
async function fetchMissingSquadPlayer(apiId, season, leagueId, teamId, numberHint, posHint) {
  const j = await af('players', { id: apiId, season });
  const row = j && j.response && j.response[0];
  const pl = row && row.player;
  if (!pl) return null;
  const st = statsFor(row.statistics, leagueId, teamId);
  const positions = positionsFrom(posHint || (st && st.position), row);
  return {
    apiId,
    number: num(numberHint),
    name: expandAbbreviatedName(pl.name, pl) || pl.name,
    photo: pl.photo || null,
    pos: positions[0] || null,
    positions,
    role: roleFrom(posHint || (st && st.position)),
    age: num(pl.age),
    height: num(String(pl.height || '').replace(/[^0-9]/g, '')),
    weight: num(String(pl.weight || '').replace(/[^0-9]/g, '')),
    foot: null,
    nat: cc3(pl.nationality),
    natTeam: null,
    birthCountry: (pl.birth && pl.birth.country) || null,
    birthDate: (pl.birth && pl.birth.date) || null,
    pronunciation: null,
    career: null,
    lastSeason: null,
    funfact: null,
    linkLine: null,
    status: pl.injured ? 'out' : 'available',
    statusNote: pl.injured ? 'Accidentat' : null,
    stats: st,
  };
}
async function backfillLineupSquadGaps(t, season, leagueId, teamId) {
  if (!t.squad || !t.squad.length) return false;
  const have = new Set(t.squad.map((p) => p.apiId).filter((x) => x != null));
  const slots = [].concat(t.confirmedXI || [], t.predictedXI || [], t.substitutes || []);
  let added = false;
  for (const slot of slots) {
    if (slot.apiId == null || have.has(slot.apiId)) continue;
    const p = await fetchMissingSquadPlayer(slot.apiId, season, leagueId, teamId, slot.number, slot.pos);
    if (p) { t.squad.push(p); have.add(slot.apiId); added = true; }
  }
  return added;
}

/* ---------- coach (coachs) ---------- */
async function getCoach(teamId) {
  const j = await af('coachs', { team: teamId });
  const list = (j && j.response) || [];
  // The current coach: a career row for this team with no end date. Multiple
  // former coaches routinely still show end:null here too -- API-Football
  // doesn't reliably backfill it on a departure -- so don't just take the
  // first match; take the one with the latest start date among them.
  let cur = null;
  let curStart = '';
  for (const c of list) {
    const row = (c.career || []).find((e) => e.team && e.team.id === teamId && !e.end);
    if (row && (row.start || '') > curStart) { cur = c; curStart = row.start || ''; }
  }
  if (!cur) return { name: 'n/d' };
  // Same abbreviated-name problem as squad players ("D. Digard" instead of
  // "Didier Digard") -- reconstruct from firstname+lastname when the given
  // name looks abbreviated, but only accept it if it still contains the
  // original surname (API-Football's split can drop part of a compound one).
  const baseCoachName = cur.name || 'n/d';
  const coachAbbrev = /^\S+\.\s/.test(baseCoachName);
  const coachSurname = coachAbbrev ? baseCoachName.replace(/^\S+\.\s*/, '') : null;
  const coachFull = coachAbbrev && has(cur.firstname) && has(cur.lastname)
    ? `${cur.firstname} ${cur.lastname}`.trim() : null;
  const coachName = (coachFull && coachSurname && norm(coachFull).includes(norm(coachSurname)))
    ? coachFull : baseCoachName;
  const career = (cur.career || [])
    .filter((e) => e.team && e.team.name)
    .map((e) => ({
      club: e.team.name,
      period: `${(e.start || '').slice(0, 4) || '?'}–${e.end ? (e.end || '').slice(0, 4) : 'prezent'}`,
      note: null,
    }))
    .slice(0, 12);
  const tenure = (cur.career || []).find((e) => e.team && e.team.id === teamId && !e.end);
  return {
    apiId: cur.id,   // API-Football coach id — used for trophies?coach= and as the mc_entities identity key
    name: coachName,
    photo: cur.photo || null,
    country: cur.nationality || null,
    age: num(cur.age),
    birthDate: (cur.birth && cur.birth.date) || null,
    tenureFrom: tenure && tenure.start ? tenure.start.slice(0, 7) : null,
    career: career.length ? career : undefined,
  };
}

/* ---------- coach trophies (trophies?coach=, cached long-term — history barely changes) ---------- */
const TROPHY_TTL = 60;
async function getTrophies(kind, id, cache) {
  cache.trophies = cache.trophies || {};
  const key = `${kind}${id}`;
  const hit = cache.trophies[key];
  if (hit && hit.fetchedAt && daysBetween(todayISO(), hit.fetchedAt) < TROPHY_TTL) return hit.list;
  const j = await af('trophies', { [kind]: id });
  if (!j) return hit ? hit.list : [];   // failed call: don't cache it as "no trophies"
  const rows = j.response || [];
  const list = rows
    .filter((r) => r.league && r.place)
    .map((r) => ({
      competition: r.league,
      country: r.country || null,
      season: r.season != null ? String(r.season) : null,
      place: r.place,
    }))
    .slice(0, 20);
  cache.trophies[key] = { fetchedAt: todayISO(), list };
  return list;
}
// Head coaches API-Football is behind on (docs/data/coach-changes.json), put on the pack before anything is filled
// about the coach, so that it is filled about the right man.
function applyKnownCoachChanges(doc) {
  const file = readJSON('docs/data/coach-changes.json');
  return applyCoachChanges(doc, file && file.changes, (id) => (readJSON(`docs/data/coaches/${id}.json`) || {}).funfacts);
}

async function applyCoachTrophies(doc, cache) {
  let touched = false;
  for (const side of ['home', 'away']) {
    const coach = doc.teams[side].coach;
    if (!coach) continue;
    const id = coach.apiId;
    if (id == null || (coach.trophies && coach.trophies.length)) continue;
    const list = await getTrophies('coach', id, cache);
    if (list.length) { coach.trophies = list; touched = true; }
  }
  return touched;
}

/* ---------- injuries ---------- */
function classifyReason(reason) {
  const k = String(reason || '').toLowerCase();
  if (/suspend|red card|ban\b|banned/.test(k)) return 'suspension';
  if (/doubt|knock|assess|questionable|fitness test|late test/.test(k)) return 'doubt';
  return 'injury';
}
async function getAbsences(teamId, season) {
  const j = await af('injuries', { team: teamId, season });
  const rows = (j && j.response) || [];
  if (!rows.length) return [];
  // keep only the most recent fixture's entries (the current bulletin)
  let latest = '';
  for (const r of rows) {
    const d = (r.fixture && r.fixture.date) || '';
    if (d > latest) latest = d;
  }
  const cutoff = latest ? latest.slice(0, 10) : null;
  const byName = new Map();
  for (const r of rows) {
    const d = (r.fixture && r.fixture.date || '').slice(0, 10);
    if (cutoff && d !== cutoff) continue;
    const name = r.player && r.player.name;
    if (!name || byName.has(name)) continue;
    const reason = (r.player && r.player.reason) || null;
    byName.set(name, {
      name,
      reason: classifyReason(reason),
      detail: reason,
      since: d || null,
    });
  }
  return [...byName.values()];
}

/* ---------- referee + venue (fixtures?id= , venues) ---------- */
async function getFixtureMeta(eventId, cache) {
  const j = await af('fixtures', { id: eventId });
  const f = j && j.response && j.response[0];
  if (!f) return { referee: null, venue: null, lineups: null };
  const refRaw = f.fixture && f.fixture.referee;
  let referee = null;
  if (refRaw) {
    const [nm, country] = String(refRaw).split(',').map((s) => s.trim());
    referee = { name: nm, country: country || null, age: null, apps: null, ycPerMatch: null, rcPerMatch: null, history: null };
  }
  let venue = null;
  const v = f.fixture && f.fixture.venue;
  if (v && v.name) {
    venue = { name: v.name, capacity: null, city: v.city || null, notes: null };
    if (v.id) {
      cache.venues = cache.venues || {};
      let vc = cache.venues[v.id];
      if (!vc) {
        const vj = await af('venues', { id: v.id });
        const vr = vj && vj.response && vj.response[0];
        vc = vr ? { capacity: num(vr.capacity), city: vr.city || null } : { capacity: null, city: null };
        cache.venues[v.id] = vc;
      }
      if (vc.capacity != null) venue.capacity = vc.capacity;
      if (!venue.city && vc.city) venue.city = vc.city;
    }
  }
  // lineups (present only ~1h before kickoff); colors come with them
  const luJ = await af('fixtures/lineups', { fixture: eventId });
  const lu = luJ && luJ.response;
  let lineups = null;
  const colors = {};
  if (lu && lu.length === 2) {
    lineups = {};
    for (const side of lu) {
      const toSlots = (list) => (list || []).map((e) => e.player)
        .filter((p) => p && p.name)
        .map((p) => ({ apiId: p.id != null ? p.id : null, number: num(p.number), name: p.name, pos: p.pos || 'n/d' }));
      const xi = toSlots(side.startXI);
      const subs = toSlots(side.substitutes);
      lineups[side.team.id] = { xi, subs, formation: side.formation || 'n/d' };
      const pc = side.team && side.team.colors && side.team.colors.player;
      if (pc && pc.primary) {
        colors[side.team.id] = { primary: '#' + pc.primary, secondary: pc.border ? '#' + pc.border : null };
      }
    }
  }
  return { referee, venue, lineups, colors };
}

// One fetch of the teams endpoint serves both the home team's registered
// stadium (a reliable fallback when the fixture object has no venue, common
// in the lower leagues) and the team crest — both effectively permanent, so
// cached forever under one key instead of hitting the API twice per team.
async function getTeamMeta(teamId, cache) {
  cache.teamMeta = cache.teamMeta || {};
  if (String(teamId) in cache.teamMeta) return cache.teamMeta[teamId];
  const j = await af('teams', { id: teamId });
  // This cache has no TTL, so a failed call written here would pin a null
  // venue/logo for that team permanently.
  if (!j) return { venue: null, logo: null };
  const row = j.response && j.response[0];
  const v = row && row.venue;
  const rec = {
    venue: (v && v.name) ? { name: v.name, capacity: num(v.capacity), city: v.city || null, notes: null } : null,
    logo: (row && row.team && row.team.logo) || null,
  };
  cache.teamMeta[teamId] = rec;
  return rec;
}
async function getTeamVenue(teamId, cache) {
  return (await getTeamMeta(teamId, cache)).venue;
}
async function getTeamLogo(teamId, cache) {
  return (await getTeamMeta(teamId, cache)).logo;
}

// League/competition crest — one fetch per tracked league, cached forever.
async function getLeagueLogo(leagueId, cache) {
  cache.leagueLogos = cache.leagueLogos || {};
  if (String(leagueId) in cache.leagueLogos) return cache.leagueLogos[leagueId];
  const j = await af('leagues', { id: leagueId });
  const row = j && j.response && j.response[0];
  const logo = (row && row.league && row.league.logo) || null;
  cache.leagueLogos[leagueId] = logo;
  return logo;
}

/* ---------- weather forecast at the venue (Open-Meteo, free, no key) ---------- */
const WMO_CONDITION = {
  0: 'cer clar', 1: 'cer clar', 2: 'parțial noros', 3: 'cer noros',
  45: 'ceață', 48: 'ceață',
  51: 'ploaie ușoară', 53: 'ploaie', 55: 'ploaie intensă',
  61: 'ploaie ușoară', 63: 'ploaie', 65: 'ploaie intensă',
  71: 'ninsoare ușoară', 73: 'ninsoare', 75: 'ninsoare intensă',
  80: 'aversă', 81: 'aversă', 82: 'aversă intensă',
  95: 'furtună', 96: 'furtună cu grindină', 99: 'furtună cu grindină',
};
// The country matters: without it "Brest" resolves to Brest in Belarus (-3 degrees C printed for a match in Brittany,
// 27 Nov 2026). Domestic competitions pass their ISO code; European / international ones have none.
async function geocodeCity(city, cache, country) {
  cache.geo = cache.geo || {};
  const cc = /^(GB|FR|RO|IT|ES|DE|PT)$/.test(country || '') ? country : '';
  const key = norm(city) + (cc ? '|' + cc : '');
  if (key in cache.geo) return cache.geo[key];
  let coords = null;
  try {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1${cc ? '&countryCode=' + cc : ''}`);
    if (r.ok) {
      const j = await r.json();
      const hit = j && j.results && j.results[0];
      if (hit) coords = { lat: hit.latitude, lon: hit.longitude };
    }
  } catch (e) { /* best-effort, no key/budget involved */ }
  cache.geo[key] = coords;
  return coords;
}
// Forecast accuracy is only meaningful in the last few days before kickoff,
// which is exactly the window this is called in (see needWeather below).
async function getWeather(venue, kickoffISO, cache, country) {
  if (!venue || !has(venue.city) || !has(kickoffISO)) return null;
  const coords = await geocodeCity(venue.city, cache, country);
  if (!coords) return null;
  const kickoff = new Date(kickoffISO);
  if (Number.isNaN(kickoff.getTime())) return null;
  let j;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}` +
      `&hourly=temperature_2m,precipitation,wind_speed_10m,weathercode&timezone=UTC&forecast_days=7`;
    const r = await fetch(url);
    if (!r.ok) return null;
    j = await r.json();
  } catch (e) { return null; }
  const times = j && j.hourly && j.hourly.time;
  if (!times || !times.length) return null;
  const target = kickoff.toISOString().slice(0, 13) + ':00';
  let idx = times.indexOf(target);
  if (idx === -1) {
    let best = -1, bestDiff = Infinity;
    for (let i = 0; i < times.length; i++) {
      const diff = Math.abs(new Date(times[i] + 'Z').getTime() - kickoff.getTime());
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    }
    idx = best;
  }
  if (idx === -1) return null;
  return {
    tempC: num(j.hourly.temperature_2m[idx]),
    condition: WMO_CONDITION[j.hourly.weathercode[idx]] || null,
    windKph: num(j.hourly.wind_speed_10m[idx]),
    precipitationMm: num(j.hourly.precipitation[idx]),
    forecastAt: todayISO(),
  };
}

/* ---------- standings + form + team stats + h2h (cached) ---------- */
async function getStandings(leagueId, season, cache) {
  cache.standings = cache.standings || {};
  const hit = cache.standings[leagueId];
  // v:2 added the full `rows` table — ignore older cache entries that lack it
  if (hit && hit.v === 3 && hit.fetchedAt && daysBetween(todayISO(), hit.fetchedAt) < STANDINGS_TTL) return hit;
  const j = await af('standings', { league: leagueId, season });
  // API-Football returns one table per group (the AFC Champions League Elite has a West and an East table,
  // a Superliga championship round its own group): keep them all, refreshStandings() picks the match's group.
  const tables = ((j && j.response && j.response[0] && j.response[0].league && j.response[0].league.standings) || [])
    .filter((tb) => Array.isArray(tb) && tb.length);
  if (!tables.length) return hit || null;
  const byId = {}, byName = {}, groups = [];
  for (const table of tables) {
  const rows = [];
  for (const row of table) {
    const t = row.team || {};
    const rec = {
      id: t.id, name: t.name,
      position: num(row.rank), points: num(row.points),
      played: row.all && num(row.all.played),
      win: row.all && num(row.all.win), draw: row.all && num(row.all.draw),
      loss: row.all && num(row.all.lose),
      gf: row.all && row.all.goals && num(row.all.goals.for),
      ga: row.all && row.all.goals && num(row.all.goals.against),
      form: row.form || null,
      home: row.home || null, away: row.away || null,
    };
    if (t.id != null) byId[t.id] = rec;
    if (t.name) byName[norm(t.name)] = rec;
    rows.push({
      rank: rec.position, teamId: t.id != null ? t.id : null, team: t.name || null,
      played: rec.played, win: rec.win, draw: rec.draw, loss: rec.loss,
      gf: rec.gf, ga: rec.ga, gd: num(row.goalsDiff), points: rec.points, form: rec.form,
    });
  }
  groups.push({ name: (table[0] && table[0].group) || null, rows });
  }
  const rec = { fetchedAt: todayISO(), v: 3, season, byId, byName, rows: groups[0].rows, groups };
  cache.standings[leagueId] = rec;
  return rec;
}

function splitText(home, away) {
  const s = (r) => r ? `${r.win || 0}-${r.draw || 0}-${r.lose || 0}` : null;
  const h = s(home), a = s(away);
  if (!h && !a) return null;
  return `Acasă ${h || 'n/d'}, deplasare ${a || 'n/d'}`;
}

async function getTeamStats(teamId, leagueId, season, cache) {
  cache.teamStats = cache.teamStats || {};
  const key = `${leagueId}:${teamId}`;
  const hit = cache.teamStats[key];
  // One-time migration: a cache entry from before the home/away-split and
  // biggest-win/loss fields were added lacks them entirely -- force a
  // refetch once regardless of TTL, same idea as getSquad()'s photo-field
  // check above.
  const hitHasExtendedFields = !hit || !hit.data || Object.prototype.hasOwnProperty.call(hit.data, 'winsHome');
  if (hit && hit.fetchedAt && hitHasExtendedFields && daysBetween(todayISO(), hit.fetchedAt) < TEAMSTATS_TTL) return hit.data;
  const j = await af('teams/statistics', { team: teamId, league: leagueId, season });
  const r = j && j.response;
  if (!r || !r.goals) { return hit ? hit.data : null; }
  const interval = (obj) => {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) if (v && v.total != null) out[k] = v.total;
    return Object.keys(out).length ? out : null;
  };
  const pct = (v) => v != null ? fnum(String(v).replace('%', '')) : null;
  const big = r.biggest || {};
  const fx = r.fixtures || {};
  const data = {
    goalsForByInterval: interval(r.goals.for && r.goals.for.minute),
    goalsAgainstByInterval: interval(r.goals.against && r.goals.against.minute),
    cardsYellowByInterval: interval(r.cards && r.cards.yellow),
    cardsRedByInterval: interval(r.cards && r.cards.red),
    goalsForAvg: fnum(r.goals.for && r.goals.for.average && r.goals.for.average.total),
    goalsAgainstAvg: fnum(r.goals.against && r.goals.against.average && r.goals.against.average.total),
    goalsForAvgHome: fnum(r.goals.for && r.goals.for.average && r.goals.for.average.home),
    goalsForAvgAway: fnum(r.goals.for && r.goals.for.average && r.goals.for.average.away),
    goalsAgainstAvgHome: fnum(r.goals.against && r.goals.against.average && r.goals.against.average.home),
    goalsAgainstAvgAway: fnum(r.goals.against && r.goals.against.average && r.goals.against.average.away),
    cleanSheets: r.clean_sheet && num(r.clean_sheet.total),
    cleanSheetsHome: r.clean_sheet && num(r.clean_sheet.home),
    cleanSheetsAway: r.clean_sheet && num(r.clean_sheet.away),
    failedToScore: r.failed_to_score && num(r.failed_to_score.total),
    failedToScoreHome: r.failed_to_score && num(r.failed_to_score.home),
    failedToScoreAway: r.failed_to_score && num(r.failed_to_score.away),
    penaltyScored: r.penalty && r.penalty.scored && num(r.penalty.scored.total),
    penaltyScoredPct: r.penalty && r.penalty.scored && pct(r.penalty.scored.percentage),
    penaltyMissed: r.penalty && r.penalty.missed && num(r.penalty.missed.total),
    penaltyMissedPct: r.penalty && r.penalty.missed && pct(r.penalty.missed.percentage),
    formations: (r.lineups || []).filter((l) => l.formation).map((l) => ({ formation: l.formation, played: num(l.played) })),
    biggestStreak: big.streak
      ? { wins: num(big.streak.wins), draws: num(big.streak.draws), loses: num(big.streak.loses) }
      : null,
    biggestWinHome: (big.wins && big.wins.home) || null,
    biggestWinAway: (big.wins && big.wins.away) || null,
    biggestLossHome: (big.loses && big.loses.home) || null,
    biggestLossAway: (big.loses && big.loses.away) || null,
    biggestGoalsForHome: big.goals && big.goals.for && num(big.goals.for.home),
    biggestGoalsForAway: big.goals && big.goals.for && num(big.goals.for.away),
    biggestGoalsAgainstHome: big.goals && big.goals.against && num(big.goals.against.home),
    biggestGoalsAgainstAway: big.goals && big.goals.against && num(big.goals.against.away),
    winsHome: fx.wins && num(fx.wins.home),
    winsAway: fx.wins && num(fx.wins.away),
    drawsHome: fx.draws && num(fx.draws.home),
    drawsAway: fx.draws && num(fx.draws.away),
    losesHome: fx.loses && num(fx.loses.home),
    losesAway: fx.loses && num(fx.loses.away),
  };
  cache.teamStats[key] = { fetchedAt: todayISO(), data };
  return data;
}

// Formation + goals/cards for ONE already-played fixture (lineups + events
// endpoints). Finished matches never change, so this is cached forever (no
// TTL) under cache.fixtureDetails — each historical fixture is fetched at
// most once across the app's lifetime, however many form guides / H2H lists
// it later shows up in.
async function getFixtureDetails(fixtureId, cache) {
  cache.fixtureDetails = cache.fixtureDetails || {};
  const hit = cache.fixtureDetails[fixtureId];
  // hit.startXIByTeam distinguishes a cache written by this (current) version
  // from one written before lineups were captured -- treat the old shape as
  // a miss so it gets backfilled rather than served stale-and-incomplete.
  if (hit && hit.startXIByTeam) { touchUsed(hit, todayDate()); return hit; }
  const [lj, ej] = await Promise.all([
    af('fixtures/lineups', { fixture: fixtureId }),
    af('fixtures/events', { fixture: fixtureId }),
  ]);
  const rec = { ...parseDetails(lj && lj.response, ej && ej.response), usedAt: todayDate(), final: true };
  // Only cache a fixture once at least one of the two calls actually came
  // back (budget exhaustion / a transient error returns null from af() for
  // both) -- otherwise this fixture would be silently skipped forever
  // instead of retried once budget/availability recovers on a later run.
  if (lj || ej) cache.fixtureDetails[fixtureId] = rec;
  return rec;
}

// The tactics page (docs/tactica.html) draws each team's XI from the API grid for its last 3 results. Lineups cached
// before the grid was kept have none: fetch just the lineups again, once per fixture (gridTried), within a per-run
// budget so the catch-up spreads over a few daily runs instead of eating a matchday's quota.
const GRID_BACKFILL_BUDGET = Number(process.env.GRID_BACKFILL_BUDGET) || 120;
let _gridCalls = 0;
async function ensureGrid(fixtureId, teamId, det) {
  const xi = det && det.startXIByTeam && det.startXIByTeam[teamId];
  if (!xi || !xi.length || xi.some((p) => p.grid) || det.gridTried || _gridCalls >= GRID_BACKFILL_BUDGET) return;
  _gridCalls++;
  const lj = await af('fixtures/lineups', { fixture: fixtureId });
  if (!lj || !Array.isArray(lj.response)) return;   // failed call: tried again next run
  det.gridTried = true;
  const fresh = parseDetails(lj.response, []);
  for (const [tid, list] of Object.entries(fresh.startXIByTeam)) {
    const old = det.startXIByTeam[tid];
    // same eleven as before (the match is over): only then take the version that carries the grid
    if (old && old.length === list.length && list.every((p) => old.some((o) => o.name === p.name))) det.startXIByTeam[tid] = list;
  }
}
const withoutGrid = (xi) => (xi || []).map(({ grid, ...rest }) => rest);

// last ~6 results, this team's perspective (form guide)
async function getFormGuide(teamId, cache) {
  const j = await af('fixtures', lastMatchesQuery(teamId));
  const rows = (j && j.response) || [];
  const out = [];
  const latest3 = new Set(rows.filter((f) => isFinished(f) && f.goals.home != null && f.goals.away != null)
    .sort((a, b) => String(b.fixture.date).localeCompare(String(a.fixture.date))).slice(0, 3).map((f) => f.fixture.id));
  for (const f of rows) {
    if (!isFinished(f) || f.goals.home == null || f.goals.away == null) continue;
    const home = f.teams.home.id === teamId;
    const us = home ? f.goals.home : f.goals.away;
    const them = home ? f.goals.away : f.goals.home;
    const oppId = home ? f.teams.away.id : f.teams.home.id;
    const det = await getFixtureDetails(f.fixture.id, cache);
    if (latest3.has(f.fixture.id)) await ensureGrid(f.fixture.id, teamId, det);
    const formation = (det.formationByTeam[teamId] || det.formationByTeam[oppId])
      ? { us: det.formationByTeam[teamId] || null, opp: det.formationByTeam[oppId] || null }
      : null;
    const lineups = (det.startXIByTeam[teamId] || det.startXIByTeam[oppId])
      ? { us: latest3.has(f.fixture.id) ? (det.startXIByTeam[teamId] || []) : withoutGrid(det.startXIByTeam[teamId]), opp: withoutGrid(det.startXIByTeam[oppId]) }
      : null;
    const events = det.events.map((e) => ({
      minute: e.minute, side: e.teamId === teamId ? 'us' : 'opp', type: e.type,
      player: e.player || null, playerOut: e.playerOut || null, playerIn: e.playerIn || null,
    }));
    out.push({
      date: (f.fixture.date || '').slice(0, 10),
      opp: home ? f.teams.away.name : f.teams.home.name,
      homeAway: home ? 'H' : 'A',
      comp: f.league && f.league.name || null,
      score: `${us}-${them}`,
      result: us > them ? 'W' : us < them ? 'L' : 'D',
      referee: f.fixture.referee || null,
      formation, lineups, events,
    });
  }
  return out;
}

// the team's next 3 scheduled fixtures (not yet played)
async function getNextFixtures(teamId) {
  const j = await af('fixtures', nextMatchesQuery(teamId));
  const rows = (j && j.response) || [];
  return rows.map((f) => {
    const home = f.teams.home.id === teamId;
    return {
      date: (f.fixture.date || '').slice(0, 10),
      opp: home ? f.teams.away.name : f.teams.home.name,
      homeAway: home ? 'H' : 'A',
      comp: f.league && f.league.name || null,
    };
  });
}

async function getH2H(homeId, awayId, homeName, awayName, cache, force) {
  cache.h2h = cache.h2h || {};
  const key = [homeId, awayId].sort((a, b) => a - b).join('-');
  const hit = cache.h2h[key];
  if (!force && hit && hit.fetchedAt && daysBetween(todayISO(), hit.fetchedAt) < H2H_TTL) return hit;
  const j = await af('fixtures/headtohead', { h2h: `${homeId}-${awayId}`, last: 10 });
  const rows = ((j && j.response) || []).filter((f) => isFinished(f) && f.goals && f.goals.home != null);
  if (!rows.length) return hit || null;
  let hw = 0, aw = 0, d = 0;
  for (const f of rows) {
    const hg = f.teams.home.id === homeId ? f.goals.home : f.goals.away;
    const ag = f.teams.home.id === homeId ? f.goals.away : f.goals.home;
    if (hg > ag) hw++; else if (hg < ag) aw++; else d++;
  }
  const recent = [];
  for (const f of rows.slice(0, 5)) {
    const hId = f.teams.home.id, aId = f.teams.away.id;
    const det = await getFixtureDetails(f.fixture.id, cache);
    const formation = (det.formationByTeam[hId] || det.formationByTeam[aId])
      ? { home: det.formationByTeam[hId] || null, away: det.formationByTeam[aId] || null }
      : null;
    const lineups = (det.startXIByTeam[hId] || det.startXIByTeam[aId])
      ? { home: withoutGrid(det.startXIByTeam[hId]), away: withoutGrid(det.startXIByTeam[aId]) }
      : null;
    const events = det.events.map((e) => ({
      minute: e.minute, side: e.teamId === hId ? 'home' : 'away', type: e.type,
      player: e.player || null, playerOut: e.playerOut || null, playerIn: e.playerIn || null,
    }));
    recent.push({
      date: (f.fixture.date || '').slice(0, 10),
      comp: f.league && f.league.name || null,
      score: `${f.teams.home.name} ${f.goals.home}-${f.goals.away} ${f.teams.away.name}`,
      referee: f.fixture.referee || null,
      formation, lineups, events,
    });
  }
  const rec = {
    fetchedAt: todayISO(),
    recent,
    summary: `Cap la cap (${rows.length} meciuri): ${homeName} ${hw} - ${d} - ${aw} ${awayName}.`,
  };
  cache.h2h[key] = rec;
  return rec;
}

/* ---------- player careers (players/teams, cached 30d) ---------- */
// bumped when the way the national team is recognised changes: older answers are then looked up again
const NAT_V = 2;
const natUnknown = (e) => !e || e.natV !== NAT_V;
async function getCareer(playerId, cache, needClub = false, needNat = false) {
  cache.careers = cache.careers || {};
  const hit = cache.careers[playerId];
  // A cached "no career" is retried much sooner than a real one: a legitimately
  // empty answer is rare, and a wrongly-empty one hides a player's whole career
  // card for the full TTL.
  // `club` is undefined on entries cached before it existed (not the same as
  // null = "looked, no current club"), so a caller that needs it forces a refetch.
  // `natTeam` is undefined on entries cached before it existed, same convention as `club`.
  if (hit && hit.fetchedAt && !(needClub && hit.club === undefined) && !(needNat && natUnknown(hit)) &&
      daysBetween(todayISO(), hit.fetchedAt) < (hit.career ? CAREER_TTL : CAREER_EMPTY_TTL)) return hit.career;
  const j = await af('players/teams', { player: playerId });
  // af() returns null on a failed call (HTTP error, 429 after retries, API
  // error body, or the daily call budget being hit). That is "unknown", not
  // "this player has no career" -- never write it to the cache. It used to be
  // cached as null for 30 days: 715 of ~6000 cached careers were null, clustered
  // on the heavy cold-run days (13-16% null vs 2-5% normally), which is why
  // players like Mbappé and Daniel Maldini showed "career not available".
  if (!j) return hit ? hit.career : null;
  const rows = j.response || [];
  const clubs = rows
    .filter((r) => r.team && r.team.name && !looksNational(r.team.name) && Array.isArray(r.seasons) && r.seasons.length)
    .map((r) => ({ id: r.team.id != null ? r.team.id : null, name: r.team.name, min: Math.min(...r.seasons), max: Math.max(...r.seasons) }))
    .sort((a, b) => a.min - b.min || a.max - b.max);
  const thisYear = currentSeason();
  // Current club = a club he has a row for in the current season (latest join
  // wins, so a loan beats the parent club). A player with no appearance yet this
  // season gets none rather than last season's club: he may have moved in the
  // summer, and a wrong club on the pitch is worse than the age/nationality
  // fallback the UI shows when `club` is absent.
  const cur = clubs.filter((c) => c.max >= thisYear && c.id != null).sort((a, b) => b.min - a.min)[0];
  const club = cur ? { id: cur.id, name: cur.name } : null;
  const parts = clubs.map((c) => {
    const end = c.max >= thisYear ? 'prezent' : String(c.max);
    return c.min === c.max && end !== 'prezent'
      ? `${c.name} (${c.min})`
      : `${c.name} (${c.min}–${end})`;
  });
  const career = parts.length ? cleanCareerString(parts.slice(0, 10).join(' · ')) : null;
  // The senior national team he last played for (players/teams lists national
  // sides as rows too, youth/Olympic ones carry U21/Olympic in the name). The
  // API's nationality field is the citizenship (a Ivory Coast international born
  // in France still says France), so this is what tells them apart.
  const seniorNat = rows
    .filter((r) => r.team && r.team.name && isCountryName(r.team.name) && Array.isArray(r.seasons) && r.seasons.length)
    .map((r) => ({ name: r.team.name, max: Math.max(...r.seasons) }))
    .sort((a, b) => b.max - a.max)[0];
  const natTeam = seniorNat ? cc3(seniorNat.name) : null;
  // natWas: an earlier answer that has since changed, so packs filled with it get corrected
  const natWas = hit && hit.natTeam && hit.natTeam !== natTeam ? hit.natTeam : hit && hit.natWas;
  cache.careers[playerId] = { fetchedAt: todayISO(), career, club, natTeam, natV: NAT_V, ...(natWas ? { natWas } : {}), ...(hit && hit.tfAt ? { tfAt: hit.tfAt, tfCareer: hit.tfCareer } : {}) };
  return career;
}

/* ---------- full career from transfers?player= (cached 30d, budget-capped per run) ----------
   players/teams only knows clubs with recorded appearances, so loans and short spells go missing
   (Aouar at Roma). The transfer record has every move; careerFromTransfers() rebuilds the string from it.
   A career string an editor extended by hand (it equals neither the API base nor our earlier rebuild) is
   never overwritten. */
let _tfCalls = 0;
const tfCandidates = (doc, side) => {
  const t = doc.teams[side];
  const xi = new Set([].concat(t.confirmedXI || [], t.predictedXI || [], t.substitutes || []).map((x) => x.apiId).filter((x) => x != null));
  return (t.squad || []).filter((p) => p.apiId != null)
    .sort((a, b) => (xi.has(b.apiId) - xi.has(a.apiId)) || (((b.stats && b.stats.minutes) || 0) - ((a.stats && a.stats.minutes) || 0)))
    .slice(0, CAREER_MAX_PLAYERS);
};
function needsTransferCareer(doc, cache) {
  if (_tfCalls >= TRANSFER_CAREER_BUDGET) return false;
  return ['home', 'away'].some((side) => tfCandidates(doc, side).some((p) => {
    const e = cache.careers && cache.careers[p.apiId];
    return !e || !e.tfAt || daysBetween(todayISO(), e.tfAt) >= CAREER_TTL;
  }));
}
async function applyTransferCareers(doc, cache) {
  cache.careers = cache.careers || {};
  let changed = false, fetched = 0, kept = 0;
  for (const side of ['home', 'away']) {
    for (const p of tfCandidates(doc, side)) {
      let e = cache.careers[p.apiId];
      if (!e) { await getCareer(p.apiId, cache); e = cache.careers[p.apiId]; }
      if (!e) continue;
      const stale = !e.tfAt || daysBetween(todayISO(), e.tfAt) >= CAREER_TTL;
      const prevTf = e.tfCareer;
      if (stale && _tfCalls < TRANSFER_CAREER_BUDGET) {
        _tfCalls++;
        const j = await af('transfers', { player: p.apiId });
        if (!j) continue;                           // unknown, not "no transfers": try again next run
        const rows = ((j.response || [])[0] || {}).transfers || [];
        const compact = rows.map((r) => ({
          d: r.date, ty: r.type,
          i: r.teams && r.teams.in ? { id: r.teams.in.id, name: r.teams.in.name } : null,
          o: r.teams && r.teams.out ? { id: r.teams.out.id, name: r.teams.out.name } : null,
        }));
        e.tfCareer = careerFromTransfers(e.career, compact, looksNational) || null;
        e.tfAt = todayISO();
        fetched++;
      }
      if (!e.tfCareer || p.career === e.tfCareer) continue;
      if (!has(p.career) || p.career === e.career || p.career === prevTf) { p.career = e.tfCareer; changed = true; }
      else kept++;
    }
  }
  if (fetched || kept) console.log(`  transfer careers: ${fetched} fetched${kept ? `, ${kept} hand-edited kept` : ''} (${_tfCalls}/${TRANSFER_CAREER_BUDGET} calls this run)`);
  return changed;
}

async function applyCareers(doc, cache) {
  for (const side of ['home', 'away']) {
    const squad = doc.teams[side].squad || [];
    const targets = squad
      .map((p) => ({ p, id: p.apiId }))
      .filter((x) => x.id != null && !has(x.p.career))
      .sort((a, b) => ((b.p.stats && b.p.stats.minutes) || 0) - ((a.p.stats && a.p.stats.minutes) || 0))
      .slice(0, CAREER_MAX_PLAYERS);
    let filled = 0;
    for (const { p, id } of targets) {
      const c = await getCareer(id, cache);
      if (c) { p.career = c; filled++; }
    }
    if (filled) console.log(`  careers ${side}: ${filled}`);
  }
}

/* ---------- current club + the club's country (national-team matches) ----------
   On the pitch, a national-team player's label shows the club he plays for and
   that club's country instead of age/nationality (everyone on the side shares
   the nationality). Club comes from the same players/teams call as the career;
   the country from teams?id= (club countries never change, cached forever).
   Only for international competitions (competition.country === 'INT'). */
/* Fill `natTeam` in CLUB matches when the national team a player represents
   differs from the citizenship API-Football gives (nat): on the pitch the
   national team comes first. Fill-only: never overwrites a natTeam the
   editorial pass already set. */
// The check costs one players/teams call per player the first time (cached after),
// and doing thousands at once pushed a run into the daily limit on 2026-10-11. So
// it is gradual: at most NAT_CHECKS_PER_RUN uncached lookups per run, the likely
// starters of every match first (soonest kickoff first), then the rest of the
// squads. Players already answered cost nothing.
let natChecksLeft = Number(process.env.NAT_CHECKS_PER_RUN) || 120;
async function applyNatTeams(doc, cache, startersOnly) {
  if (!doc.competition || doc.competition.country === 'INT') return false;
  let touched = false;
  for (const side of ['home', 'away']) {
    const t = doc.teams[side];
    const ids = new Set([].concat(t.predictedXI || [], t.confirmedXI || [], t.substitutes || []).map((x) => x && x.apiId).filter((x) => x != null));
    for (const p of t.squad || []) {
      if (p.apiId == null || (startersOnly && !ids.has(p.apiId))) continue;
      // over the cap, the saved answer (possibly from before the last NAT_V) is still applied
      if (natChecksLeft > 0 && natUnknown(cache.careers && cache.careers[p.apiId])) {
        natChecksLeft--;
        await getCareer(p.apiId, cache, false, true);
      }
      if (applyNatAnswer(p, cache.careers && cache.careers[p.apiId])) touched = true;
    }
  }
  return touched;
}

/* ---------- season numbers on their own (the daily pass does this inside its top-up) ---------- */
async function applySeasonStats(doc, f) {
  let touched = false;
  const season = currentSeason();
  const leagueId = AF_LEAGUE_ID[f.comp] || f.leagueId || null;
  if (kickedOff(f.kickoff, Date.now())) return false;
  for (const side of ['home', 'away']) {
    const id = f[side + 'Id'];
    const squad = doc.teams[side].squad || [];
    if (id == null || !squad.length) continue;
    const sq = await getSquad(id, f[side], leagueId, season, lastPlayedDate(doc.teams[side].form, todayISO()));
    const fresh = (sq && sq.squad) || [];
    const fetched = fresh.some((x) => x.stats);
    for (const p of squad) {
      const match = p.apiId != null && fresh.find((x) => x.apiId === p.apiId);
      if (match && takeStats(p, match, fetched)) touched = true;
    }
    if (fetched && sq.fetchedAt && doc.teams[side].statsAt !== sq.fetchedAt) { doc.teams[side].statsAt = sq.fetchedAt; touched = true; }
  }
  if (touched) computeWatch(doc);
  return touched;
}

/* ---------- who is on loan (squad[].loan) ---------- */
async function applyLoans(doc, f, cache) {
  let touched = false;
  const season = currentSeason();
  for (const side of ['home', 'away']) {
    const squad = doc.teams[side].squad || [];
    if (doc.competition && doc.competition.country === 'INT') {
      const loans = {};
      for (const p of squad) {
        const e = cache.careers && cache.careers[p.apiId];
        if (p.club && e && loanFromCareer(e.tfCareer, p.club.name, season)) loans[p.apiId] = { from: null, since: null };
      }
      if (applyLoanList(squad, loans)) touched = true;
      continue;
    }
    const id = f[side + 'Id'];
    if (id == null || !squad.length) continue;
    const tr = await getTransfers(id, cache, true);
    if (tr.loans && applyLoanList(squad, tr.loans)) touched = true;
  }
  return touched;
}

/* What the pitch shows next to a player's age: the national team and a loan.
   One pass over the matches in the window, soonest first. */
async function pitchFactsPass(list, cache) {
  let packs = 0;
  const docs = list.map((f) => ({ f, path: `${MATCHES_DIR}/${f.slug}.json` })).map((x) => ({ ...x, doc: readJSON(x.path), touched: false })).filter((x) => x.doc && x.doc.teams);
  const step = async (name, fn) => {
    for (const x of docs) {
      try { if (await fn(x)) x.touched = true; } catch (e) { console.error(`  ${name} ${x.f.slug}: ${e.message}`); }
    }
  };
  if (PITCH_FACTS_ONLY) await step('season numbers', (x) => applySeasonStats(x.doc, x.f));
  await step('national teams (starters)', (x) => applyNatTeams(x.doc, cache, true));
  await step('loans', (x) => applyLoans(x.doc, x.f, cache));
  await step('national teams (squads)', (x) => applyNatTeams(x.doc, cache, false));
  for (const x of docs) if (x.touched) { writeJSON(x.path, x.doc); packs++; }
  console.log(`pitch facts: ${packs} of ${docs.length} pack(s) updated`);
}

async function getTeamCountry(teamId, cache) {
  cache.teamCountry = cache.teamCountry || {};
  if (String(teamId) in cache.teamCountry) return cache.teamCountry[teamId];
  const j = await af('teams', { id: teamId });
  if (!j) return null;   // failed call: unknown, not cached
  const row = j.response && j.response[0];
  const country = row && row.team && row.team.country ? cc3(row.team.country) : null;
  cache.teamCountry[teamId] = country;
  return country;
}

/* ---------- per-player fun facts (docs/data/players/<apiId>.json) ----------
   The editorial skill (match-data-json) researches 3-6 biographical facts per
   player ONCE and stores them in docs/data/players/<apiId>.json. They never go
   stale like form or news, so every later pack that includes the same player --
   a club match, a national-team match -- gets them here for free, without a
   new web search. Fill-only: a pack that already has funfacts for that player is
   left alone (the translation overlay maps arrays by index, so rewriting an
   already-translated array would misalign it). dry = just report whether
   anything would be filled. */
const playerRecordCache = new Map();
function playerRecord(apiId) {
  if (!playerRecordCache.has(apiId)) playerRecordCache.set(apiId, readJSON(`${PLAYERS_DIR}/${apiId}.json`));
  return playerRecordCache.get(apiId);
}
function playerFacts(apiId) {
  const j = playerRecord(apiId);
  return j && Array.isArray(j.funfacts) ? j.funfacts.filter((x) => typeof x === 'string' && x.trim()) : [];
}
function applyPlayerFacts(doc, dry = false) {
  let touched = false;
  for (const side of ['home', 'away']) {
    for (const p of (doc.teams && doc.teams[side] && doc.teams[side].squad) || []) {
      if (p.apiId == null) continue;
      if (!applyStoredFacts(dry ? { ...p } : p, playerRecord(p.apiId))) continue;
      if (dry) return true;
      touched = true;
    }
  }
  return touched;
}

/* ---------- player extras: honours (trophies?player=) and injury history (sidelined?player=) ----------
   Only for the likely XI of premium (deep) packs. Cached per player; a failed call is not cached. */
const EXTRAS_TTL = 30;
let extrasChecksLeft = Number(process.env.EXTRAS_PER_RUN) || 150;
async function getPlayerExtras(playerId, cache) {
  cache.playerExtras = cache.playerExtras || {};
  const hit = cache.playerExtras[playerId];
  // v: bump when formatHonours()/formatInjuries() change, so cached results are rebuilt
  if (hit && hit.v === 2 && hit.fetchedAt && daysBetween(todayISO(), hit.fetchedAt) < EXTRAS_TTL) return hit;
  if (extrasChecksLeft <= 0) return hit || null;
  extrasChecksLeft--;
  const [tj, sj] = await Promise.all([af('trophies', { player: playerId }), af('sidelined', { player: playerId })]);
  if (!tj && !sj) return hit || null;
  const rec = {
    v: 2,
    fetchedAt: todayISO(),
    honours: tj ? formatHonours(tj.response || []) : ((hit && hit.honours) || []),
    injuries: sj ? formatInjuries(sj.response || []) : ((hit && hit.injuries) || []),
  };
  cache.playerExtras[playerId] = rec;
  return rec;
}
function needsPlayerExtras(doc) {
  return doc.researchDepth === 'deep' && xiPlayers(doc).some(({ p }) => !Array.isArray(p.honours) || !Array.isArray(p.injuries));
}
async function applyPlayerExtras(doc, cache) {
  if (doc.researchDepth !== 'deep') return false;
  let touched = false;
  for (const { p } of xiPlayers(doc)) {
    const rec = await getPlayerExtras(p.apiId, cache);
    if (!rec) continue;
    if (JSON.stringify(p.honours) !== JSON.stringify(rec.honours)) { p.honours = rec.honours; touched = true; }
    if (JSON.stringify(p.injuries) !== JSON.stringify(rec.injuries)) { p.injuries = rec.injuries; touched = true; }
  }
  return touched;
}

async function applyClubs(doc, cache) {
  if (!doc.competition || doc.competition.country !== 'INT') return false;
  let touched = false;
  for (const side of ['home', 'away']) {
    for (const p of doc.teams[side].squad || []) {
      if (p.apiId == null) continue;
      await getCareer(p.apiId, cache, true);
      const entry = cache.careers && cache.careers[p.apiId];
      const club = entry && entry.club;
      if (!club) continue;
      const country = await getTeamCountry(club.id, cache);
      const next = { name: club.name, country };
      if (!p.club || p.club.name !== next.name || p.club.country !== next.country) { p.club = next; touched = true; }
    }
  }
  return touched;
}

/* ---------- transfers (transfers?team=, cached 7d) ----------
   API-Football's own transfer record for the club -- date, fee/type ("€25M",
   "Free", "Loan", "N/A") and both clubs involved, straight from the provider,
   same "no invented facts" guarantee as everything else here. Replaces what
   used to be a manual WebSearch job in the editorial skill: chasing footmercato/
   maxifoot tables by hand is slow and error-prone (their arrival/departure
   columns have been seen swapped for the same player across sources), while
   this is deterministic and free of that ambiguity -- teams.in/teams.out on
   each row says unambiguously which way a transfer went. */
function normalizeFee(type) {
  const s = String(type || '').trim();
  if (!s || /^n\/?a$/i.test(s)) return { fee: null, tag: null };
  if (/loan/i.test(s)) return { fee: null, tag: 'împrumut' };
  if (/free/i.test(s)) return { fee: null, tag: null };
  const m = s.match(/^([€£$])\s?(\d+(?:[.,]\d+)?)\s?([MK])$/i);
  if (m) {
    const [, cur, num, unit] = m;
    const curSuffix = cur === '€' ? '€' : cur === '£' ? '£' : '$';
    return { fee: `${num.replace(',', '.')} ${unit.toUpperCase()}${curSuffix}`, tag: null };
  }
  return { fee: null, tag: null };
}
async function getTransfers(teamId, cache, needLoans = false) {
  cache.transfers = cache.transfers || {};
  const hit = cache.transfers[teamId];
  if (hit && hit.fetchedAt && !(needLoans && !hit.data.loans) && daysBetween(todayISO(), hit.fetchedAt) < TRANSFERS_TTL) return hit.data;
  const j = await af('transfers', { team: teamId });
  // Failed call != "no transfers": don't cache an empty mercato for the TTL.
  if (!j) return hit ? hit.data : { mercatoIn: [], mercatoOut: [] };
  const rows = j.response || [];
  const cutoff = Date.now() - TRANSFER_WINDOW_DAYS * 86400000;
  const mercatoIn = [], mercatoOut = [];
  for (const row of rows) {
    const name = row.player && row.player.name;
    if (!name) continue;
    for (const tr of (row.transfers || [])) {
      const dt = tr.date ? new Date(tr.date).getTime() : NaN;
      if (Number.isNaN(dt) || dt < cutoff) continue;
      const teamIn = tr.teams && tr.teams.in, teamOut = tr.teams && tr.teams.out;
      const { fee, tag } = normalizeFee(tr.type);
      if (teamIn && teamIn.id === teamId && teamOut && teamOut.id !== teamId) {
        mercatoIn.push({ name, from: tag ? `${teamOut.name} (${tag})` : teamOut.name, fee, date: tr.date });
      } else if (teamOut && teamOut.id === teamId && teamIn && teamIn.id !== teamId) {
        mercatoOut.push({ name, to: tag ? `${teamIn.name} (${tag})` : teamIn.name, fee, date: tr.date });
      }
    }
  }
  // The API sometimes carries two records for the same move (e.g. a loan
  // logged both at the original date and again at an extension) -- dedupe by
  // player, keeping whichever duplicate actually has a fee, else the newest.
  function dedupe(arr) {
    const byPlayer = new Map();
    for (const x of arr) {
      const k = norm(x.name);
      const prev = byPlayer.get(k);
      if (!prev || (!prev.fee && x.fee) || (String(x.date) > String(prev.date))) byPlayer.set(k, x);
    }
    return [...byPlayer.values()];
  }
  const byDateDesc = (a, b) => String(b.date).localeCompare(String(a.date));
  const strip = (arr) => dedupe(arr).sort(byDateDesc).slice(0, 30).map(({ date, ...rest }) => rest);
  const loans = currentLoans(rows, teamId, `${currentSeason()}-06-01`, todayISO().slice(0, 10));
  const data = { mercatoIn: strip(mercatoIn), mercatoOut: strip(mercatoOut), loans };
  cache.transfers[teamId] = { fetchedAt: todayISO(), data };
  return data;
}

/* ---------- RSS news candidates (curated outlet feeds + Google News), no key ---------- */
const RSS_DAYS = 4;
const NEWS_PER_TEAM = 8;
function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, dd) => String.fromCodePoint(parseInt(dd, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, '').trim();
}
function isoDay(d) {
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10);
}
function parseRssItems(xml, defaultSource) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1];
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const link = (block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
    const pub = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
    const src = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1] || '';
    let title = decodeEntities(rawTitle);
    const source = decodeEntities(src) || defaultSource || null;
    if (source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3)).trim();
    if (!title) continue;
    items.push({ title, url: link.trim() || null, source, published: isoDay(pub) });
  }
  return items;
}
async function fetchRss(query, locale = 'hl=en-US&gl=US&ceid=US:en') {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${locale}`;
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (match-center prefetch)' } });
    if (!r.ok) { console.error(`  rss "${query}": HTTP ${r.status}`); return []; }
    return parseRssItems(await r.text(), null);
  } catch (e) {
    console.error(`  rss "${query}": ${e.message}`);
    return [];
  }
}
// Curated per-outlet feeds (docs: scripts/news-sources.mjs) -- one fetch per
// feed URL per script run, cached and reused across every team/fixture that
// shares a competition (a league's feed is the same regardless of which of
// its 20 clubs we're currently building news for).
const _curatedFeedCache = new Map();
async function fetchCuratedFeed(name, url) {
  if (_curatedFeedCache.has(url)) return _curatedFeedCache.get(url);
  let items = [];
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (match-center prefetch)' } });
    if (r.ok) items = parseRssItems(await r.text(), name);
    else console.error(`  news source "${name}": HTTP ${r.status}`);
  } catch (e) {
    console.error(`  news source "${name}": ${e.message}`);
  }
  _curatedFeedCache.set(url, items);
  return items;
}

/* ---------- Inoreader web feeds (OAuth) -- official-site and otherwise
   RSS-less sources (premierleague.com, ligue1.com, laliga.com, legaseriea.it,
   goal.com, footmercato.net, gazzetta.it, superliga.ro all have no working
   public RSS -- verified 2026-09-19/20, see news-sources.mjs's header).
   Inoreader turns any page into a monitored "web feed"; the user subscribed
   to these by hand in their own Inoreader account. Optional: if the three
   INOREADER_* secrets aren't set, this whole section quietly no-ops and
   teamNews() falls back to curated feeds + Google News as before. */
const INOREADER_DOMAINS = {
  'premierleague.com': ['Premier League'],
  'ligue1.com': ['Ligue 1'],
  'laliga.com': ['LaLiga'],
  'legaseriea.it': ['Serie A', 'Coppa Italia'],
  'gazzetta.it': ['Serie A', 'Coppa Italia'],
  'superliga.ro': ['Superliga'],
  // broad, multi-league sources -- filtered by team name like everything else
  'goal.com': ['Premier League', 'Ligue 1', 'LaLiga', 'Serie A', 'Coppa Italia', 'Bundesliga', '2. Bundesliga'],
  'footmercato.net': ['Premier League', 'Ligue 1', 'LaLiga', 'Serie A', 'Coppa Italia', 'Bundesliga', '2. Bundesliga'],
};
let _inoreaderToken = null; // { accessToken, expiresAt } -- one refresh per run, reused across every team/match
async function getInoreaderToken() {
  if (_inoreaderToken && Date.now() < _inoreaderToken.expiresAt) return _inoreaderToken.accessToken;
  const appId = process.env.INOREADER_APP_ID, appKey = process.env.INOREADER_APP_KEY, refreshToken = process.env.INOREADER_REFRESH_TOKEN;
  if (!appId || !appKey || !refreshToken) return null;
  const body = new URLSearchParams({ client_id: appId, client_secret: appKey, refresh_token: refreshToken, grant_type: 'refresh_token' });
  try {
    const r = await fetch('https://www.inoreader.com/oauth2/token', { method: 'POST', body });
    if (!r.ok) { console.error(`  inoreader token: HTTP ${r.status}`); return null; }
    const j = await r.json();
    if (!j.access_token) return null;
    _inoreaderToken = { accessToken: j.access_token, expiresAt: Date.now() + ((j.expires_in || 3600) - 300) * 1000 };
    return _inoreaderToken.accessToken;
  } catch (e) { console.error(`  inoreader token: ${e.message}`); return null; }
}
let _inoreaderStreams = null; // domain -> subscription streamId, resolved once per run
async function getInoreaderStreams(token) {
  if (_inoreaderStreams) return _inoreaderStreams;
  _inoreaderStreams = {};
  try {
    const r = await fetch('https://www.inoreader.com/reader/api/0/subscription/list', { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) { console.error(`  inoreader subs: HTTP ${r.status}`); return _inoreaderStreams; }
    const j = await r.json();
    for (const sub of (j.subscriptions || [])) {
      const site = `${sub.htmlUrl || ''} ${sub.url || ''}`;
      for (const domain of Object.keys(INOREADER_DOMAINS)) {
        if (site.includes(domain)) _inoreaderStreams[domain] = sub.id;
      }
    }
  } catch (e) { console.error(`  inoreader subs: ${e.message}`); }
  return _inoreaderStreams;
}
const _inoreaderItemCache = new Map(); // streamId -> items, one fetch per run
async function fetchInoreaderStream(streamId, token) {
  if (_inoreaderItemCache.has(streamId)) return _inoreaderItemCache.get(streamId);
  let items = [];
  try {
    const r = await fetch(`https://www.inoreader.com/reader/api/0/stream/contents/${encodeURIComponent(streamId)}?n=20`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (r.ok) {
      const j = await r.json();
      items = (j.items || []).map((it) => ({
        title: String((it.title || '')).trim(),
        url: (it.canonical && it.canonical[0] && it.canonical[0].href) || (it.alternate && it.alternate[0] && it.alternate[0].href) || null,
        source: (it.origin && it.origin.title) || null,
        published: it.published ? new Date(it.published * 1000).toISOString().slice(0, 10) : null,
      })).filter((x) => x.title);
    } else {
      console.error(`  inoreader stream: HTTP ${r.status}`);
    }
  } catch (e) { console.error(`  inoreader stream: ${e.message}`); }
  _inoreaderItemCache.set(streamId, items);
  return items;
}

async function teamNews(teamName, oppName, comp) {
  const cutoff = new Date(Date.now() - RSS_DAYS * 86400000).toISOString().slice(0, 10);
  const seen = new Set();
  const out = [];
  const add = (it) => {
    const k = norm(it.title);
    if (!k || seen.has(k)) return;
    if (!relevantNews(it, teamName, comp)) return;
    if (it.published && it.published < cutoff) return;
    seen.add(k);
    out.push(it);
  };
  // Curated outlet feeds first (higher signal, zero token cost).
  for (const src of NEWS_SOURCES[comp] || []) {
    for (const it of await fetchCuratedFeed(src.name, src.url)) add(it);
  }
  // Inoreader web feeds -- same higher-signal, zero-AI-cost tier as the
  // curated feeds above, for sources that have no RSS of their own.
  const inoToken = await getInoreaderToken();
  if (inoToken) {
    const streams = await getInoreaderStreams(inoToken);
    for (const [domain, comps] of Object.entries(INOREADER_DOMAINS)) {
      if (!comps.includes(comp) || !streams[domain]) continue;
      for (const it of await fetchInoreaderStream(streams[domain], inoToken)) add(it);
    }
  }
  const search = googleNewsSearches(teamName, oppName, comp, RSS_DAYS);
  for (const q of search.queries) {
    for (const it of await fetchRss(q, search.locale)) add(it);
  }
  out.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  return out.slice(0, NEWS_PER_TEAM);
}

/* ---------- predictions (predictions?fixture=) — API-Football's own
   algorithmic model, not AI-written. Not cached: the provider recomputes it
   roughly hourly as team news/form changes, and it's one call per fixture. */
function pct(v) {
  if (v == null) return null;
  const n = parseFloat(String(v).replace('%', '').replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}
async function getPredictions(eventId) {
  const j = await af('predictions', { fixture: eventId });
  const row = j && j.response && j.response[0];
  if (!row) return null;
  const pr = row.predictions || {};
  const comp = row.comparison || {};
  const side = (o) => (o && (o.home != null || o.away != null) ? { home: pct(o.home), away: pct(o.away) } : null);
  const out = {
    winnerName: (pr.winner && pr.winner.name) || null,
    winOrDraw: typeof pr.win_or_draw === 'boolean' ? pr.win_or_draw : null,
    advice: pr.advice || null,
    percent: pr.percent ? { home: pct(pr.percent.home), draw: pct(pr.percent.draw), away: pct(pr.percent.away) } : null,
    comparison: {
      form: side(comp.form), attack: side(comp.att), defense: side(comp.def),
      poisson: side(comp.poisson_distribution), h2h: side(comp.h2h), goals: side(comp.goals),
    },
  };
  if (!Object.values(out.comparison).some(Boolean)) out.comparison = null;
  const empty = !out.winnerName && !out.advice && !out.percent && !out.comparison;
  return empty ? null : out;
}

/* ---------- build one match file ---------- */
function emptyTeamBlock(name) {
  return {
    name, shortName: null, nickname: null, logo: null, colors: null,
    coach: { name: 'n/d' },
    formation: 'n/d', predictedXI: [], confirmedXI: null, substitutes: null, squad: [],
    form: null, absences: [], mercatoIn: [], mercatoOut: [], preseason: [],
    news: [], newsCandidates: [], stories: [],
  };
}

async function buildMatch(fx, season, cache) {
  const leagueId = AF_LEAGUE_ID[fx.comp] || fx.leagueId || null;
  const eventId = fx.eventId;

  const [homeSquad, awaySquad, meta, homeNews, awayNews, predictions] = await Promise.all([
    fx.homeId != null ? getSquad(fx.homeId, fx.home, leagueId, season) : Promise.resolve(null),
    fx.awayId != null ? getSquad(fx.awayId, fx.away, leagueId, season) : Promise.resolve(null),
    eventId != null ? getFixtureMeta(eventId, cache) : Promise.resolve({ referee: null, venue: null, lineups: null }),
    teamNews(fx.home, fx.away, fx.comp),
    teamNews(fx.away, fx.home, fx.comp),
    eventId != null ? getPredictions(eventId) : Promise.resolve(null),
  ]);

  const out = {
    slug: fx.slug,
    generatedAt: todayISO(),
    partial: true,
    sources: [{ ...SOURCE, accessed: todayDate() }],
    competition: { name: fx.comp, round: fx.round, country: fx.country || 'n/d', logo: leagueId ? await getLeagueLogo(leagueId, cache) : null },
    kickoff: fx.kickoff || 'n/d',
    venue: (meta && meta.venue) || { name: has(fx.venue) ? fx.venue : 'n/d', capacity: null, city: null, notes: null },
    referee: (meta && meta.referee) || { name: 'n/d', country: null, age: null, apps: null, ycPerMatch: null, rcPerMatch: null, history: null },
    h2h: { recent: [], summary: null },
    storyOfTheMatch: [],
    predictions: predictions || null,
    teams: { home: emptyTeamBlock(fx.home), away: emptyTeamBlock(fx.away) },
  };

  if (!has(out.venue.name) && fx.homeId != null) {
    const tv = await getTeamVenue(fx.homeId, cache);
    if (tv) out.venue = tv;
  }
  // Researched and cached by the AI editorial skill on `docs/data/teams/
  // <homeTeamId>.json` (venueStories), not fetched here -- see getSquad().
  if (homeSquad && homeSquad.venueStories && homeSquad.venueStories.length) {
    out.venue.stories = homeSquad.venueStories;
  }
  if (has(out.venue.city) && has(out.kickoff)) {
    const w = await getWeather(out.venue, out.kickoff, cache, out.competition && out.competition.country);
    if (w) out.venue.weather = w;
  }

  const bySide = {
    home: { id: fx.homeId, cache: homeSquad, news: homeNews },
    away: { id: fx.awayId, cache: awaySquad, news: awayNews },
  };
  for (const side of ['home', 'away']) {
    const t = out.teams[side];
    const { id, cache: sq, news } = bySide[side];
    if (id != null) t.logo = await getTeamLogo(id, cache);
    if (sq && sq.squad && sq.squad.length) {
      t.squad = sq.squad;   // apiId kept on each entry now (mc_entities identity key)
      if (sq.fetchedAt && sq.squad.some((x) => x.stats)) t.statsAt = sq.fetchedAt;
      if (sq.coach && sq.coach.name) t.coach = sq.coach;
      if (sq.nickname) t.nickname = sq.nickname;
      t.absences = await getAbsences(id, season);
    }
    if (id != null) {
      const tr = await getTransfers(id, cache);
      if (tr.mercatoIn.length) t.mercatoIn = tr.mercatoIn;
      if (tr.mercatoOut.length) t.mercatoOut = tr.mercatoOut;
    }
    if (news && news.length) t.newsCandidates = news;
    const lu = meta && meta.lineups && id != null ? meta.lineups[id] : null;
    if (lu && lu.xi.length === 11) {
      t.confirmedXI = lu.xi;
      t.predictedXI = lu.xi;
      if (has(lu.formation)) t.formation = lu.formation;
    }
    if (lu && lu.subs && lu.subs.length) t.substitutes = lu.subs;
    if (lu) await backfillLineupSquadGaps(t, season, leagueId, id);
    const col = meta && meta.colors && id != null ? meta.colors[id] : null;
    if (col && col.primary) t.colors = col;
  }
  return out;
}

// Standings change every matchday -- unlike most other prefill fields, a
// value here is never "done" just because it's non-null. Always overwrites
// doc.standings and each side's form.{table,position,last5,ppg,homeAway,note}
// with whatever getStandings() currently has, instead of only filling empty
// fields; this used to fill-once-and-freeze, so a match file built at
// matchday 3 kept showing "3 meciuri" for every team well into matchday 5+
// (reported 2026-09-13). Cheap to call every run regardless: getStandings()
// has its own STANDINGS_TTL-day cache and only re-hits the API when that
// expires, so calling this unconditionally does not add API cost, only lets
// the already-fresh cached value actually reach the file. Returns true if
// anything actually changed, so callers can track `touched` correctly.
async function refreshStandings(doc, fx, leagueId, season, cache) {
  const st = await getStandings(leagueId, season, cache);
  if (!st || !Array.isArray(st.rows) || !st.rows.length) return false;
  let changed = false;

  let rows = st.rows;
  if (Array.isArray(st.groups) && st.groups.length > 1) {
    const ids = [fx.homeId, fx.awayId];
    const g = st.groups.find((x) => x.rows.some((r) => ids.includes(r.teamId)));
    if (g) rows = g.rows;
  }
  const newStandings = { league: fx.comp, season, rows };
  if (JSON.stringify(doc.standings) !== JSON.stringify(newStandings)) {
    doc.standings = newStandings;
    changed = true;
  }

  for (const side of ['home', 'away']) {
    const t = doc.teams[side];
    const id = fx[side + 'Id'];
    const row = st.byId[id] || st.byName[norm(t.name)];
    if (!row) continue;
    const f = t.form || (t.form = { last5: [], ppg: null, homeAway: null, position: null, note: null });
    const before = JSON.stringify(f);

    if (row.position != null) f.position = row.position;
    if (row.played != null) {
      f.table = {
        played: row.played, win: row.win, draw: row.draw, loss: row.loss,
        gf: row.gf, ga: row.ga, points: row.points,
      };
    }
    const last5 = String(row.form || '').toUpperCase().split('').filter((x) => 'WDL'.includes(x)).slice(-5);
    if (last5.length) f.last5 = last5;
    if (row.played) f.ppg = Math.round((row.points / row.played) * 100) / 100;
    const homeAway = splitText(row.home, row.away);
    if (homeAway) f.homeAway = homeAway;
    if (row.points != null && row.played) {
      f.note = `Clasament ${season}/${(season + 1) % 100}: locul ${row.position}, ${row.points}p` +
        (row.gf != null ? ` (${row.gf}-${row.ga})` : '');
    }

    if (JSON.stringify(f) !== before) changed = true;
  }
  return changed;
}

async function applyStandingsAndForm(doc, fx, season, cache) {
  const leagueId = AF_LEAGUE_ID[fx.comp] || fx.leagueId || null;
  if (!leagueId) return;
  await refreshStandings(doc, fx, leagueId, season, cache);

  for (const side of ['home', 'away']) {
    const t = doc.teams[side];
    const id = fx[side + 'Id'];
    const f = t.form || (t.form = { last5: [], ppg: null, homeAway: null, position: null, note: null });

    if ((!f.recent || !f.recent.length) && id != null) {
      const guide = await getFormGuide(id, cache);
      if (guide.length) f.recent = guide;
    }
    if (id != null) {
      const nx = await getNextFixtures(id);
      if (nx.length) f.next = nx;
    }
    if (id != null && leagueId) {
      const ts = await getTeamStats(id, leagueId, season, cache);
      if (ts) f.stats = ts;
    }
    t.form = f;
  }

  if ((!doc.h2h.recent || !doc.h2h.recent.length) && fx.homeId != null && fx.awayId != null) {
    const h = await getH2H(fx.homeId, fx.awayId, fx.home, fx.away, cache);
    if (h && (h.recent.length || h.summary)) doc.h2h = { recent: h.recent, summary: h.summary };
  }
}

/* ---------- story seeds ---------- */
function computeStorySeeds(doc) {
  const out = [];
  for (const side of ['home', 'away']) {
    const t = doc.teams[side], nm = t.name;
    const f = t.form || {}, tb = f.table || {}, ts = f.stats || {};
    if (tb.points != null && tb.played) {
      out.push(`${nm} — locul ${f.position != null ? f.position : '?'} după ${tb.played} etape, ${tb.points} puncte, golaveraj ${tb.gf}-${tb.ga}.`);
    }
    const rec = (f.recent || []).map((r) => r.result).filter(Boolean);
    if (rec.length >= 3) {
      let run = 1;
      while (run < rec.length && rec[run] === rec[0]) run++;
      if (run >= 3) {
        const w = { W: 'victorii', D: 'egaluri', L: 'înfrângeri' }[rec[0]] || 'rezultate identice';
        out.push(`${nm} vine după ${run} ${w} la rând.`);
      } else {
        let unbeaten = 0;
        while (unbeaten < rec.length && rec[unbeaten] !== 'L') unbeaten++;
        if (unbeaten >= 3) out.push(`${nm} — ${unbeaten} meciuri fără înfrângere.`);
      }
    }
    if (ts.cleanSheets != null && tb.played && ts.cleanSheets >= Math.ceil(tb.played / 2)) {
      out.push(`${nm} a păstrat poarta intactă în ${ts.cleanSheets} din ${tb.played} etape.`);
    }
    const gfi = ts.goalsForByInterval || {};
    const late = (gfi['76-90'] || 0) + (gfi['91-105'] || 0);
    const totalFor = Object.values(gfi).reduce((a, b) => a + b, 0);
    if (totalFor >= 5 && late / totalFor >= 0.4) {
      out.push(`${nm} — ${late} din ${totalFor} goluri marcate după minutul 75.`);
    }
    const top = (t.squad || []).filter((p) => p.stats && p.stats.goals)
      .sort((a, b) => b.stats.goals - a.stats.goals)[0];
    if (top && top.stats.goals >= 2) {
      out.push(`${top.name} e cel mai bun marcator al echipei ${nm} în acest start de sezon (${top.stats.goals} goluri).`);
    }
  }
  if (doc.h2h && doc.h2h.summary) out.push(doc.h2h.summary);
  if (out.length) doc.storyOfTheMatch = out.slice(0, 8);
}

/* ---------- main ---------- */
async function main() {
  const fixtures = readJSON(FIXTURES) || [];
  const season = currentSeason();

  if (BACKFILL_HISTORY) {
    const cache = readJSON(CACHE_FILE) || {};
    await backfillHistory(fixtures, season, cache);
    saveCache(cache);
    console.log(`Backfill done. API-Football calls: ${_calls}`);
    return;
  }

  const from = todayDate();
  const to = new Date(Date.now() + DAYS_AHEAD * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });

  const inWindow = (f) => f.date && f.date !== 'n/d' && f.date >= from && f.date <= to && has(f.kickoff);
  // soonest-first, so if the per-run call budget runs out the nearest (most
  // useful) fixtures are the ones that got built
  const byKickoff = (a, b) => String(a.kickoff).localeCompare(String(b.kickoff));
  const due = fixtures.filter((f) => !f.ready && inWindow(f)).sort(byKickoff);
  const readyUpcoming = fixtures.filter((f) => f.ready && inWindow(f)).sort(byKickoff);

  if (PITCH_FACTS_ONLY) {
    const cache = readJSON(CACHE_FILE) || {};
    const until = new Date(Date.now() + PITCH_DAYS * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });
    await pitchFactsPass([...due, ...readyUpcoming].filter((f) => f.date <= until).sort(byKickoff), cache);
    saveCache(cache);
    console.log(`API-Football calls: ${_calls}`);
    return;
  }

  if (!due.length && !readyUpcoming.length) {
    console.log('No upcoming fixtures in range. Nothing to do.');
    return;
  }
  console.log(`${due.length} partial + ${readyUpcoming.length} ready fixture(s) in the next ${DAYS_AHEAD} days:`);

  const cache = readJSON(CACHE_FILE) || {};
  const liveSlugs = new Set(fixtures.map((f) => f.slug));
  const partialSlugs = new Set(existingPartialSlugs().filter((s) => liveSlugs.has(s)));

  // full packs for upcoming fixtures: top up squad[].career, the league table
  // and each side's next-3 fixtures where they're still missing
  for (const f of readyUpcoming) {
    const path = `${MATCHES_DIR}/${f.slug}.json`;
    const doc = readJSON(path);
    if (!doc || doc.partial) continue;
    // a moved match: the new time is saved at once, whatever else the pack needs
    if (syncKickoff(doc, f)) { writeJSON(path, doc); console.log(`- ${f.slug}: kickoff moved to ${f.kickoff}`); }
    if (applyKnownCoachChanges(doc)) { writeJSON(path, doc); console.log(`- ${f.slug}: head coach changed`); }
    const leagueId = AF_LEAGUE_ID[f.comp] || f.leagueId || null;
    const needCareer = ['home', 'away'].some((s) => (doc.teams[s].squad || []).some((p) => !has(p.career)));
    // Standings/form.table go stale every matchday, unlike most fields here —
    // always attempt a refresh (refreshStandings() no-ops cheaply via
    // getStandings()'s own TTL cache when nothing's actually changed), not
    // just when doc.standings happens to be empty. See refreshStandings()'s
    // comment for the bug this fixes.
    const needStandings = !!leagueId;
    const needNext = ['home', 'away'].some((s) => {
      const fm = doc.teams[s].form;
      return !fm || !fm.next || !fm.next.length;
    });
    const needVenue = !doc.venue || !has(doc.venue.name);
    const needPredictions = !doc.predictions;
    const needTrophies = ['home', 'away'].some((s) => {
      const c = doc.teams[s].coach;
      return c && has(c.name) && (!c.trophies || !c.trophies.length);
    });
    // A lineup slot (confirmed/predicted/substitute) can reference an apiId
    // missing from squad[] entirely -- fixtures/lineups and the squad
    // endpoints are fetched independently and don't always agree (see
    // backfillLineupSquadGaps()). Detecting this costs nothing extra (no
    // API call, just a local Set lookup); only fixing it does.
    const needLineupSquadGap = ['home', 'away'].some((s) => {
      const t = doc.teams[s];
      if (!t.squad || !t.squad.length) return false;
      const have = new Set(t.squad.map((p) => p.apiId).filter((x) => x != null));
      return [].concat(t.confirmedXI || [], t.predictedXI || [], t.substitutes || [])
        .some((slot) => slot.apiId != null && !have.has(slot.apiId));
    });
    // referee + confirmed XI + kit colours are usually only published by the
    // provider in the final day(s) before kickoff — buildMatch() only runs
    // once, well before that, for a pack that's already "ready", so without
    // this check they'd never be filled in.
    const needMatchDay = !has(doc.referee && doc.referee.name) || needLineupSquadGap ||
      ['home', 'away'].some((s) => !doc.teams[s].confirmedXI || !doc.teams[s].confirmedXI.length);
    // news and weather go stale, unlike the fields above — re-pull them every
    // run in the last 3 days before kickoff instead of only once when missing.
    const kickoffMs = has(doc.kickoff) ? new Date(doc.kickoff).getTime() : NaN;
    const hoursToKickoff = Number.isNaN(kickoffMs) ? Infinity : (kickoffMs - Date.now()) / 3600000;
    const inDayBeforeWindow = hoursToKickoff <= 72 && hoursToKickoff > -6;
    const needNews = inDayBeforeWindow;
    const needWeather = inDayBeforeWindow && has(doc.venue && doc.venue.city);
    // Only fill mercato when both arrays are still empty -- a non-empty one
    // may already carry editorial research richer than the API record, and
    // this isn't a "goes stale every matchday" field like standings above.
    const needMercato = ['home', 'away'].some((s) => {
      const tm = doc.teams[s];
      return !(tm.mercatoIn && tm.mercatoIn.length) && !(tm.mercatoOut && tm.mercatoOut.length);
    });
    const needFacts = applyPlayerFacts(doc, true);
    const needLinks = computeLinkLines(doc, true);
    const needWatch = computeWatch(structuredClone(doc));
    const needExtras = needsPlayerExtras(doc);
    const needTfCareer = needsTransferCareer(doc, cache);
    if (!needCareer && !needStandings && !needNext && !needVenue && !needPredictions && !needTrophies &&
        !needMatchDay && !needNews && !needWeather && !needMercato && !needFacts && !needLinks && !needWatch && !needExtras && !needTfCareer) continue;
    let touched = false;

    if (await applyClubs(doc, cache)) touched = true;
    if (applyPlayerFacts(doc)) touched = true;
    if (computeLinkLines(doc)) touched = true;
    if (computeWatch(doc)) touched = true;
    if (applyAges(doc, playerFacts)) touched = true;
    if (await applyPlayerExtras(doc, cache)) touched = true;
    if (needTfCareer && await applyTransferCareers(doc, cache)) touched = true;

    if (needNews) {
      const [hn, an] = await Promise.all([teamNews(f.home, f.away, f.comp), teamNews(f.away, f.home, f.comp)]);
      for (const [team, fresh, name] of [[doc.teams.home, hn, f.home], [doc.teams.away, an, f.away]]) {
        const stored = team.newsCandidates || [];
        const next = fresh.length ? fresh : stored.filter((it) => relevantNews(it, name, f.comp));
        if (fresh.length || next.length !== stored.length) { team.newsCandidates = next; touched = true; }
      }
    }
    if (needWeather) {
      const w = await getWeather(doc.venue, doc.kickoff, cache, doc.competition && doc.competition.country);
      if (w) { doc.venue.weather = w; touched = true; }
    }
    if (needMatchDay && f.eventId != null) {
      const meta = await getFixtureMeta(f.eventId, cache);
      if (meta.referee && !has(doc.referee && doc.referee.name)) { doc.referee = meta.referee; touched = true; }
      for (const side of ['home', 'away']) {
        const id = f[side + 'Id'];
        const lu = meta.lineups && id != null ? meta.lineups[id] : null;
        if (lu && lu.xi.length === 11 && (!doc.teams[side].confirmedXI || !doc.teams[side].confirmedXI.length)) {
          doc.teams[side].confirmedXI = lu.xi;
          if (has(lu.formation)) doc.teams[side].formation = lu.formation;
          touched = true;
        }
        if (lu && lu.subs && lu.subs.length && (!doc.teams[side].substitutes || !doc.teams[side].substitutes.length)) {
          doc.teams[side].substitutes = lu.subs;
          touched = true;
        }
        if (lu && await backfillLineupSquadGaps(doc.teams[side], season, leagueId, id)) touched = true;
        const col = meta.colors && id != null ? meta.colors[id] : null;
        if (col && col.primary && !doc.teams[side].colors) { doc.teams[side].colors = col; touched = true; }
      }
    }

    if (needVenue && f.homeId != null) {
      const tv = await getTeamVenue(f.homeId, cache);
      if (tv) { doc.venue = tv; touched = true; }
    }
    if (needPredictions && f.eventId != null) {
      const pr = await getPredictions(f.eventId);
      if (pr) { doc.predictions = pr; touched = true; }
    }
    if (needStandings) {
      if (await refreshStandings(doc, f, leagueId, season, cache)) touched = true;
    }
    for (const side of ['home', 'away']) {
      const id = f[side + 'Id'];
      if (id == null) continue;
      if (!doc.teams[side].logo) {
        const logo = await getTeamLogo(id, cache);
        if (logo) { doc.teams[side].logo = logo; touched = true; }
      }
      if (needMercato && !(doc.teams[side].mercatoIn && doc.teams[side].mercatoIn.length) &&
          !(doc.teams[side].mercatoOut && doc.teams[side].mercatoOut.length)) {
        const tr = await getTransfers(id, cache);
        if (tr.mercatoIn.length) { doc.teams[side].mercatoIn = tr.mercatoIn; touched = true; }
        if (tr.mercatoOut.length) { doc.teams[side].mercatoOut = tr.mercatoOut; touched = true; }
      }
      // Squad bio (nat/height/weight/birthCountry) and season stats
      // (apps/goals/minutes/...) were only ever copied onto a published
      // pack's squad[] once, at initial build -- never refreshed after,
      // the same "fill once, freeze forever" bug already fixed for
      // standings above. Stats go stale every matchday; bio fields are
      // effectively immutable, so those are only filled when still null.
      {
        const frozen = kickedOff(f.kickoff, Date.now());
        const sq = await getSquad(id, f[side === 'home' ? 'home' : 'away'], leagueId, season, lastPlayedDate(doc.teams[side].form, todayISO()));
        if (sq && sq.nickname && !doc.teams[side].nickname) {
          doc.teams[side].nickname = sq.nickname; touched = true;
        }
        if (side === 'home' && sq && sq.venueStories && sq.venueStories.length &&
            (!doc.venue.stories || !doc.venue.stories.length)) {
          doc.venue.stories = sq.venueStories; touched = true;
        }
        const ids = sq && sq.squad || [];
        for (const p of doc.teams[side].squad || []) {
          // Identity first (apiId, then name). A shirt number is only a last resort, and only when it is
          // unambiguous: API-Football reuses numbers inside a squad (two #10, two #7), and a plain
          // "name || number" find() copied the first #10's stats onto the other #10.
          let match = (p.apiId != null && ids.find((x) => x.apiId === p.apiId)) || ids.find((x) => norm(x.name) === norm(p.name));
          if (!match && p.number != null) {
            const sameNo = ids.filter((x) => x.number === p.number);
            const taken = new Set((doc.teams[side].squad || []).filter((q) => q !== p).map((q) => q.apiId));
            if (sameNo.length === 1 && !taken.has(sameNo[0].apiId)) match = sameNo[0];
          }
          if (!match) {
            // Not in the API squad any more (left / loan): a stats copy that another squad member carries
            // too is a leftover of the number-collision bug, not his own.
            if (p.stats) {
              const mine = JSON.stringify(p.stats);
              if ((doc.teams[side].squad || []).some((q) => q !== p && q.apiId !== p.apiId && q.stats && JSON.stringify(q.stats) === mine)) {
                p.stats = null; touched = true;
              }
            }
            continue;
          }
          if (!has(p.career) && match.apiId != null) {
            const c = await getCareer(match.apiId, cache);
            if (c) { p.career = c; touched = true; }
          }
          if (p.nat == null && match.nat != null) { p.nat = match.nat; touched = true; }
          if (p.height == null && match.height != null) { p.height = match.height; touched = true; }
          if (p.weight == null && match.weight != null) { p.weight = match.weight; touched = true; }
          if (p.birthCountry == null && match.birthCountry != null) { p.birthCountry = match.birthCountry; touched = true; }
          if (p.birthDate == null && match.birthDate != null) { p.birthDate = match.birthDate; touched = true; }
          if (p.photo == null && match.photo != null) { p.photo = match.photo; touched = true; }
          if (/^\S+\.\s/.test(p.name || '') && match.name && !/^\S+\.\s/.test(match.name)) {
            p.name = match.name; touched = true;
          }
          if (!frozen && takeStats(p, match, ids.some((x) => x.stats))) touched = true;
        }
        // the day the numbers are from: the page shows a season total only if it is after the last result
        if (!frozen && sq && sq.fetchedAt && ids.some((x) => x.stats) && doc.teams[side].statsAt !== sq.fetchedAt) {
          doc.teams[side].statsAt = sq.fetchedAt; touched = true;
        }
      }
      const fm = doc.teams[side].form;
      // The form guide and next-3 fixtures go stale every matchday, like
      // standings. They were filled once ("if empty") and then frozen, so a pack
      // built days before kickoff kept listing a match as "next" after it had been
      // played and left the result out of the guide (seen live: Romania v Sweden
      // built 29 Sep still ended its guide at 28 Sep after the 0-6 of 2 Oct).
      // getFormGuide() is safe to re-run: per-match formations/lineups/events come
      // from the fixtureDetails cache, so only a newly played match costs calls.
      // An empty API answer (failure or nothing left) never overwrites good data.
      if (fm && id != null) {
        const guide = await getFormGuide(id, cache);
        if (guide.length && JSON.stringify(guide) !== JSON.stringify(fm.recent || [])) { fm.recent = guide; touched = true; }
        const nx = await getNextFixtures(id);
        if (nx.length) {
          if (JSON.stringify(nx) !== JSON.stringify(fm.next || [])) { fm.next = nx; touched = true; }
        } else if (fm.next && fm.next.length) {
          const today = todayDate();
          const upcoming = fm.next.filter((x) => !x.date || x.date >= today);
          if (upcoming.length !== fm.next.length) { fm.next = upcoming; touched = true; }
        }
      }
      const coach = doc.teams[side].coach;
      const needCoachInfo = coach && has(coach.name) &&
        ((needTrophies && (!coach.trophies || !coach.trophies.length)) || !coach.photo || !coach.birthDate);
      if (needCoachInfo) {
        const cinfo = await getCoach(id);
        if (samePerson(coach, cinfo)) {
          if (!coach.photo && cinfo.photo) { coach.photo = cinfo.photo; touched = true; }
          if (!coach.birthDate && cinfo.birthDate) { coach.birthDate = cinfo.birthDate; touched = true; }
          if (needTrophies && (!coach.trophies || !coach.trophies.length)) {
            const list = await getTrophies('coach', cinfo.apiId, cache);
            if (list.length) { coach.trophies = list; touched = true; }
          }
        }
      }
    }
    if (!doc.competition.logo && leagueId) {
      const logo = await getLeagueLogo(leagueId, cache);
      if (logo) { doc.competition.logo = logo; touched = true; }
    }
    if (await applyCoachTrophies(doc, cache)) touched = true;   // by the coach's own id
    // after the bio fill above, so a birthDate that arrived in this very run is used straight away
    if (applyAges(doc, playerFacts)) touched = true;
    if (applyAbsenceStatus(doc)) touched = true;
    if (applyLineupNumbers(doc)) touched = true;
    if (touched) { writeJSON(path, doc); console.log(`- ${f.slug}: topped up`); }
  }

  for (const f of due) {
    const existing = readJSON(`${MATCHES_DIR}/${f.slug}.json`);
    if (existing && !existing.partial) {
      console.log(`- ${f.slug}: full pack already present, skipping`);
      partialSlugs.delete(f.slug);
      continue;
    }
    console.log(`- ${f.slug}:`);

    let doc;
    try {
      doc = await buildMatch(f, season, cache);
    } catch (e) {
      console.error(`  build failed: ${e.message}`);
      continue;
    }
    const gotSquad = doc.teams.home.squad.length || doc.teams.away.squad.length;
    if (!gotSquad && !existing) {
      console.log('  nothing usable from the API and no file yet — skipping');
      continue;
    }
    try {
      await applyStandingsAndForm(doc, f, season, cache);
      await applyCareers(doc, cache);
      await applyClubs(doc, cache);
      applyPlayerFacts(doc);
      computeLinkLines(doc);
      computeWatch(doc);
      applyAges(doc, playerFacts);
      applyAbsenceStatus(doc);
      applyLineupNumbers(doc);
      applyKnownCoachChanges(doc);
      await applyCoachTrophies(doc, cache);
    } catch (e) {
      console.error(`  enrich failed: ${e.message}`);
    }
    computeStorySeeds(doc);
    writeJSON(`${MATCHES_DIR}/${f.slug}.json`, doc);
    partialSlugs.add(f.slug);
    console.log(`  wrote docs/data/matches/${f.slug}.json (partial${doc.h2h.recent.length ? ', +h2h' : ''})`);
  }

  await pitchFactsPass([...due, ...readyUpcoming].sort(byKickoff), cache);

  saveCache(cache);
  writeJSON(PREVIEWS, [...partialSlugs].sort());
  console.log(`previews.json: ${partialSlugs.size} partial pack(s); API-Football calls: ${_calls}`);
}

// *.i18n.json sidecars (see scripts/validate-i18n.mjs) live in the same
// directory but aren't match docs -- never treat them as one.
function matchDocFilenames() {
  try { return readdirSync(MATCHES_DIR).filter((n) => n.endsWith('.json') && !n.endsWith('.i18n.json')); }
  catch { return []; }
}

function existingPartialSlugs() {
  return matchDocFilenames()
    .map((n) => ({ slug: n.replace(/\.json$/, ''), j: readJSON(`${MATCHES_DIR}/${n}`) }))
    .filter((x) => x.j && x.j.partial === true)
    .map((x) => x.slug);
}

function existingReadySlugs() {
  return matchDocFilenames()
    .map((n) => ({ slug: n.replace(/\.json$/, ''), j: readJSON(`${MATCHES_DIR}/${n}`) }))
    .filter((x) => x.j && x.j.partial !== true)
    .map((x) => x.slug);
}

// BACKFILL_HISTORY=1 one-off: every already-"ready" match file gets its
// h2h.recent[] / teams.<side>.form.recent[] re-fetched so the `formation` /
// `events` fields (added after these packs were originally built) get
// filled in. getH2H(..., true) forces past its normal 14-day cache; the
// per-fixture lineups/events lookups inside it are cached forever
// (cache.fixtureDetails), so this costs real API calls only for fixtures
// never looked up before.
async function backfillHistory(fixtures, season, cache) {
  const bySlug = {};
  for (const f of fixtures) bySlug[f.slug] = f;
  const slugs = existingReadySlugs();
  console.log(`Backfilling match history for ${slugs.length} ready match file(s)...`);
  let updated = 0;
  for (const slug of slugs) {
    const fx = bySlug[slug];
    if (!fx) continue;   // fixture rolled out of fixtures.json's window -- no team ids to work with
    const path = `${MATCHES_DIR}/${slug}.json`;
    const doc = readJSON(path);
    if (!doc || doc.partial) continue;
    let touched = false;
    if (fx.homeId != null && fx.awayId != null) {
      const h = await getH2H(fx.homeId, fx.awayId, fx.home, fx.away, cache, true);
      if (h && h.recent && h.recent.length) { doc.h2h.recent = h.recent; touched = true; }
    }
    for (const side of ['home', 'away']) {
      const id = fx[side + 'Id'];
      if (id == null) continue;
      const guide = await getFormGuide(id, cache);
      if (guide.length) {
        doc.teams[side].form = doc.teams[side].form || {};
        doc.teams[side].form.recent = guide;
        touched = true;
      }
    }
    if (touched) {
      writeJSON(path, doc);
      updated++;
      console.log(`  ${slug}: updated`);
    }
    saveCache(cache);   // save progress incrementally in case the run gets interrupted
  }
  console.log(`Backfill: ${updated}/${slugs.length} match file(s) updated.`);
}

// teamNews() and classifyReason() are reused by scripts/prematch-refresh.mjs, which imports this file: only run
// the daily pass when this file is the entry point.
export { teamNews, classifyReason, fetchRss };
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
