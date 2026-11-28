// Run: node tests/loans.test.mjs
import assert from 'node:assert/strict';
import { currentLoans, applyLoanList, loanFromCareer } from '../scripts/lib/loans.mjs';
import { cc3, isCountryName } from '../scripts/lib/nations.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const US = 84;
const move = (date, type, from, to) => ({ date, type, teams: { out: { id: from, name: 'Club ' + from }, in: { id: to, name: 'Club ' + to } } });
const row = (id, ...transfers) => ({ player: { id }, transfers });
const loans = (...rows) => currentLoans(rows, US, '2026-06-01', '2026-11-28');

t('a loan into the club this season is claimed, with the parent club', () => {
  assert.deepEqual(loans(row(1, move('2024-07-01', '€ 5M', 7, 9), move('2026-08-20', 'Loan', 9, US))), { 1: { from: 'Club 9', since: '2026-08-20' } });
});

t('not claimed: loaned out, returned, made permanent, from an earlier season, announced for the future', () => {
  assert.deepEqual(loans(row(1, move('2026-08-20', 'Loan', US, 9))), {});
  assert.deepEqual(loans(row(2, move('2026-07-01', 'Loan', 9, US), move('2026-09-01', 'Back from Loan', US, 9))), {});
  assert.deepEqual(loans(row(3, move('2026-07-01', 'Loan', 9, US), move('2026-09-01', '€ 2M', 9, US))), {});
  assert.deepEqual(loans(row(4, move('2025-08-20', 'Loan', 9, US))), {});
  assert.deepEqual(loans(row(5, move('2027-01-05', 'Loan', 9, US))), {});
  assert.deepEqual(loans(row(6, move('2026-07-01', 'Return from loan', 9, US))), {});
});

t('two different records on the same day are not claimed; a player split over two rows is merged', () => {
  assert.deepEqual(loans(row(1, move('2026-07-01', 'Loan', 9, US), move('2026-07-01', 'N/A', 9, US))), {});
  assert.deepEqual(loans(row(2, move('2026-07-01', 'Loan', 9, US)), row(2, move('2026-10-01', 'Free', US, 3))), {});
});

t('the squad is updated, an editor\'s own loan note is kept', () => {
  const squad = [{ apiId: 1 }, { apiId: 2, loan: { from: 'Old', since: '2026-07-01', source: 'api' } }, { apiId: 3, loan: { from: 'Lille', source: 'editorial' } }];
  assert.equal(applyLoanList(squad, { 1: { from: 'Club 9', since: '2026-08-20' } }), true);
  assert.deepEqual(squad[0].loan, { from: 'Club 9', since: '2026-08-20', source: 'api' });
  assert.equal(squad[1].loan, undefined);
  assert.equal(squad[2].loan.from, 'Lille');
  assert.equal(applyLoanList(squad, { 1: { from: 'Club 9', since: '2026-08-20' } }), false);
});

t('national-team packs read the loan from the current spell of the career', () => {
  assert.equal(loanFromCareer('Frankfurt (2025–prezent) · Nice (2026–prezent, împrumut)', 'Nice', 2026), true);
  assert.equal(loanFromCareer('Frankfurt (2025–prezent) · Nice (2026–prezent, împrumut)', 'Frankfurt', 2026), false);
  assert.equal(loanFromCareer('Nice (2024–prezent, împrumut)', 'Nice', 2026), false);
});

t('every national team spelled by the provider is recognised', () => {
  for (const [name, code] of [['Rep. Of Ireland', 'IRL'], ['Czech Republic', 'CZE'], ['FYR Macedonia', 'MKD'], ['Bosnia & Herzegovina', 'BIH'],
    ['Faroe Islands', 'FRO'], ['Estonia', 'EST'], ['Comoros', 'COM'], ['Guinea-Bissau', 'GNB'], ['Türkiye', 'TUR'], ["Côte d'Ivoire", 'CIV'], ['Congo DR', 'COD'], ['Saudi-Arabia', 'KSA']]) {
    assert.equal(isCountryName(name), true, name);
    assert.equal(cc3(name), code, name);
  }
  assert.equal(isCountryName('Nice'), false);
});

console.log(n + ' tests passed');
