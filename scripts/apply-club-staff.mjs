// Deterministic, no AI, no API calls: validates docs/data/staff/<teamId>.json and copies each club's bench staff
// (assistant coaches, goalkeeper coach, set-piece coach...) into every match pack that includes the club
// (teams.<side>.assistants).
//
// The club is identified by its API-Football team id, read from the pack's team logo URL. A staff file replaces what
// the pack has when they differ. A file that is not valid JSON is deleted so the club is researched again.
// The staff changes with the head coach, so a file older than STALE_DAYS is still copied but reported.
// Matches older than a day are left alone (see FROM).
// Run by .github/workflows/build-player-facts.yml after the club research step. Requires Node 18+.

import { readFileSync, writeFileSync, readdirSync, existsSync, unlinkSync } from 'node:fs';
import { teamIdFromLogo } from './lib/enrich-pack.mjs';

const STAFF_DIR = 'docs/data/staff';
const MATCHES_DIR = 'docs/data/matches';
const STALE_DAYS = 120;
// the staff changes over the season, so a match that is already history keeps the staff it was built with:
// only matches that have not kicked off yet, or kicked off within the last day, get the current list
const FROM = Date.now() - 24 * 3600 * 1000;

const staff = new Map();
let bad = 0, stale = 0;
if (existsSync(STAFF_DIR)) {
  for (const file of readdirSync(STAFF_DIR).filter((f) => f.endsWith('.json'))) {
    let j;
    try { j = JSON.parse(readFileSync(`${STAFF_DIR}/${file}`, 'utf8')); } catch {
      console.error(`${file}: not valid JSON, deleted so the club is researched again`); unlinkSync(`${STAFF_DIR}/${file}`); bad++; continue;
    }
    const id = Number(file.replace(/\.json$/, ''));
    if (j.teamId !== id) { console.error(`${file}: teamId ${j.teamId} does not match the file name, skipped`); bad++; continue; }
    const list = Array.isArray(j.assistants) ? j.assistants : [];
    if (list.length > 12 || list.some((a) => !a || typeof a.name !== 'string' || !a.name.trim() || a.name.length > 80 || (a.role != null && (typeof a.role !== 'string' || a.role.length > 80)))) {
      console.error(`${file}: assistants must be at most 12 entries with a name (<= 80 characters) and an optional role, skipped`); bad++; continue;
    }
    if (j.checkedAt && (Date.now() - Date.parse(j.checkedAt)) / 86400000 > STALE_DAYS) { stale++; console.error(`${file}: checked ${j.checkedAt}, older than ${STALE_DAYS} days - verify the staff again`); }
    if (list.length) staff.set(id, list.map((a) => ({ name: a.name.trim(), role: a.role || null, country: a.country || null, source: a.source || null })));
  }
}
console.log(`${staff.size} club(s) with bench staff${bad ? `, ${bad} invalid file(s)` : ''}${stale ? `, ${stale} stale` : ''}.`);

let changed = 0, filled = 0;
for (const file of readdirSync(MATCHES_DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.i18n.json'))) {
  const path = `${MATCHES_DIR}/${file}`;
  let doc;
  try { doc = JSON.parse(readFileSync(path, 'utf8')); } catch { continue; }
  if (!(Date.parse(doc.kickoff) >= FROM)) continue;
  let touched = false;
  for (const side of ['home', 'away']) {
    const t = doc.teams && doc.teams[side];
    const id = t && teamIdFromLogo(t.logo);
    if (!id || !staff.has(id)) continue;
    if (JSON.stringify(t.assistants) === JSON.stringify(staff.get(id))) continue;
    t.assistants = staff.get(id).map((a) => ({ ...a }));
    touched = true; filled++;
  }
  if (touched) { writeFileSync(path, JSON.stringify(doc, null, 2) + '\n', 'utf8'); changed++; }
}
console.log(`Set assistants on ${filled} team entr${filled === 1 ? 'y' : 'ies'} in ${changed} pack(s).`);
