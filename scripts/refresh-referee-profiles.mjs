// Deterministic, no AI. For the referee of every match in the next days:
//   1. birth date and birth place, from Wikidata (the entity is searched by name and must be described as a referee,
//      with the first AND last name in its label; two candidates = ambiguous = nothing is taken). Kept once in
//      docs/data/referees/<key>.json under `born`; a referee with no clear article is not asked again for 90 days.
//   2. the season's matches in this competition (and cards, penalties) from API-Football, via lib/referee-stats.mjs
//      (one call per league per run, one events call per match, ever; events calls capped per run).
//   3. both written onto the packs: referee.birthDate, referee.birthPlace, referee.age (the page recomputes the age
//      from the birth date, so it never goes stale), referee.season.
// An abbreviated name ("F. Maresca") is not looked up: it cannot be tied to one person.
// Env: APIFOOTBALL_KEY (part 2 is skipped without it), DAYS_AHEAD (default 3), REFEREE_EVENT_CALLS (default 100).
// Requires Node 18+.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { refereeKey } from './lib/enrich-pack.mjs';
import { findRefereeEntity, findPage, wikidataBirth, ageOn, sleep } from './lib/wiki-people.mjs';
import { refereeSeasonStats, applyRefereeSeason } from './lib/referee-stats.mjs';

const MATCHES = 'docs/data/matches';
const REFEREES = 'docs/data/referees';
const DAYS_AHEAD = Number(process.env.DAYS_AHEAD) || 3;
const RECHECK_DAYS = 90;
const KEY = process.env.APIFOOTBALL_KEY || '';
const HOST = process.env.APIFOOTBALL_HOST || 'https://v3.football.api-sports.io';

const tz = 'Europe/Bucharest';
const day = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
const today = day(Date.now());
const horizon = day(Date.now() + DAYS_AHEAD * 86400000);
const daysSince = (iso) => (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${String(iso).slice(0, 10)}T12:00:00Z`)) / 86400000;
const has = (v) => v != null && v !== '' && v !== 'n/d';

const readJSON = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const writeJSON = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8');
const abbreviated = (name) => /^[A-ZÀ-Ý]\.?\s/.test(String(name || '').trim());

// the API wrapper lib/referee-stats.mjs expects: af(path, params) -> parsed JSON or null
let calls = 0, last = 0;
async function af(path, params) {
  if (!KEY) return null;
  if (calls >= 250) return null;
  const gap = Date.now() - last;
  if (gap < 250) await sleep(250 - gap);
  last = Date.now(); calls++;
  const qs = Object.entries(params || {}).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  try {
    const r = await fetch(`${HOST}/${path}?${qs}`, { headers: { 'x-apisports-key': KEY } });
    if (!r.ok) { console.error(`  af ${path}: HTTP ${r.status}`); return null; }
    const j = await r.json();
    const errs = j && j.errors;
    if (errs && (Array.isArray(errs) ? errs.length : Object.keys(errs).length)) { console.error(`  af ${path}: ${JSON.stringify(errs)}`); return null; }
    return j;
  } catch (e) { console.error(`  af ${path}: ${e.message}`); return null; }
}

const fixtures = (readJSON('docs/data/fixtures.json') || [])
  .filter((f) => f.date && f.date >= today && f.date <= horizon)
  .sort((a, b) => String(a.kickoff).localeCompare(String(b.kickoff)));

// 1. birth data -----------------------------------------------------------------------------------------------------
mkdirSync(REFEREES, { recursive: true });
const packs = [];
for (const f of fixtures) {
  const path = `${MATCHES}/${f.slug}.json`;
  const doc = existsSync(path) ? readJSON(path) : null;
  if (doc && doc.referee && has(doc.referee.name)) packs.push({ f, path, doc });
}
console.log(`${packs.length} match(es) in the next ${DAYS_AHEAD} day(s) with a referee.`);

const files = new Map();   // key -> file object (as stored)
let looked = 0;
for (const { doc } of packs) {
  const name = doc.referee.name, key = refereeKey(name);
  if (!key || files.has(key)) continue;
  const path = `${REFEREES}/${key}.json`;
  const file = readJSON(path) || { key, name, funfacts: [], sources: [] };
  files.set(key, file);
  if (abbreviated(name)) continue;
  if (file.born && (file.born.date || file.born.year || file.born.place)) continue;
  if (file.bornCheckedAt && daysSince(file.bornCheckedAt) <= RECHECK_DAYS) continue;
  if (looked >= 25) continue;   // politeness: a few Wikipedia lookups per run, the rest next run
  looked++;
  let found = null;
  try {
    let ent = await findRefereeEntity(name);
    if (!ent) {   // names Wikidata's search misses (accents): the Wikipedia article, its title must carry the whole name
      const page = await findPage({ kind: 'referee', name, team: null, country: doc.referee.country || null, age: null, birthDate: null }, { strict: true });
      if (page && page.qid) ent = { id: page.qid };
    }
    const b = ent && await wikidataBirth(ent.id);
    if (b) found = { ...b, wikidata: ent.id, url: `https://www.wikidata.org/wiki/${ent.id}`, accessed: today };
  } catch (e) { console.log(`  ${name}: lookup failed (${e.message})`); continue; }   // not marked as checked: tried again next run
  if (found) { file.born = found; delete file.bornCheckedAt; console.log(`  ${name}: born ${found.date || found.year || '?'} in ${found.place || '?'}`); }
  else { file.bornCheckedAt = today; console.log(`  ${name}: no unambiguous article, checked ${today}`); }
  writeJSON(path, file);
  await sleep(200);
}

// 2. the season's matches (API-Football) ------------------------------------------------------------------------------
const budget = { left: Number(process.env.REFEREE_EVENT_CALLS) || 100 };
const seasonOf = (date) => { const y = Number(String(date).slice(0, 4)), m = Number(String(date).slice(5, 7)); return m >= 7 ? y : y - 1; };
let seasonSet = 0;
if (KEY) {
  for (const p of packs) {
    if (!p.f.leagueId) continue;
    try {
      const rs = await refereeSeasonStats({ af, doc: p.doc, fixture: p.f, season: seasonOf(p.f.date), budget });
      console.log(`  season (${p.doc.referee.name}, league ${p.f.leagueId}): ${rs ? `${rs.matches} match(es), ${rs.fetched} event call(s)` : budget.left <= 0 ? 'event budget used up, next run' : 'none found'}`);
      if (rs && applyRefereeSeason(p.doc, p.f.comp, rs)) { p.touched = true; seasonSet++; }
    } catch (e) { console.log(`  season stats failed for ${p.doc.referee.name}: ${e.message}`); }
  }
} else console.log('No APIFOOTBALL_KEY: season statistics skipped.');

// 3. write it onto the packs -------------------------------------------------------------------------------------------
let changed = 0;
for (const p of packs) {
  const r = p.doc.referee;
  const file = files.get(refereeKey(r.name));
  const born = file && file.born;
  if (born) {
    if (born.date && r.birthDate !== born.date) { r.birthDate = born.date; p.touched = true; }
    if (born.place && r.birthPlace !== born.place) { r.birthPlace = born.place; p.touched = true; }
    const age = born.date ? ageOn(born.date, today) : null;
    if (age != null && r.age !== age) { r.age = age; p.touched = true; }
  }
  if (p.touched) { writeJSON(p.path, p.doc); changed++; }
}
console.log(`Referee profiles: ${changed} pack(s) updated (${seasonSet} with season statistics), ${looked} Wikipedia lookup(s), ${calls} API call(s).`);
