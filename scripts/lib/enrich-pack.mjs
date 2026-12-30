// Pure helpers (no I/O, no network) that enrich a match pack from data it already holds or
// from API-Football rows handed in by the caller. Used by scripts/prefetch-preview.mjs.
//
//  - computeLinkLines(doc): fills squad[].linkLine from the head-to-head meetings that carry
//    goal / red-card events ("direct history vs this opponent"), deterministically.
//  - formatHonours(rows) / formatInjuries(rows): compact player extras from trophies?player=
//    and sidelined?player= responses.

import { cleanCareerString, isNationalName } from './career.mjs';
import { fixMojibake } from '../../supabase/functions/_shared/mojibake.mjs';

const strip = (s) => String(s || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

// "O. Dembélé" (event, abbreviated) vs "Ousmane Dembélé" (squad); also "Oso" vs "Oso".
export function nameMatches(eventName, squadName) {
  const e = strip(eventName).split(' ').filter(Boolean);
  const s = strip(squadName).split(' ').filter(Boolean);
  if (!e.length || !s.length) return false;
  const initials = [];
  while (e.length > 1 && e[0].length === 1) initials.push(e.shift());
  if (!e.length) return false;
  if (!e.every((w) => s.includes(w))) return false;
  return !initials.length || s.some((w) => w[0] === initials[0]);
}

const sameTeam = (a, b) => {
  const x = strip(a), y = strip(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
};

const ddmmyyyy = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso || '');
};

function describe(list) {
  const byDate = new Map();
  for (const x of list) {
    if (!byDate.has(x.date)) byDate.set(x.date, []);
    if (x.minute != null) byDate.get(x.date).push(x.minute);
  }
  return [...byDate.entries()]
    .map(([date, mins]) => `${ddmmyyyy(date)}${mins.length ? ` (min. ${mins.join(', ')})` : ''}`)
    .join('; ');
}

// Returns true when it changed (or, with dry = true, would change) at least one linkLine.
export function computeLinkLines(doc, dry = false) {
  const meetings = ((doc.h2h && doc.h2h.recent) || []).filter((r) => r && Array.isArray(r.events) && r.events.length);
  if (!meetings.length) return false;
  const players = [];
  for (const side of ['home', 'away']) {
    for (const p of (doc.teams && doc.teams[side] && doc.teams[side].squad) || []) players.push({ side, p });
  }
  const agg = new Map();
  for (const m of meetings) {
    const sc = /^(.*) (\d+)-(\d+) (.*)$/.exec(m.score || '');
    if (!sc) continue;
    const teamOf = { home: sc[1], away: sc[4] };
    for (const e of m.events) {
      if ((e.type !== 'goal' && e.type !== 'red') || !e.player) continue;
      const cands = players.filter((x) => nameMatches(e.player, x.p.name));
      if (cands.length !== 1) continue;                    // unknown or ambiguous: say nothing
      const { side, p } = cands[0];
      // only what he did FOR his current club against the current opponent
      if (!sameTeam(teamOf[e.side], doc.teams[side].name)) continue;
      const rec = agg.get(p) || { side, goals: [], reds: [] };
      (e.type === 'goal' ? rec.goals : rec.reds).push({ date: m.date, minute: e.minute });
      agg.set(p, rec);
    }
  }
  let changed = false;
  for (const [p, rec] of agg) {
    if (p.linkLine) continue;
    const opp = doc.teams[rec.side === 'home' ? 'away' : 'home'].name;
    const n = meetings.length;
    // "ultimele N" only when every examined meeting has events; otherwise say what we actually counted
    const complete = n === ((doc.h2h.recent || []).length);
    const span = n === 1 ? (complete ? `În ultimul duel direct cu ${opp}` : `Într-un duel direct recent cu ${opp}`)
      : complete ? `În ultimele ${n} dueluri directe cu ${opp}` : `În ${n} dueluri directe recente cu ${opp}`;
    const bits = [];
    if (rec.goals.length) bits.push(`${rec.goals.length} ${rec.goals.length === 1 ? 'gol' : 'goluri'} — ${describe(rec.goals)}`);
    if (rec.reds.length) bits.push(`cartonaș roșu — ${describe(rec.reds)}`);
    if (!bits.length) continue;
    if (dry) return true;
    p.linkLine = `${span}: ${bits.join('; ')}.`;
    changed = true;
  }
  return changed;
}

