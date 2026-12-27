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

import { sameCompetition, resultSinceFetch, kickedOff } from '../scripts/lib/season-stats.mjs';
assert.equal(sameCompetition(hullPL, 39), true);
assert.equal(sameCompetition(hullCup, 39), false);      // the busiest competition standing in for a cup
assert.equal(sameCompetition(null, 39), false);
assert.equal(sameCompetition(hullPL, null), false);
console.log('ok  numbers say whether they are from the match\'s own competition');
assert.equal(resultSinceFetch('2026-12-20', '2026-12-23'), true);
assert.equal(resultSinceFetch('2026-12-23', '2026-12-23'), true);   // fetched the day it was played: maybe without it
assert.equal(resultSinceFetch('2026-12-24', '2026-12-23'), false);
assert.equal(resultSinceFetch('2026-12-24', undefined), false);
console.log('ok  numbers fetched before the last result are fetched again');
assert.equal(kickedOff('2026-12-27T18:00+02:00', Date.parse('2026-12-27T15:59Z')), false);
assert.equal(kickedOff('2026-12-27T18:00+02:00', Date.parse('2026-12-27T16:01Z')), true);
assert.equal(kickedOff('n/d', Date.now()), false);
console.log('ok  season numbers stop changing at kickoff');

import { lastPlayedDate } from '../scripts/lib/season-stats.mjs';
// the guide is refreshed after the numbers: a match still listed as "next" but already past counts as played
assert.equal(lastPlayedDate({ recent: [{ date: '2026-12-20' }], next: [{ date: '2026-12-23' }, { date: '2026-12-27' }] }, '2026-12-25'), '2026-12-23');
assert.equal(lastPlayedDate({ recent: [{ date: '2026-12-20' }], next: [{ date: '2026-12-27' }] }, '2026-12-25'), '2026-12-20');
assert.equal(lastPlayedDate(undefined, '2026-12-25'), undefined);
console.log('ok  the last result is found without asking the API again');
