// The API cache (docs/data/teams/_afcache.json) is committed to the repo, and GitHub refuses a file over
// 100 MB. It reached 69 MB on 11 Dec 2026 (17 MB on 7 Oct, +20-25 MB a month), more than half of it
// indentation, the rest entries nobody asks for any more. Two permanent measures, both applied every time
// prefetch-preview.mjs saves it:
//
//   serializeCache()  one entry per line, no indentation inside an entry (69 MB -> about 33 MB). One line per
//                     entry keeps git diffs and merges per entry instead of one giant line.
//   pruneCache()      drops entries that are not used any more, so the size stops growing with the calendar.
//                     Whatever is still needed is simply fetched again (one or two API calls per entry).
//
//   fixtureDetails    cached forever until now; each entry carries usedAt (refreshed whenever a form guide or
//                     a head-to-head reads it), dropped after 90 days unused.
//   h2h               refetched every 14 days while a pair is requested (H2H_TTL), so one older than 60 days
//                     is not requested any more.
//   careers           refetched every 30 days while the player is in a squad (CAREER_TTL); dropped after 120.

export const USE_STAMP_DAYS = 7;          // usedAt is only rewritten when it is this old: no daily churn on every entry
const FIXTURE_UNUSED_DAYS = 90;
const H2H_MAX_AGE_DAYS = 60;
const CAREER_MAX_AGE_DAYS = 120;

const dayNumber = (iso) => Math.floor(Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') / 86400000);
const ageDays = (iso, today) => {
  const a = dayNumber(iso), b = dayNumber(today);
  return Number.isNaN(a) || Number.isNaN(b) ? null : b - a;
};

// Marks a cached fixture as used today (only when the stamp is missing or a week old).
export function touchUsed(entry, today) {
  if (!entry || typeof entry !== 'object') return;
  const age = entry.usedAt ? ageDays(entry.usedAt, today) : null;
  if (age == null || age >= USE_STAMP_DAYS) entry.usedAt = today;
}

// Removes what is not used any more; returns how many entries went from each section.
export function pruneCache(cache, today) {
  const out = { fixtureDetails: 0, h2h: 0, careers: 0 };
  const sweep = (name, expired) => {
    const sec = cache && cache[name];
    if (!sec || typeof sec !== 'object') return;
    for (const k of Object.keys(sec)) if (expired(sec[k])) { delete sec[k]; out[name]++; }
  };
  sweep('fixtureDetails', (e) => {
    if (!e || typeof e !== 'object') return false;
    if (!e.usedAt) { e.usedAt = today; return false; }   // written before the stamp existed: a fresh 90 days
    const age = ageDays(e.usedAt, today);
    return age != null && age > FIXTURE_UNUSED_DAYS;
  });
  sweep('h2h', (e) => {
    const age = e && e.fetchedAt ? ageDays(e.fetchedAt, today) : null;
    return age != null && age > H2H_MAX_AGE_DAYS;
  });
  sweep('careers', (e) => {
    if (!e || !e.fetchedAt) return false;
    const a = ageDays(e.fetchedAt, today);
    const b = e.tfAt ? ageDays(e.tfAt, today) : null;
    const age = a == null ? null : (b == null ? a : Math.min(a, b));
    return age != null && age > CAREER_MAX_AGE_DAYS;
  });
  return out;
}

export function serializeCache(cache) {
  const sections = Object.keys(cache).filter((k) => cache[k] !== undefined).map((sec) => {
    const v = cache[sec];
    if (!v || typeof v !== 'object' || Array.isArray(v)) return ` ${JSON.stringify(sec)}: ${JSON.stringify(v)}`;
    const rows = Object.keys(v).filter((k) => v[k] !== undefined).map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(v[k])}`);
    return ` ${JSON.stringify(sec)}: {${rows.length ? '\n' + rows.join(',\n') + '\n ' : ''}}`;
  });
  return '{\n' + sections.join(',\n') + '\n}\n';
}