const YOUTH = /\bu-?\d{2}\b|youth|junior|reserve|premier league 2|primavera|academy|u\d{2}|juvenil/i;
// friendlies and invitational cups add noise, not honours a commentator would quote
const MINOR = /gamper|friendl|florida cup|queensland|revello|tournoi|international champions cup|audi cup|emirates cup/i;
// API-Football names some national cups just "Cup" / "Super Cup": add the country so they are readable
const GENERIC = /^(super |league )?cup$/i;

// trophies?player= rows -> ["Ligue 1 ×3 (2022-23, 2023-24, 2024-25)", "Coupe de France (2023-24)", ...]
export function formatHonours(rows) {
  const groups = new Map();
  for (const r of rows || []) {
    if (!r || r.place !== 'Winner' || !r.league || YOUTH.test(r.league) || MINOR.test(r.league)) continue;
    const name = GENERIC.test(r.league) && r.country && !/^world$|^europe$/i.test(r.country) ? `${r.league} (${r.country})` : r.league;
    const g = groups.get(name) || [];
    if (r.season != null) g.push(String(r.season));
    groups.set(name, g);
  }
  return [...groups.entries()]
    .map(([league, seasons]) => ({ league, seasons: [...new Set(seasons)].sort().reverse(), n: seasons.length || 1 }))
    .sort((a, b) => b.n - a.n || String(b.seasons[0] || '').localeCompare(String(a.seasons[0] || '')))
    .slice(0, 8)
    .map(({ league, seasons, n }) => {
      const list = seasons.slice(0, 4).join(', ') + (seasons.length > 4 ? ', …' : '');
      return n > 1 ? `${league} ×${n}${list ? ` (${list})` : ''}` : `${league}${list ? ` (${list})` : ''}`;
    });
}

const INJURY = /injur|illness|surgery|fracture|ligament|muscle|strain|sprain|concussion|virus|covid|torn|rupture|fatigue|knock|bruise|tendon|hernia|groin|hamstring|knee|ankle|calf|thigh|back|foot|shoulder/i;

// sidelined?player= rows -> last 5 injuries [{type, start, end}], newest first
export function formatInjuries(rows) {
  return (rows || [])
    .filter((r) => r && r.type && INJURY.test(r.type) && !/suspend|coach|decision|international/i.test(r.type))
    .map((r) => ({ type: String(r.type), start: r.start ? String(r.start).slice(0, 10) : null, end: r.end ? String(r.end).slice(0, 10) : null }))
    .sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')))
    .slice(0, 5);
}

// XI players of a pack (predicted or confirmed) as {side, p} entries
export function xiPlayers(doc) {
  const out = [];
  for (const side of ['home', 'away']) {
    const t = doc.teams && doc.teams[side];
    if (!t) continue;
    const ids = new Set([].concat(t.predictedXI || [], t.confirmedXI || []).map((x) => x && x.apiId).filter((x) => x != null));
    for (const p of t.squad || []) if (p.apiId != null && ids.has(p.apiId)) out.push({ side, p });
  }
  return out;
}

// team id from the logo URL ("…/football/teams/95.png")
export function teamIdFromLogo(logo) {
  const m = /\/teams\/(\d+)\.png/.exec(logo || '');
  return m ? Number(m[1]) : null;
}

// Exact age on a given day from a birth date ("YYYY-MM-DD"). API-Football's own `age` field is
// not reliable (it comes out a year low for most players born after January), so the age shown
// is always derived from the birth date, on the day of the match.
export function ageOn(birthDate, onDate) {
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate || '');
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(onDate || '');
  if (!b || !d) return null;
  let age = Number(d[1]) - Number(b[1]);
  if (Number(d[2]) < Number(b[2]) || (Number(d[2]) === Number(b[2]) && Number(d[3]) < Number(b[3]))) age--;
  return age >= 14 && age <= 60 ? age : null;   // anything else is a bad birth date: keep the old value
}

