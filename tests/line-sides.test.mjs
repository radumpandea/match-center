// Run: node tests/line-sides.test.mjs
import assert from 'node:assert/strict';
import { orderBySide, across } from '../scripts/lib/line-sides.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

// recent official sheets list each line from right to left
const sheet = (formation, names) => ({ formation: { us: formation }, lineups: { us: names.map((name, i) => ({ name, number: null, pos: i ? 'D' : 'G' })) } });
const recent = [1, 2].map(() => sheet('3-4-2-1', ['Y. Diouf', 'A. Seidu', 'Y. Ndayishimiye', 'X. Tsiendi', 'J. Clauss', 'A. Witsel', 'H. Boudaoui', 'N. Nkounkou', 'S. Diop', 'M. Amoura', 'E. Wahi']));
const P = (name, pos) => ({ name, pos, number: null });
const xi = [P('Yehvann Diouf', 'GK'), P('Alidu Seidu', 'LCB'), P('Youssouf Ndayishimiye', 'CB'), P('Xavier Tsiendi', 'RCB'),
  P('Jonathan Clauss', 'RWB'), P('Axel Witsel', 'DM'), P('Hicham Boudaoui', 'CM'), P('Niels Nkounkou', 'LWB'),
  P('Sofiane Diop', 'CAM'), P('Mohammed Amoura', 'CAM'), P('Sepe Wahi', 'ST')];

t('a mirrored back three is put right: the man who plays on the right gets the right-sided label', () => {
  const r = orderBySide(xi, '3-4-2-1', recent);
  const pos = Object.fromEntries(r.xi.map((p) => [p.name.split(' ').pop(), p.pos]));
  assert.equal(pos.Seidu, 'RCB');
  assert.equal(pos.Ndayishimiye, 'CB');
  assert.equal(pos.Tsiendi, 'LCB');
  assert.equal(pos.Clauss, 'RWB');
  assert.equal(pos.Nkounkou, 'LWB');
  assert.equal(r.changed.length, 3);                      // the back three and the two central pairs
  // what the page shows: right to left by label rank, among equal labels the one listed later further right
  const rank = { RWB: 4, RCB: 2, CB: 0, LCB: -2, DM: 0, CM: 0, CAM: 0, LWB: -4, ST: 0, GK: 0 };
  const shown = (from, size) => r.xi.slice(from, from + size).map((p, i) => ({ p, i })).sort((a, b) => rank[b.p.pos] - rank[a.p.pos] || b.i - a.i).map((x) => x.p.name.split(' ').pop());
  assert.deepEqual(shown(1, 3), ['Seidu', 'Ndayishimiye', 'Tsiendi']);
  assert.deepEqual(shown(4, 4), ['Clauss', 'Witsel', 'Boudaoui', 'Nkounkou']);
  assert.deepEqual(shown(8, 2), ['Diop', 'Amoura']);
});

t('running it again changes nothing', () => {
  const once = orderBySide(xi, '3-4-2-1', recent).xi;
  assert.equal(orderBySide(once, '3-4-2-1', recent).changed.length, 0);
});

t('one past match is not enough evidence, and a line with an unknown player is left alone', () => {
  assert.equal(orderBySide(xi, '3-4-2-1', recent.slice(0, 1)).changed.length, 0);
  const other = xi.map((p, i) => (i === 3 ? P('Somebody New', 'RCB') : p));
  const r = orderBySide(other, '3-4-2-1', recent);
  assert.deepEqual(r.xi.slice(1, 4), other.slice(1, 4));   // the defence with the unknown man is untouched
});

t('"on the right of a central pair" is not as far right as a right back', () => {
  assert.ok(across(0, 4) < across(0, 2) && across(0, 2) < across(1, 2) && across(1, 2) < across(3, 4));
});

t('a wing-back who plays on either flank stays wide, the central man stays central', () => {
  // newest first, right to left: Lulli right and Molina left, then twice Molina right with Wesley left
  const back = ['K', 'D. One', 'D. Two', 'D. Three'], front = ['A. Ten', 'B. Ten', 'C. Nine'];
  const games = [['E. Lulli', 'B. Cristante', 'M. Kone', 'N. Molina'], ['N. Molina', 'B. Cristante', 'M. Kone', 'W. Wesley'], ['N. Molina', 'B. Cristante', 'M. Kone', 'W. Wesley'], ['E. Lulli', 'B. Cristante', 'M. Kone', 'N. Molina']]
    .map((mid) => sheet('3-4-2-1', [...back, ...mid, ...front]));
  const eleven = [P('Gk', 'GK'), P('Dan One', 'RCB'), P('Dan Two', 'CB'), P('Dan Three', 'LCB'),
    P('Nahuel Molina', 'RWB'), P('Bryan Cristante', 'DM'), P('Manu Kone', 'CM'), P('Emanuele Lulli', 'LWB'), P('Al Ten', 'CAM'), P('Bo Ten', 'CAM'), P('Cy Nine', 'ST')];
  const pos = Object.fromEntries(orderBySide(eleven, '3-4-2-1', games).xi.map((p) => [p.name.split(' ').pop(), p.pos]));
  assert.equal(pos.Lulli, 'RWB');
  assert.equal(pos.Molina, 'LWB');
  assert.equal(pos.Cristante, 'DM');   // the two central men swap places, not jobs
  assert.equal(pos.Kone, 'CM');
});

console.log(n + ' tests passed');
