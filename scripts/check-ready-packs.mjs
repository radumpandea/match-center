// A fixture marked `ready` in fixtures.json must have an edited pack. An editorial run can lose its text and still set
// the flag (17 Dec 2026: a rebase conflict resolved the wrong way kept the prefetch's version of two packs), and the
// daily picker then never looks at those matches again. This puts such fixtures back in the queue.
//
//   node scripts/check-ready-packs.mjs      exit 1 when it had to reset something (so the build shows as failed)

import { readFileSync, writeFileSync } from 'node:fs';

const FILE = 'docs/data/fixtures.json';
const raw = readFileSync(FILE, 'utf8');
const fixtures = JSON.parse(raw);
const read = (slug) => { try { return JSON.parse(readFileSync(`docs/data/matches/${slug}.json`, 'utf8')); } catch { return null; } };

const reset = [];
for (const f of fixtures) {
  if (!f.ready) continue;
  const pack = read(f.slug);
  if (pack && !pack.partial) continue;
  f.ready = false;
  delete f.researchDepth;
  reset.push(f.slug);
}

if (reset.length) {
  writeFileSync(FILE, JSON.stringify(fixtures, null, 2) + (raw.endsWith('\n') ? '\n' : ''));
  console.error(`::error::marked ready without an edited pack, back in the queue: ${reset.join(', ')}`);
  process.exit(1);
}
console.log('every ready fixture has an edited pack');
