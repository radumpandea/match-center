// Romanians abroad on the home page: who counts, what is said about them.
import assert from 'node:assert/strict';
import { buildRomanians, isRomanian, statusOf, pickFacts, seasonLines } from '../scripts/build-romanians.mjs';

assert.equal(isRomanian({ nat: 'ROU', natTeam: null }), true);
assert.equal(isRomanian({ nat: 'FRA', natTeam: 'ROU' }), true);
assert.equal(isRomanian({ nat: 'ROU', natTeam: 'HUN' }), false);

const p = { apiId: 1, status: 'available' };
assert.equal(statusOf({ confirmedXI: [{ apiId: 1 }] }, p), 'xi');
assert.equal(statusOf({ confirmedXI: [{ apiId: 2 }], substitutes: [{ apiId: 1 }] }, p), 'bench');
assert.equal(statusOf({ confirmedXI: [{ apiId: 2 }], substitutes: [{ apiId: 3 }] }, p), 'notInSquad');
assert.equal(statusOf({ confirmedXI: [{ apiId: 2 }] }, p), 'notStarting');
assert.equal(statusOf({ predictedXI: [{ apiId: 1 }] }, p), 'expected');
assert.equal(statusOf({ predictedXI: [{ apiId: 1 }] }, { apiId: 1, status: 'out' }), 'out');
assert.equal(statusOf({}, p), 'squad');

// unchecked facts (no rev) are never shown
assert.deepEqual(pickFacts({ funfacts: ['a'] }, 'X'), []);
assert.deepEqual(pickFacts({ rev: 2, funfacts: ['primul', 'la Al-X din 2024', 'debut la naționala României'] }, 'Al-X'),
  ['la Al-X din 2024', 'debut la naționala României']);

// only this club's rows; the pack's numbers only for a league match
const record = { seasons: { 2026: [{ teamId: 5, league: 'Liga A', apps: 3, goals: 1, minutes: 200 }, { teamId: 9, league: 'Alta', apps: 8 }] }, fetched: { 2026: '2026-12-07T10:00:00Z' } };
assert.deepEqual(seasonLines(record, 5, { date: '2026-12-08' }, {}).rows.map((r) => r.competition), ['Liga A']);
assert.equal(seasonLines(null, 5, { date: '2026-12-08', leagueId: 999, comp: 'Cupa' }, { stats: { apps: 2 } }).rows.length, 0);
assert.equal(seasonLines(null, 5, { date: '2026-12-08', leagueId: 140, comp: 'LaLiga' }, { stats: { apps: 2 } }).rows.length, 1);

// a Romanian club is not "abroad", a past match is left out
const squad = (nat) => [{ apiId: 7, name: 'Un Român', nat: 'ROU', birthDate: '1998-12-09' }, ...[1, 2, 3].map((i) => ({ apiId: 100 + i, nat }))];
const fixtures = [
  { slug: 'a', date: '2026-12-08', comp: 'Europa', country: 'EU', homeId: 1, awayId: 2, home: 'Străini', away: 'Români FC' },
  { slug: 'old', date: '2026-12-01', comp: 'Europa', country: 'EU', homeId: 1, awayId: 3, home: 'Străini', away: 'Alții' },
  { slug: 'ro', date: '2026-12-12', comp: 'Superliga', country: 'RO', homeId: 2, awayId: 4, home: 'Români FC', away: 'Alt FC' },
];
const packs = {
  a: { teams: { home: { squad: squad('ESP') }, away: { squad: squad('ESP') } } },
  old: { teams: { home: { squad: squad('ESP') }, away: { squad: [] } } },
};
const out = buildRomanians({ fixtures, today: '2026-12-08', readPack: (s) => packs[s], readSeasons: () => null, readFacts: () => null });
assert.deepEqual(out.map((x) => [x.slug, x.team, x.age]), [['a', 'Străini', 27]]);

console.log('PASS romanians');
