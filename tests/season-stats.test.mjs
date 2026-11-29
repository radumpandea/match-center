// Run: node tests/season-stats.test.mjs
import assert from 'node:assert/strict';
import { statRowFor, takeStats } from '../scripts/lib/season-stats.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }
const row = (team, league, minutes) => ({ team: { id: team }, league: { id: league }, games: { minutes } });
const union = row(182, 78, 90), hullCup = row(64, 48, 45), hullPL = row(64, 39, 30);

t('another club\'s numbers are never taken for this one', () => {
  assert.equal(statRowFor([union], 39, 64), null);
  assert.equal(statRowFor([row(40, 39, 900)], 39, 64), null);    // same league, previous club
});
t('a league match counts that league only', () => {
  assert.equal(statRowFor([union, hullCup, hullPL], 39, 64), hullPL);
  assert.equal(statRowFor([union, hullCup], 39, 64), null);
});
t('a cup or national-team match may stand in the club\'s busiest competition', () => {
  assert.equal(statRowFor([union, hullCup, hullPL], 2, 64), hullCup);
});
t('an old value goes when the club has none, but not after a failed fetch', () => {
  const p = { stats: { apps: 1 } };
  assert.equal(takeStats(p, { stats: null }, false), false);
  assert.equal(takeStats(p, { stats: null }, true), true);
  assert.equal(p.stats, null);
  assert.equal(takeStats(p, { stats: { apps: 2 } }, true), true);
  assert.equal(takeStats(p, { stats: { apps: 2 } }, true), false);
});

console.log(n + ' tests passed');
