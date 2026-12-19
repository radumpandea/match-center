import assert from 'node:assert/strict';
import { ageOn } from '../scripts/lib/wiki-people.mjs';

// whole years on a given day, the day before and the day of the birthday
assert.equal(ageOn('1979-07-18', '2026-12-19'), 47);
assert.equal(ageOn('1979-07-18', '2026-07-17'), 46);
assert.equal(ageOn('1979-07-18', '2026-07-18'), 47);
assert.equal(ageOn('1990-12-19', '2026-12-19'), 36);
// a year without a day is not an age
assert.equal(ageOn('1990', '2026-12-19'), null);
assert.equal(ageOn(null, '2026-12-19'), null);
assert.equal(ageOn('2030-01-01', '2026-12-19'), null);

console.log('referee-profile: all good');