// Is the stored record (docs/data/players/<apiId>.json) about the player this squad entry names?
// API-Football sometimes hands a youngster's id to an established player and takes it back later,
// so facts researched meanwhile stay on the id: "R. Watson" carried Levi Colwill's. One shared name
// word of 3+ letters is enough; a garbled (double-encoded) or too short name proves nothing.
const LETTERS = { 'ı': 'i', 'ł': 'l', 'ø': 'o', 'đ': 'd', 'ß': 'ss', 'æ': 'ae' };
const GARBLED = /[ÃÄÈ]|Å[\u0080-¿Œ-™]/;   // double-encoded UTF-8 ("N. Äelik" for Čelik)
export function samePlayerName(a, b) {
  if (!a || !b || GARBLED.test(a) || GARBLED.test(b)) return true;
  const words = (s) => strip(String(s).replace(/[ıłøđßæ]/gi, (c) => LETTERS[c.toLowerCase()] || c)).split(' ').filter((w) => w.length >= 3);
  const x = words(a), y = words(b);
  return !x.length || !y.length || x.some((w) => y.includes(w));
}

// Copies a stored record's facts and pronunciation onto a squad entry (fill-only; a rev >= 2 file
// replaces the first pass's facts). A record about someone else is not copied, and what was copied
// from it earlier is taken back off. True when the entry changed.
export function applyStoredFacts(p, rec) {
  if (!p || !rec) return false;
  const facts = Array.isArray(rec.funfacts) ? rec.funfacts.filter((x) => typeof x === 'string' && x.trim()) : [];
  const pron = typeof rec.pronunciation === 'string' && rec.pronunciation.trim() && rec.pronunciation.length <= 120 ? rec.pronunciation.trim() : null;
  const have = Array.isArray(p.funfacts) && p.funfacts.length;
  let changed = false;
  if (!samePlayerName(rec.name, p.name)) {
    if (have && facts.length && JSON.stringify(p.funfacts) === JSON.stringify(facts)) { delete p.funfacts; changed = true; }
    if (pron && p.pronunciation === pron) { p.pronunciation = null; changed = true; }
    return changed;
  }
  if (pron && !p.pronunciation) { p.pronunciation = pron; changed = true; }
  if (facts.length && (!have || (rec.rev >= 2 && JSON.stringify(p.funfacts) !== JSON.stringify(facts)))) { p.funfacts = facts.slice(); changed = true; }
  return changed;
}

// Birth date out of the stored player facts (docs/data/players/<apiId>.json). API-Football leaves
// birth.date empty for many young players, and its own `age` is then a year low for most of them.
// The facts are researched from a source that names the date in full ("S-a născut la 22 aprilie 2008
// în ..."), so that one sentence shape is read, strictly, and nothing else is guessed.
const RO_MONTH = { ianuarie: 1, februarie: 2, martie: 3, aprilie: 4, mai: 5, iunie: 6, iulie: 7, august: 8, septembrie: 9, octombrie: 10, noiembrie: 11, decembrie: 12 };
export function birthDateFromFacts(facts) {
  for (const f of Array.isArray(facts) ? facts : []) {
    const m = /^\s*(?:s-a născut|este născut|născut)\s+(?:la|pe)\s+(\d{1,2})\s+([a-zăâîșț]+)\s+(\d{4})\b/i.exec(String(f));
    const mo = m && RO_MONTH[m[2].toLowerCase()];
    if (!mo) continue;
    const day = Number(m[1]), year = Number(m[3]);
    const dt = new Date(Date.UTC(year, mo - 1, day));
    if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== day) continue;   // 31 februarie etc.
    return year + '-' + String(mo).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  }
  return null;
}

