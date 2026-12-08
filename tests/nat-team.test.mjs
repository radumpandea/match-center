// The national team a player represents comes before the citizenship (Magri: born in France, plays for Cameroon).
import assert from 'node:assert/strict';
import { applyNatAnswer } from '../scripts/lib/nat-team.mjs';

const run = (p, entry) => { const touched = applyNatAnswer(p, entry); return [touched, p.natTeam]; };

// an answer saved before the last change of the lookup (no natV) still counts
assert.deepEqual(run({ nat: 'FRA', natTeam: null }, { natTeam: 'CMR' }), [true, 'CMR']);
// same country as the citizenship: nothing to add
assert.deepEqual(run({ nat: 'FRA', natTeam: null }, { natTeam: 'FRA' }), [false, null]);
// no answer, or no national team found
assert.deepEqual(run({ nat: 'FRA', natTeam: null }, undefined), [false, null]);
assert.deepEqual(run({ nat: 'FRA', natTeam: null }, { natTeam: null }), [false, null]);
// an editor's value stays
assert.deepEqual(run({ nat: 'FRA', natTeam: 'MLI' }, { natTeam: 'CMR' }), [false, 'MLI']);
// a newer lookup disagrees with what was filled earlier
assert.deepEqual(run({ nat: 'FRA', natTeam: 'CIV' }, { natTeam: 'CMR', natWas: 'CIV' }), [true, 'CMR']);
assert.deepEqual(run({ nat: 'FRA', natTeam: 'CIV' }, { natTeam: 'FRA', natWas: 'CIV' }), [true, null]);

console.log('nat-team: all good');
