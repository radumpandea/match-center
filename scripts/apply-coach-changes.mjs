// Deterministic, no AI, no API calls: puts the new head coach (docs/data/coach-changes.json) on current packs that
// still carry the man who left. Runs after the daily prefetch and in the facts job. Requires Node 18+.

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { applyCoachChanges } from './lib/coach-changes.mjs';

const MATCHES_DIR = 'docs/data/matches';
const { changes } = JSON.parse(readFileSync('docs/data/coach-changes.json', 'utf8'));
const factsFor = (id) => {
  const p = `docs/data/coaches/${id}.json`;
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')).funfacts : [];
};

let changed = 0;
for (const file of readdirSync(MATCHES_DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.i18n.json'))) {
  const path = `${MATCHES_DIR}/${file}`;
  let doc;
  try { doc = JSON.parse(readFileSync(path, 'utf8')); } catch { continue; }
  if (!(Date.parse(doc.kickoff) >= Date.now() - 36 * 3600000)) continue;
  if (applyCoachChanges(doc, changes, factsFor)) { writeFileSync(path, JSON.stringify(doc, null, 2) + '\n', 'utf8'); console.log(`- ${file}`); changed++; }
}
console.log(`Head coach updated in ${changed} pack(s).`);
