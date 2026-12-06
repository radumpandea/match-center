// One-off / repeatable: gives every pack's squad the exact age from the birth date held in the
// stored player facts, for players API-Football has no birth date for. Run: node scripts/backfill-ages.mjs
import fs from 'node:fs';
import { applyAges } from './lib/enrich-pack.mjs';

const ROOT = new URL('../', import.meta.url);
const dir = new URL('docs/data/matches/', ROOT);
const cache = new Map();
const facts = (id) => {
  if (!cache.has(id)) {
    try { cache.set(id, JSON.parse(fs.readFileSync(new URL(`docs/data/players/${id}.json`, ROOT), 'utf8')).funfacts || []); }
    catch { cache.set(id, []); }
  }
  return cache.get(id);
};
let files = 0;
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.json') || f.endsWith('.i18n.json')) continue;
  const raw = fs.readFileSync(new URL(f, dir), 'utf8');
  const doc = JSON.parse(raw);
  if (!applyAges(doc, facts)) continue;
  fs.writeFileSync(new URL(f, dir), JSON.stringify(doc, null, 2) + (raw.endsWith('\n') ? '\n' : ''));
  files++;
}
console.log(files + ' packs updated');
