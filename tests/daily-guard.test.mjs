// Run: node tests/daily-guard.test.mjs
import assert from 'node:assert/strict';
import { shouldSkip } from '../scripts/daily-guard.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const now = Date.parse('2026-12-29T11:40:00Z');
const run = (over) => ({ id: 1, conclusion: 'success', created_at: '2026-12-29T05:30:04Z', display_title: 'Prefetch Preview Data', ...over });
const ask = (runs, over = {}) => shouldSkip(runs, { event: 'schedule', selfId: 99, now, ...over });

t('the late backup does nothing when today has already been done', () => {
  assert.equal(ask([run()]), true);
});
t('it runs when nothing succeeded today', () => {
  assert.equal(ask([]), false);
  assert.equal(ask([run({ created_at: '2026-12-28T05:30:04Z' })]), false);
  assert.equal(ask([run({ conclusion: 'failure' })]), false);
  assert.equal(ask([run({ conclusion: null })]), false);
});
t('its own run and a one-off partial pass do not count', () => {
  assert.equal(ask([run({ id: 99 })]), false);
  assert.equal(ask([run({ display_title: 'Prefetch Preview Data (partial)' })]), false);
});
t('a run started by hand or by Supabase is never skipped', () => {
  assert.equal(ask([run()], { event: 'workflow_dispatch' }), false);
});

console.log(n + ' tests passed');
