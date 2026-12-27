// Deterministic, no AI, no API-Football calls: the coach's career on every current pack, from the infobox of the
// Wikipedia article his fun facts were researched from (docs/data/coaches/<apiId>.json, "sources"). The spells are
// cached there as "wikiCareer"; a page is read again after 14 days, or the next day while it does not show him at the
// pack's team. ALL=1 also goes through past matches. Requires Node 18+.

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { wikitext, sleep } from './lib/wiki-people.mjs';
import { parseManagerCareer, careerForPack } from './lib/coach-career.mjs';

const MATCHES_DIR = 'docs/data/matches';
const COACHES_DIR = 'docs/data/coaches';
const DAY = 86400000;
const today = new Date().toISOString().slice(0, 10);

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const write = (p, j) => writeFileSync(p, JSON.stringify(j, null, 2) + '\n', 'utf8');

const coaches = new Map(); // apiId -> { path, doc }
function coachFile(id) {
  if (!coaches.has(id)) {
    const path = `${COACHES_DIR}/${id}.json`;
    let doc = null;
    if (existsSync(path)) { try { doc = read(path); } catch { /* the facts job deletes a broken file */ } }
    coaches.set(id, doc ? { path, doc } : null);
  }
  return coaches.get(id);
}

async function spells(file, teamName) {
  const { path, doc } = file;
  const url = (doc.sources || []).map((s) => s.url || '').find((u) => u.startsWith('https://en.wikipedia.org/wiki/'));
  if (!url) return null;
  const age = doc.careerCheckedAt ? (Date.parse(today) - Date.parse(doc.careerCheckedAt)) / DAY : Infinity;
  const fits = doc.wikiCareer && careerForPack(doc.wikiCareer, teamName) !== null;
  if (age >= 14 || (!fits && age >= 1)) {
    const text = await wikitext(decodeURIComponent(url.split('/wiki/')[1].split('#')[0]).replace(/_/g, ' '));
    await sleep(150);
    if (text) {
      doc.wikiCareer = parseManagerCareer(text);
      doc.careerCheckedAt = today;
      write(path, doc);
    }
  }
  return doc.wikiCareer || null;
}

let changed = 0, set = 0;
const skipped = [];
for (const file of readdirSync(MATCHES_DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.i18n.json'))) {
  const path = `${MATCHES_DIR}/${file}`;
  let doc;
  try { doc = read(path); } catch { continue; }
  if (!process.env.ALL && !(Date.parse(doc.kickoff) >= Date.now() - 1.5 * DAY)) continue;
  let touched = false;
  for (const side of ['home', 'away']) {
    const team = doc.teams && doc.teams[side];
    const c = team && team.coach;
    if (!c || c.apiId == null) continue;
    const cf = coachFile(String(c.apiId));
    const entries = cf && await spells(cf, team.name);
    if (!entries) continue;
    const career = careerForPack(entries, team.name, c.career);
    if (!career) { skipped.push(`${c.name} (${team.name})`); continue; }
    if (JSON.stringify(career) !== JSON.stringify(c.career)) { c.career = career; touched = true; set++; }
  }
  if (touched) { write(path, doc); changed++; }
}
console.log(`Career set for ${set} coach entr${set === 1 ? 'y' : 'ies'} in ${changed} pack(s).`);
if (skipped.length) console.log(`Wikipedia does not show them at this team, left as it was: ${[...new Set(skipped)].join(', ')}`);
