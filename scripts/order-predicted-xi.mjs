// Deterministic, no API, no AI: puts every line of the predicted elevens on the correct side (see lib/line-sides.mjs).
//   node scripts/order-predicted-xi.mjs [--dry] [slug ...]      no slug: every pack with a match from yesterday on
// Only packs without an official eleven are touched (an official sheet already has the right order). Idempotent.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { orderBySide } from './lib/line-sides.mjs';

const DRY = process.argv.includes('--dry');
const slugs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const fixtures = JSON.parse(readFileSync('docs/data/fixtures.json', 'utf8'));
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const picked = slugs.length ? slugs : fixtures.filter((f) => f.date >= yesterday).map((f) => f.slug);

let teams = 0, packs = 0, lines = 0, shown = 0;
for (const slug of picked) {
  const file = `docs/data/matches/${slug}.json`;
  if (!existsSync(file)) continue;
  const text = readFileSync(file, 'utf8');
  const pack = JSON.parse(text);
  let changed = false;
  for (const side of ['home', 'away']) {
    const t = pack.teams && pack.teams[side];
    if (!t || (t.predictedXI || []).length !== 11 || (t.confirmedXI || []).length === 11) continue;
    teams++;
    const r = orderBySide(t.predictedXI, t.formation, t.form && t.form.recent);
    if (!r.changed.length) continue;
    t.predictedXI = r.xi;
    changed = true; lines += r.changed.length;
    if (shown++ < 12) console.log(`${slug} / ${t.name}: ${r.changed.join(' | ')}`);
  }
  if (!changed) continue;
  packs++;
  if (!DRY) writeFileSync(file, JSON.stringify(pack, null, 2) + (text.endsWith('\n') ? '\n' : ''));
}
console.log(`${DRY ? 'Would reorder' : 'Reordered'} ${lines} line(s) in ${packs} pack(s); ${teams} predicted elevens checked.`);
