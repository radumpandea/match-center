// Run: node tests/absence-vs-lineup.test.mjs
import assert from 'node:assert/strict';
import { applyAbsenceStatus } from '../scripts/lib/enrich-pack.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const player = (apiId, name, over = {}) => ({ apiId, name, status: 'available', statusNote: null, ...over });
const abs = (name) => ({ name, reason: 'injury', detail: 'Knock' });
const pack = (over) => ({ teams: { home: { squad: [], absences: [], ...over }, away: { squad: [], absences: [] } } });

t('a starter is not absent, whatever the injury list says (Thiaw, 30 Dec 2026)', () => {
  const doc = pack({
    squad: [player(1, 'Malick Laye Thiaw'), player(2, 'Ewen Jaouen')],
    confirmedXI: [{ apiId: 1, name: 'M. Thiaw' }],
    absences: [abs('M. Thiaw'), abs('E. Jaouen')],
  });
  doc.refresh = { changes: [{ kind: 'absence', side: 'home', text: 'M. Thiaw — accidentat (Head Injury)' }, { kind: 'news', side: 'home', text: 'M. Thiaw speaks' }] };
  assert.equal(applyAbsenceStatus(doc), true);
  assert.deepEqual(doc.teams.home.absences.map((a) => a.name), ['E. Jaouen']);
  assert.deepEqual(doc.teams.home.squad.map((p) => p.status), ['available', 'out']);
  assert.deepEqual(doc.refresh.changes.map((c) => c.kind), ['news']);
});

t('a man on the bench is available, and an old "out" mark is cleared', () => {
  const doc = pack({
    squad: [player(3, 'Christopher Grant Wood', { status: 'out', statusNote: 'Muscle Injury' })],
    confirmedXI: [{ apiId: 9, name: 'Other' }], substitutes: [{ apiId: 3, name: 'Chris Wood' }],
    absences: [abs('C. Wood')],
  });
  applyAbsenceStatus(doc);
  assert.deepEqual(doc.teams.home.absences, []);
  assert.deepEqual([doc.teams.home.squad[0].status, doc.teams.home.squad[0].statusNote], ['available', null]);
});

t('the sheet name counts too, when the injury list uses another part of it', () => {
  const doc = pack({ squad: [player(4, 'Jair')], confirmedXI: [{ apiId: 4, name: 'Jair Cunha' }], absences: [abs('Cunha')] });
  applyAbsenceStatus(doc);
  assert.deepEqual(doc.teams.home.absences, []);
});

t('without an official sheet nothing changes about who is out', () => {
  const doc = pack({ squad: [player(1, 'Malick Laye Thiaw')], absences: [abs('M. Thiaw')] });
  applyAbsenceStatus(doc);
  assert.equal(doc.teams.home.absences.length, 1);
  assert.equal(doc.teams.home.squad[0].status, 'out');
});

console.log(n + ' tests passed');