// Sets age on every squad player and on the coach that has a birthDate; true when something changed.
// factsFor(apiId) (optional) returns the stored fun facts of a player: when API-Football gave no
// birth date, the one in the facts is taken (and kept on the player) so the age is exact too.
export function applyAges(doc, factsFor) {
  const on = (doc.kickoff || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  let changed = false;
  for (const side of ['home', 'away']) {
    const t = doc.teams && doc.teams[side];
    if (!t) continue;
    for (const p of [...(t.squad || []), ...(t.coach ? [t.coach] : [])]) {
      // Players only (a coach's id is in another id space). The API's age is at most a year low, so a
      // date that puts the player any other way off belongs to a different person (a facts file
      // saved under a wrong id): not trusted.
      if (!p.birthDate && p !== t.coach && typeof factsFor === 'function' && p.apiId != null) {
        const b = birthDateFromFacts(factsFor(p.apiId));
        const exact = ageOn(b, on);
        if (exact != null && (p.age == null || exact - p.age === 0 || exact - p.age === 1)) { p.birthDate = b; changed = true; }
      }
      const a = ageOn(p.birthDate, on);
      if (a != null && p.age !== a) { p.age = a; changed = true; }
    }
  }
  return changed;
}

// A lineup slot (predictedXI / confirmedXI / substitutes) written without a shirt number -- the
// deep build sometimes does -- shows its position label on the pitch disc instead of the number.
// Takes the number from the squad entry with the same apiId (else the same name); true when changed.
export function applyLineupNumbers(doc) {
  let changed = false;
  for (const side of ['home', 'away']) {
    const t = doc.teams && doc.teams[side];
    if (!t || !Array.isArray(t.squad)) continue;
    for (const slot of [].concat(t.predictedXI || [], t.confirmedXI || [], t.substitutes || [])) {
      if (!slot || slot.number != null) continue;
      const p = (slot.apiId != null && t.squad.find((x) => x.apiId === slot.apiId)) ||
        t.squad.find((x) => x.name && x.name === slot.name);
      if (p && p.number != null) { slot.number = p.number; changed = true; }
    }
  }
  return changed;
}

// Squad players of a pack in research priority: likely starters first (both teams), then the
// matchday bench (when published), then everyone else by minutes played this season.
// With wholeSquad = false only the starters are returned.
export function squadByPriority(doc, wholeSquad) {
  const tiers = [[], [], []];
  for (const side of ['home', 'away']) {
    const t = doc.teams && doc.teams[side];
    if (!t) continue;
    const xi = new Set([].concat(t.predictedXI || [], t.confirmedXI || []).map((x) => x && x.apiId).filter((x) => x != null));
    const bench = new Set((t.substitutes || []).map((x) => x && x.apiId).filter((x) => x != null));
    for (const p of t.squad || []) {
      if (p.apiId == null) continue;
      if (xi.has(p.apiId)) tiers[0].push({ side, p });
      else if (wholeSquad) (bench.has(p.apiId) ? tiers[1] : tiers[2]).push({ side, p });
    }
  }
  tiers[2].sort((a, b) => ((b.p.stats && b.p.stats.minutes) || 0) - ((a.p.stats && a.p.stats.minutes) || 0));
  return [].concat(tiers[0], tiers[1], tiers[2]);
}

// file-name key for a referee (they have no id in the data): "Willy Delajod" -> "willy-delajod"
export function refereeKey(name) {
  return strip(name).replace(/\s+/g, '-').replace(/^-+|-+$/g, '');
}

// API-Football (and some feeds) send HTML entities inside names ("L. O&apos;Nien", "M. N&apos;Diaye")
// and some names double-encoded ("Dani MartÃ­nez", see supabase/functions/_shared/mojibake.mjs).
// decodeText() turns both into the real characters; decodeDeep() does it for every string of an object
// in place (URLs are left alone) and reports whether anything changed.
const NAMED = { apos: "'", quot: '"', amp: '&', lt: '<', gt: '>', nbsp: ' ' };
export function decodeText(s) {
  if (typeof s !== 'string' || /^https?:\/\//i.test(s)) return s;
  s = fixMojibake(s);
  if (s.indexOf('&') < 0) return s;
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return m; } })
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return m; } })
    .replace(/&(apos|quot|amp|lt|gt|nbsp);/g, (m, n) => NAMED[n]);
}
export function decodeDeep(o) {
  let changed = false;
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        if (typeof node[i] === 'string') { const v = decodeText(node[i]); if (v !== node[i]) { node[i] = v; changed = true; } }
        else if (node[i] && typeof node[i] === 'object') walk(node[i]);
      }
    } else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === 'string') { const d = decodeText(v); if (d !== v) { node[k] = d; changed = true; } }
        else if (v && typeof v === 'object') walk(v);
      }
    }
  };
  walk(o);
  return changed;
}

