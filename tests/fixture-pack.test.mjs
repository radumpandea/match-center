// A postponed match comes back into the programme: its pack must still count, with the new date.
import assert from 'node:assert/strict';
import { flagsFromPack, syncKickoff } from '../scripts/lib/fixture-pack.mjs';

const now = '2026-12-09T21:00:00+02:00';
const old = '2026-10-10T15:00:00+03:00';
const entry = () => ({ ready: false, kickoff: now });

assert.deepEqual(flagsFromPack(entry(), { kickoff: old, researchDepth: 'standard' }), { ready: true, kickoff: now });
assert.deepEqual(flagsFromPack(entry(), { kickoff: old, researchDepth: 'deep' }), { ready: true, kickoff: now });
assert.deepEqual(flagsFromPack(entry(), { kickoff: now, researchDepth: 'deep' }), { ready: true, kickoff: now, researchDepth: 'deep' });
assert.deepEqual(flagsFromPack(entry(), { partial: true, kickoff: now }), { ready: false, kickoff: now });
assert.deepEqual(flagsFromPack(entry(), null), { ready: false, kickoff: now });

const doc = { kickoff: old, venue: { name: 'Vallecas', weather: { tempC: 20 } } };
assert.equal(syncKickoff(doc, { kickoff: now }), true);
assert.deepEqual(doc, { kickoff: now, venue: { name: 'Vallecas' } });
// the same moment written differently, or no time in the programme: nothing changes
assert.equal(syncKickoff(doc, { kickoff: '2026-12-09T19:00:00Z' }), false);
assert.equal(syncKickoff(doc, { kickoff: 'n/d' }), false);

console.log('fixture-pack: all good');
