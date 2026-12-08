// Deletes match packs (docs/data/matches/<slug>.json + .i18n.json) whose match was more than KEEP_DAYS days ago,
// by calendar day in Europe/Bucharest, whatever the match status. Per the user (2026-12-08): matches older than a
// week are removed. Nothing else needs them: player, coach, referee, club and venue facts live in their own files
// under docs/data/, and git history keeps every deleted pack.
//
// A pack without a readable date is kept and reported. previews.json loses the slugs that no longer have a pack.
// Runs daily from .github/workflows/refresh-fixtures.yml. No API calls. DRY_RUN=1 only reports.
// Requires Node 18+.

import { readFileSync, writeFileSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const KEEP_DAYS = 7;

export function bucharestDay(when = new Date()) {
  return when.toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });
}

// The oldest match day that is still kept.
export function cutoffDay(today = bucharestDay()) {
  return new Date(Date.parse(`${today}T12:00:00Z`) - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
}

export function matchDay(doc) {
  const raw = String((doc && (doc.kickoff || doc.date)) || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : bucharestDay(new Date(t));
}

export function cleanupOldMatches(root, { today = bucharestDay(), dryRun = false } = {}) {
  const matches = `${root}docs/data/matches`;
  const fixturesFile = `${root}docs/data/fixtures.json`;
  const previewsFile = `${root}docs/data/previews.json`;
  const cutoff = cutoffDay(today);
  const read = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
  // a fixtures.json date wins over the pack's own: it follows a postponement
  const listed = new Map((read(fixturesFile) || []).map((f) => [f.slug, f.date]));

  const files = existsSync(matches) ? readdirSync(matches).filter((f) => f.endsWith('.json')) : [];
  const kept = new Set(), removed = [], undated = [];
  for (const file of files.filter((f) => !f.endsWith('.i18n.json'))) {
    const slug = file.slice(0, -'.json'.length);
    const day = listed.get(slug) || matchDay(read(`${matches}/${file}`));
    if (!day) undated.push(slug);
    if (day && day < cutoff) removed.push(file);
    else kept.add(slug);
  }
  // a translation goes with its pack, or goes alone if the pack is already gone
  for (const file of files.filter((f) => f.endsWith('.i18n.json'))) {
    if (!kept.has(file.slice(0, -'.i18n.json'.length))) removed.push(file);
  }
  if (!dryRun) for (const file of removed) unlinkSync(`${matches}/${file}`);

  const previews = read(previewsFile);
  if (Array.isArray(previews)) {
    const still = previews.filter((slug) => kept.has(slug));
    if (still.length !== previews.length && !dryRun) writeFileSync(previewsFile, JSON.stringify(still, null, 2) + '\n');
  }
  return { cutoff, removed, kept: kept.size, undated };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dryRun = process.env.DRY_RUN === '1';
  const r = cleanupOldMatches(fileURLToPath(new URL('..', import.meta.url)), { dryRun });
  console.log(`Matches before ${r.cutoff}: ${dryRun ? 'would remove' : 'removed'} ${r.removed.length} file(s); ${r.kept} pack(s) stay.`);
  if (r.undated.length) console.log(`Kept, no readable date: ${r.undated.join(', ')}`);
}
