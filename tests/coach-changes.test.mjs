// Run: node tests/coach-changes.test.mjs
import assert from 'node:assert/strict';
import { applyCoachChanges, samePerson } from '../scripts/lib/coach-changes.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const changes = [{ team: 'Rennes', replaces: [8665], since: '2026-12-14', assistants: [], coach: { apiId: 2645, name: 'Walid Regragui' } }];
const pack = (coach, over = {}) => ({
  kickoff: '2027-01-02T22:00:00+02:00',
  teams: { home: { name: 'Troyes', coach: { apiId: 1, name: 'Dumont' } }, away: { name: 'Rennes', coach, assistants: [{ name: 'Old Hand' }] } },
  ...over,
});

t('the coach who left is replaced, with his assistants', () => {
  const doc = pack({ apiId: 8665, name: 'Franck Haise', trophies: [1] });
  assert.equal(applyCoachChanges(doc, changes), true);
  assert.deepEqual(doc.teams.away.coach, { apiId: 2645, name: 'Walid Regragui' });
  assert.equal('assistants' in doc.teams.away, false);
  assert.equal(doc.teams.home.coach.name, 'Dumont');
});

t('a second run changes nothing', () => {
  const doc = pack({ apiId: 8665, name: 'Franck Haise' });
  applyCoachChanges(doc, changes);
  assert.equal(applyCoachChanges(doc, changes), false);
});

t('once the API gives someone else the change does nothing', () => {
  const doc = pack({ apiId: 77, name: 'Somebody Newer' });
  assert.equal(applyCoachChanges(doc, changes), false);
  assert.equal(doc.teams.away.assistants.length, 1);
});

t('the same man at another club stays', () => {
  const doc = pack({ apiId: 8665, name: 'Franck Haise' });
  doc.teams.away.name = 'Nantes';
  assert.equal(applyCoachChanges(doc, changes), false);
});

t('a match before the change keeps the coach of that day', () => {
  const doc = pack({ apiId: 8665, name: 'Franck Haise' }, { kickoff: '2026-11-20T20:00:00+02:00' });
  assert.equal(applyCoachChanges(doc, changes), false);
});

t('the fun facts of the new coach come with him, and each pack gets its own copy', () => {
  const a = pack({ apiId: 8665 }), b = pack({ apiId: 8665 });
  const factsFor = (id) => (id === 2645 ? ['fapt'] : []);
  applyCoachChanges(a, changes, factsFor);
  applyCoachChanges(b, changes, factsFor);
  assert.deepEqual(a.teams.away.coach.funfacts, ['fapt']);
  a.teams.away.coach.name = 'x';
  assert.equal(b.teams.away.coach.name, 'Walid Regragui');
});

console.log(n + ' tests passed');

t('the photo and trophies of the man who left never go to the new one', () => {
  assert.equal(samePerson({ apiId: 2645, name: 'Walid Regragui' }, { apiId: 8665, name: 'Franck Haise' }), false);
  assert.equal(samePerson({ name: 'Sone Aluko' }, { apiId: 25729, name: "Gary O'Neil" }), false);
  assert.equal(samePerson({ name: 'Sone Aluko' }, { name: 'n/d' }), false);
});

t('the same man is recognised by id, or by surname when the pack has no id', () => {
  assert.equal(samePerson({ apiId: 5, name: 'Paco López' }, { apiId: 5, name: 'Francisco López' }), true);
  assert.equal(samePerson({ name: 'R. De Zerbi' }, { apiId: 2424, name: 'Roberto De Zerbi' }), true);
  assert.equal(samePerson({ name: 'Paco López' }, { apiId: 9, name: 'Paco Lopez' }), true);
});
