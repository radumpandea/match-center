// The daily jobs are started on time by Supabase (supabase/daily-cron.sql); GitHub's own schedule, which runs hours
// late, stays as a backup. This says whether that backup has anything left to do: running the whole pass twice would
// spend the API-Football daily allowance twice.
//
//   node scripts/daily-guard.mjs runs.json   (GitHub's "list workflow runs" answer; env GITHUB_EVENT_NAME,
//   GITHUB_RUN_ID) -> prints skip=true|false for $GITHUB_OUTPUT

import { readFileSync } from 'node:fs';

export function shouldSkip(runs, { event, selfId, now }) {
  if (event !== 'schedule') return false;
  const today = new Date(now).toISOString().slice(0, 10);
  return (runs || []).some((r) => r.id !== selfId && r.conclusion === 'success'
    && String(r.created_at).slice(0, 10) === today && !/\(partial\)/.test(r.display_title || ''));
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/daily-guard.mjs')) {
  let runs = [];
  try { runs = JSON.parse(readFileSync(process.argv[2], 'utf8')).workflow_runs; } catch { /* unreadable: run the job */ }
  console.log('skip=' + shouldSkip(runs, { event: process.env.GITHUB_EVENT_NAME, selfId: Number(process.env.GITHUB_RUN_ID), now: Date.now() }));
}
