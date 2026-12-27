// Run: node tests/espn-lineups.test.mjs
import assert from 'node:assert/strict';
import { matchSquadPlayer, lineupForSquad } from '../supabase/functions/_shared/espn-lineups.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const squad = Array.from({ length: 10 }, (_, i) => ({ apiId: 100 + i, number: i + 1, name: 'Player Number' + 'abcdefghij'[i] }));
const sami = { apiId: 44692, number: 14, name: 'Sami Al Naji' };
const starter = (number, name, pos = 'M') => ({ number, name, pos });
const xi = (last) => [...squad.slice(0, 11 - last.length).map((p) => starter(p.number, p.name)), ...last];

t('a surname spelled differently is found by shirt number and first name', () => {
  assert.equal(matchSquadPlayer([sami], starter(14, 'Sami Al-Najei')), sami);
});
t('the same number with a different first name is nobody', () => {
  assert.equal(matchSquadPlayer([sami], starter(14, 'Khalid Al-Harbi')), null);
  assert.equal(matchSquadPlayer([sami], starter(15, 'Sami Al-Harbi')), null);
});

t('a few starters unknown to the squad do not lose the whole line-up', () => {
  const side = { startXI: xi([starter(14, 'Sami Al-Najei'), starter(36, 'Raghid Al-Najjar', 'GK')]), substitutes: [] };
  const got = lineupForSquad([...squad, sami], side);
  assert.equal(got.xi.length, 11);
  assert.deepEqual(got.xi[9], { apiId: 44692, number: 14, name: 'Sami Al Naji', pos: 'M' });
  assert.deepEqual(got.xi[10], { number: 36, name: 'Raghid Al-Najjar', pos: 'GK' });
  // so that his goals count on the page
  assert.deepEqual(got.added, [{ number: 36, name: 'Raghid Al-Najjar', role: 'GK', status: 'available' }]);
});

t('an unknown starter without a usable position is listed but not added to the squad', () => {
  const got = lineupForSquad(squad, { startXI: xi([starter(36, 'Someone New', 'n/d')]), substitutes: [] });
  assert.equal(got.xi.length, 11);
  assert.deepEqual(got.added, []);
});

t('too many strangers means it is not this team: nothing is taken', () => {
  const strangers = [31, 32, 33, 34].map((x) => starter(x, 'Stranger ' + 'wxyz'[x - 31] + 'ov'));
  assert.equal(lineupForSquad(squad, { startXI: xi(strangers), substitutes: [] }), null);
});

t('one squad player is never used twice', () => {
  const got = lineupForSquad(squad, { startXI: [...xi([starter(1, squad[0].name)])], substitutes: [] });
  assert.equal(got.xi.filter((p) => p.apiId === 100).length, 1);
});

t('substitutes are only the ones the squad knows', () => {
  const got = lineupForSquad([...squad, sami], { startXI: xi([starter(36, 'Someone New')]), substitutes: [starter(14, 'Sami Al Naji'), starter(50, 'Unknown Lad')] });
  assert.deepEqual(got.subs.map((p) => p.number), [14]);
});

console.log(n + ' tests passed');