// absences[] (API-Football injuries/suspensions plus what the editorial pass added) -> squad[].status, so a
// suspended, injured or doubtful player is marked on the pitch and on his card, not only listed in the
// absences panel. A player no longer in absences[] whose status has no note (nothing editorial to lose) goes
// back to "available". Returns true when something changed.
const ABS_STATUS = { injury: 'out', suspension: 'suspended', doubt: 'doubt' };
// The official team sheet beats the injury list: whoever starts or sits on the bench is not absent. API-Football's
// fixture injuries have listed starters as injured (Thiaw and Jair Cunha, Newcastle v Forest, 30 Dec 2026).
function dropAbsencesOnTheSheet(doc, side) {
  const t = doc.teams[side];
  if (!t.confirmedXI || !t.confirmedXI.length) return false;
  const sheet = t.confirmedXI.concat(t.substitutes || []);
  const onSheet = (p) => sheet.find((x) => x.apiId != null && x.apiId === p.apiId);
  let changed = false;
  const names = sheet.map((x) => x.name);
  for (const p of t.squad || []) {
    if (!onSheet(p)) continue;
    names.push(p.name);
    if (p.status && p.status !== 'available') { p.status = 'available'; p.statusNote = null; changed = true; }
  }
  const gone = (t.absences || []).filter((a) => a.name && names.some((n) => n && nameMatches(a.name, n)));
  if (!gone.length) return changed;
  t.absences = t.absences.filter((a) => !gone.includes(a));
  if (doc.refresh && doc.refresh.changes) {
    doc.refresh.changes = doc.refresh.changes.filter((c) => !(c.kind === 'absence' && c.side === side && gone.some((a) => c.text.startsWith(a.name))));
  }
  return true;
}

export function applyAbsenceStatus(doc) {
  let changed = false;
  for (const side of ['home', 'away']) {
    const t = doc.teams && doc.teams[side];
    if (!t) continue;
    if (dropAbsencesOnTheSheet(doc, side)) changed = true;
    const hit = new Set();
    for (const a of t.absences || []) {
      const want = ABS_STATUS[a && a.reason];
      if (!want || !a.name) continue;
      const cands = (t.squad || []).filter((p) => nameMatches(a.name, p.name));
      if (cands.length !== 1) continue;           // unknown or ambiguous: leave it
      const p = cands[0];
      hit.add(p);
      if (p.status !== want) { p.status = want; changed = true; }
      if (a.detail && p.statusNote !== a.detail) { p.statusNote = a.detail; changed = true; }
    }
    for (const p of t.squad || []) {
      if (!hit.has(p) && (p.status === 'out' || p.status === 'suspended' || p.status === 'doubt') && !p.statusNote) { p.status = 'available'; changed = true; }
    }
  }
  return changed;
}

// ---- squad[].career from transfers?player= ------------------------------------------------------
// players/teams (the base career string, "Club (2016–2022) · Club2 (2023–prezent)") only lists clubs
// where the API recorded appearances, so a loan or a short spell can be missing (Aouar at Roma) and the
// years follow seasons, not dates. transfers?player= gives every move with its date and type
// ("Loan", "Free", "€25M", "Back from loan", "N/A"). This rebuilds the string from that timeline and
// keeps the base clubs the transfer record knows nothing about (B teams, academies).
const keyOf = (n) => strip(n);
const parseBaseCareer = (str) => String(str || '').split(' · ').map((part) => {
  const m = /^(.*?)\s*\((\d{4})(?:[–-](\d{4}|prezent))?\)$/.exec(part.trim());
  return m ? { name: m[1], min: +m[2], max: m[3] === 'prezent' ? 'prezent' : (m[3] ? +m[3] : +m[2]) } : null;
}).filter(Boolean);

