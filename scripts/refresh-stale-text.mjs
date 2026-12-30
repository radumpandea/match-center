// Deterministic, no AI, no API calls: applies scripts/lib/text-freshness.mjs to the packs still to be played. Runs
// after the daily prefetch, the pre-match refresh, the confirmed line-ups and every premium build. Requires Node 18+.
//   node scripts/refresh-stale-text.mjs

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { refreshStaleText } from './lib/text-freshness.mjs';

const DIR = 'docs/data/matches';
const today = new Date().toISOString().slice(0, 10);
let n = 0;
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.i18n.json'))) {
  const path = `${DIR}/${file}`;
  let raw, doc;
  try { raw = readFileSync(path, 'utf8'); doc = JSON.parse(raw); } catch { continue; }
  // only researched packs carry written text; a partial pack is rewritten from data every day anyway
  if (doc.partial || !(Date.parse(doc.kickoff) >= Date.now() - 2 * 3600000)) continue;
  const before = JSON.stringify([doc.storyOfTheMatch, doc.teams && doc.teams.home.stories, doc.teams && doc.teams.away.stories]);
  if (!refreshStaleText(doc, today)) continue;
  writeFileSync(path, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  if (before !== JSON.stringify([doc.storyOfTheMatch, doc.teams.home.stories, doc.teams.away.stories])) { console.log(`- ${file}: text cleaned`); n++; }
}
console.log(`Stale text replaced in ${n} pack(s).`);
