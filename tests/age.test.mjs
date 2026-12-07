// Run: node tests/age.test.mjs
import assert from 'node:assert/strict';
import { ageOn, applyAges, birthDateFromFacts, samePlayerName, applyStoredFacts } from '../scripts/lib/enrich-pack.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('age is exact on the match day', () => {
  assert.equal(ageOn('2008-04-22', '2026-12-06'), 18);
  assert.equal(ageOn('2008-12-06', '2026-12-06'), 18);
  assert.equal(ageOn('2008-12-07', '2026-12-06'), 17);
});

t('birth date is read from the "S-a născut la ..." fact, and only from it', () => {
  assert.equal(birthDateFromFacts(['S-a născut la 22 aprilie 2008 în La Concordia, Ecuador.']), '2008-04-22');
  assert.equal(birthDateFromFacts(['A debutat în 2020.', 'S-a născut pe 3 martie 1998 la Lyon.']), '1998-03-03');
  assert.equal(birthDateFromFacts(['S-a născut la 31 februarie 2008 în X.']), null);   // impossible date
  assert.equal(birthDateFromFacts(['În aprilie 2008 a semnat primul contract.']), null);
  assert.equal(birthDateFromFacts([]), null);
  assert.equal(birthDateFromFacts(undefined), null);
});

t('a player without a birth date from the API gets it, and his age, from the facts', () => {
  const doc = { kickoff: '2026-12-06T18:15:00+02:00', teams: { home: { squad: [
    { apiId: 625629, name: 'Elias', age: 17, birthDate: null },
    { apiId: 2, name: 'Other', age: 30, birthDate: null },
    { apiId: 3, name: 'Known', age: 25, birthDate: '2000-01-01' },
  ] } } };
  const facts = { 625629: ['S-a născut la 22 aprilie 2008 în La Concordia, Ecuador.'] };
  assert.equal(applyAges(doc, (id) => facts[id]), true);
  const [a, b, c] = doc.teams.home.squad;
  assert.deepEqual([a.age, a.birthDate], [18, '2008-04-22']);
  assert.deepEqual([b.age, b.birthDate], [30, null]);      // nothing known: left as the API gave it
  assert.deepEqual([c.age, c.birthDate], [26, '2000-01-01']);
  assert.equal(applyAges(doc, (id) => facts[id]), false);   // second pass changes nothing
});

t('a date that cannot be this player (facts saved under a wrong id) is not trusted; coaches are left alone', () => {
  const doc = { kickoff: '2026-12-06T18:15:00+02:00', teams: { home: {
    squad: [{ apiId: 7, name: 'R. Watson', age: 16, birthDate: null }],
    coach: { apiId: 7, name: 'Coach', age: 50, birthDate: null },
  } } };
  const facts = () => ['S-a născut la 26 februarie 2003 la Southampton.'];
  assert.equal(applyAges(doc, facts), false);
  assert.deepEqual([doc.teams.home.squad[0].age, doc.teams.home.squad[0].birthDate], [16, null]);
  assert.deepEqual([doc.teams.home.coach.age, doc.teams.home.coach.birthDate], [50, null]);
});

t('facts stored under an id follow the name: another player gets none and loses what was copied', () => {
  assert.equal(samePlayerName('Levi Lemar Samuels Colwill', 'R. Watson'), false);
  assert.equal(samePlayerName('A. Neacsa', 'Ionuţ Alexandru Neacșa'), true);
  assert.equal(samePlayerName('Kenan Yıldız', 'K. Yildiz'), true);
  assert.equal(samePlayerName('N. Äelik', 'Nidal Čelik'), true);   // double-encoded: proves nothing
  const rec = { name: 'Levi Colwill', funfacts: ['Fapt unu.'], pronunciation: 'LI-vai', rev: 2 };
  const ghost = { name: 'R. Watson', funfacts: ['Fapt unu.'], pronunciation: 'LI-vai' };
  assert.equal(applyStoredFacts(ghost, rec), true);
  assert.deepEqual([ghost.funfacts, ghost.pronunciation], [undefined, null]);
  assert.equal(applyStoredFacts(ghost, rec), false);
  const own = { name: 'Levi Lemar Samuels Colwill' };
  assert.equal(applyStoredFacts(own, rec), true);
  assert.deepEqual([own.funfacts, own.pronunciation], [['Fapt unu.'], 'LI-vai']);
});

console.log(n + ' tests passed');