// transfers: [{ d: "2023-06-11", ty: "Free", i: { id, name }, o: { id, name } }] (compact form of the API rows)
export function careerFromTransfers(baseCareer, transfers, isNational = () => false, maxParts = 14) {
  const base = parseBaseCareer(baseCareer);
  const evs = (transfers || [])
    .filter((t) => t && t.d && ((t.i && t.i.name) || (t.o && t.o.name)))
    .map((t) => ({ y: +String(t.d).slice(0, 4), d: String(t.d).slice(0, 10), ty: String(t.ty || ''), i: t.i && t.i.name ? t.i.name : null, o: t.o && t.o.name ? t.o.name : null }))
    .filter((t) => Number.isInteger(t.y) && t.y > 1950)
    .sort((a, b) => a.d.localeCompare(b.d));
  if (!evs.length) return cleanCareerString(baseCareer) || null;

  const spells = [];                 // { name, start, end, loan }
  const open = new Map();            // team key -> its open spell
  // a second move into a club he is already at (loan made permanent, a duplicated row) continues that spell: opening
  // another one would leave the first without an end year ("Manchester United (2025–null)")
  const opened = (name, start, loan) => {
    const cur = open.get(keyOf(name));
    if (cur) { if (!loan) cur.loan = false; if (cur.start == null) cur.start = start; return cur; }
    const s = { name, start, end: null, loan }; spells.push(s); open.set(keyOf(name), s); return s;
  };
  const closed = (name, y) => { const s = open.get(keyOf(name)); if (s) { s.end = y; open.delete(keyOf(name)); } return s; };

  for (const e of evs) {
    const back = /back|return/i.test(e.ty);
    const loan = !back && /loan/i.test(e.ty);
    if (back) {
      if (e.o) closed(e.o, e.y);
      if (e.i && !open.has(keyOf(e.i))) opened(e.i, null, false);   // the parent club, start unknown here
      continue;
    }
    if (e.o && !loan) {
      if (!open.has(keyOf(e.o))) opened(e.o, null, false);
      for (const [k, s] of [...open]) if (k === keyOf(e.o) || s.loan) { s.end = e.y; open.delete(k); }   // permanent move: leaves the old club, and any loan
    } else if (e.o && loan && !open.has(keyOf(e.o))) {
      opened(e.o, null, false);                                      // parent club of a loan, still the owner
    }
    if (e.i) opened(e.i, e.y, loan);
  }
  for (const s of open.values()) s.end = 'prezent';

  // base clubs: fill unknown starts, keep the ones the transfer record never mentions
  for (const s of spells) {
    const b = base.find((x) => keyOf(x.name) === keyOf(s.name));
    if (b && s.start == null) s.start = b.min;
  }
  for (const b of base) {
    if (isNational(b.name) || isNationalName(b.name)) continue;
    if (!spells.some((s) => keyOf(s.name) === keyOf(b.name))) spells.push({ name: b.name, start: b.min, end: b.max, loan: false });
  }

  const clean = spells.filter((s) => s.name && !isNational(s.name) && !isNationalName(s.name));
  const sortYear = (s) => (s.start != null ? s.start : (typeof s.end === 'number' ? s.end - 0.5 : 0));
  clean.sort((a, b) => sortYear(a) - sortYear(b) || (a.loan ? 1 : 0) - (b.loan ? 1 : 0));

  const parts = clean.map((s) => {
    const loan = s.loan ? ', împrumut' : '';
    if (s.start == null) return s.end === 'prezent' ? `${s.name} (prezent${loan})` : `${s.name} (până în ${s.end}${loan})`;
    if (s.end === 'prezent') return `${s.name} (${s.start}–prezent${loan})`;
    return s.start === s.end ? `${s.name} (${s.start}${loan})` : `${s.name} (${s.start}–${s.end}${loan})`;
  });
  return cleanCareerString(parts.length ? parts.slice(-maxParts).join(' · ') : baseCareer) || null;
}
