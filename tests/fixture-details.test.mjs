// Past matches: only finished ones are stored, a missed penalty is not a goal, and a result saved mid-match is rewritten.
import assert from 'node:assert/strict';
import { isFinished, parseEvent, parseDetails, refreshEntry } from '../scripts/lib/fixture-details.mjs';

const fx = (short) => ({
  fixture: { date: '2026-12-06T17:00:00+00:00', status: { short }, referee: 'S. Barrott' },
  teams: { home: { id: 36, name: 'Fulham' }, away: { id: 45, name: 'Everton' } },
  goals: { home: 2, away: 2 },
});
assert.equal(isFinished(fx('FT')), true);
assert.equal(isFinished(fx('1H')), false);

const ev = (type, detail, minute, team, player, assist) => ({ type, detail, time: { elapsed: minute }, team: { id: team }, player: { name: player }, assist: { name: assist } });
assert.equal(parseEvent(ev('Goal', 'Missed Penalty', 50, 36, 'X')).type, 'missedpen');
assert.equal(parseEvent(ev('Goal', 'Own Goal', 50, 36, 'X')).type, 'owngoal');
assert.equal(parseEvent(ev('Goal', 'Penalty', 50, 36, 'X')).type, 'goal');
assert.equal(parseEvent(ev('Var', 'Goal cancelled', 50, 36, 'X')), null);
// a shoot-out kick is not a goal of the match
assert.equal(parseEvent({ ...ev('Goal', 'Penalty', 120, 36, 'X'), comments: 'Penalty Shootout' }), null);

const rec = parseDetails(
  [{ team: { id: 36 }, formation: '4-2-3-1', startXI: [{ player: { name: 'B. Leno', number: 1, pos: 'G' } }] }],
  [ev('Goal', 'Normal Goal', 19, 45, 'T. Barry'), ev('subst', 'Substitution 1', 88, 36, 'H. Larsson', 'J. King')],
);

// taken at 30': wrong score, events cut
const stale = () => ({ date: '2026-12-06', opp: 'Everton', homeAway: 'H', score: '1-1', result: 'D', events: [] });
const e = stale();
assert.equal(refreshEntry(e, fx('FT'), rec, false), true);
assert.equal(e.score, '2-2');
assert.deepEqual(e.events.map((x) => [x.minute, x.side, x.type]), [[19, 'opp', 'goal'], [88, 'us', 'sub']]);
assert.deepEqual(e.lineups, { us: [{ name: 'B. Leno', number: 1, pos: 'G' }], opp: [] });
assert.equal(refreshEntry(e, fx('FT'), rec, false), false);   // nothing left to change

const away = { date: '2026-12-06', opp: 'Fulham', homeAway: 'A', score: '0-0' };
assert.equal(refreshEntry(away, fx('FT'), rec, false), true);
assert.equal(away.events[0].side, 'us');

const h2h = { date: '2026-12-06', score: 'Fulham 1-1 Everton', events: [] };
assert.equal(refreshEntry(h2h, fx('FT'), rec, true), true);
assert.equal(h2h.score, 'Fulham 2-2 Everton');
assert.equal(h2h.events[0].side, 'away');

// another match, or one still being played: untouched
assert.equal(refreshEntry({ ...stale(), date: '2026-11-01' }, fx('FT'), rec, false), false);
assert.equal(refreshEntry(stale(), fx('2H'), rec, false), false);

// the API grid ("row:column") is kept for the tactics page; a player without one carries no grid key at all
const g = parseDetails([{ team: { id: 7 }, formation: '4-3-3', startXI: [
  { player: { name: 'A. Keeper', number: 1, pos: 'G', grid: '1:1' } },
  { player: { name: 'B. Back', number: 2, pos: 'D', grid: '2:4' } },
  { player: { name: 'C. Sub', number: 9, pos: 'F' } },
] }], []);
assert.deepEqual(g.startXIByTeam[7], [
  { name: 'A. Keeper', number: 1, pos: 'G', grid: '1:1' },
  { name: 'B. Back', number: 2, pos: 'D', grid: '2:4' },
  { name: 'C. Sub', number: 9, pos: 'F' },
]);

console.log('fixture-details: all good');

import { lastMatchesQuery, nextMatchesQuery } from '../scripts/lib/fixture-details.mjs';
// no season: API-Football files the Saudi Super Cup of December 2026 under season 2027, and the filter hid it
assert.deepEqual(lastMatchesQuery(2939), { team: 2939, last: 6 });
assert.deepEqual(nextMatchesQuery(2939), { team: 2939, next: 3 });
console.log('fixture-details: a team\'s matches are asked for across seasons');
