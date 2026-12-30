// Run: node tests/text-freshness.test.mjs
import assert from 'node:assert/strict';
import { refreshStaleText, storySeeds } from '../scripts/lib/text-freshness.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const team = (name, played, over = {}) => ({
  name,
  form: { position: 14, homeAway: 'Acasă 3-2-3, deplasare 1-4-4', table: { played, points: 18, gf: 17, ga: 23 },
    recent: [{ date: '2026-12-27', opp: 'Manchester United', homeAway: 'A', comp: 'Premier League', score: '0-2', result: 'L' },
      { date: '2026-12-20', opp: 'Everton', homeAway: 'H', comp: 'Premier League', score: '2-1', result: 'W' }] },
  stories: [], squad: [], ...over,
});
const pack = (home, away, story) => ({ competition: { name: 'Premier League' }, storyOfTheMatch: story, h2h: { summary: 'Cap la cap (10 meciuri): 6 - 2 - 2.' }, teams: { home, away } });

const old = () => pack(team('Newcastle', 17), team('Forest', 17, { stories: [
  { title: 'Glasner', bullets: ['Glasner a preluat Forest pe 6 iulie 2026. [1]', 'Forest e neînvinsă în ultimele 5 meciuri. [1]'] },
  { title: 'Formă', bullets: ['Forest joacă la Old Trafford pe 27 decembrie. [9]'] },
] }), [
  'Forest — locul 13 după 16 etape, 18 puncte. [1]',
  'Forest — 5 meciuri fără înfrângere în campionat. [1]',
  'Orașul are șapte poduri. [2]',
]);

t('text written before the last round loses its form and table claims, keeps what does not change', () => {
  const doc = old();
  assert.equal(refreshStaleText(doc, '2026-12-30'), true);
  const all = JSON.stringify([doc.storyOfTheMatch, doc.teams.away.stories]);
  assert.doesNotMatch(all, /neînvins|16 etape|fără înfrângere în campionat|Old Trafford pe 27/);
  assert.match(all, /șapte poduri/);
  assert.match(all, /a preluat Forest/);
  assert.deepEqual(doc.teams.away.stories.map((s) => s.title), ['Glasner']);
});

t('fresh lines from the data lead the story, with a note that the text is older', () => {
  const doc = old();
  refreshStaleText(doc, '2026-12-30');
  assert.match(doc.storyOfTheMatch[0], /scrise înaintea ultimei etape/);
  assert.match(doc.storyOfTheMatch.join(' '), /Forest — locul 14 după 17 etape, 18 puncte/);
  assert.match(doc.storyOfTheMatch.join(' '), /Forest: ultimul meci de campionat 0-2 în deplasare, la Manchester United \(27\.12\)/);
});

t('a second run changes nothing', () => {
  const doc = old();
  refreshStaleText(doc, '2026-12-30');
  assert.equal(refreshStaleText(doc, '2026-12-30'), false);
});

t('text that is up to date is only stamped, and becomes stale after the next round', () => {
  const doc = pack(team('Newcastle', 17), team('Forest', 17), ['Forest — locul 14 după 17 etape.', 'Forest e neînvinsă.']);
  assert.equal(refreshStaleText(doc, '2026-12-28'), true);
  assert.deepEqual(doc.textAsOf.played, { home: 17, away: 17 });
  assert.equal(doc.storyOfTheMatch.length, 2);
  assert.equal(refreshStaleText(doc, '2026-12-29'), false);
  doc.teams.away.form.table.played = 18;
  assert.equal(refreshStaleText(doc, '2027-01-03'), true);
  assert.doesNotMatch(doc.storyOfTheMatch.join(' '), /neînvins/);
});

t('an old season in a fun story is not mistaken for this one', () => {
  const doc = pack(team('Newcastle', 17), team('Forest', 17), ['Forest a fost neînvinsă 42 de meciuri; în 1978 a luat titlul după 4 etape de la final.']);
  refreshStaleText(doc, '2026-12-30');
  assert.equal(doc.storyOfTheMatch.length, 1);
});

t('no table (a cup tie) means nothing to judge', () => {
  const doc = pack(team('Newcastle', 0, { form: {} }), team('Forest', 0, { form: {} }), ['Forest e neînvinsă.']);
  assert.equal(refreshStaleText(doc, '2026-12-30'), false);
});

t('seeds count only league matches for runs', () => {
  const away = team('Forest', 17);
  away.form.recent = [{ date: '2026-12-29', comp: 'FA Cup', result: 'W' }, { date: '2026-12-27', comp: 'Premier League', result: 'L', score: '0-2', homeAway: 'A', opp: 'Manchester United' }];
  assert.match(storySeeds(pack(team('Newcastle', 17), away, [])).join(' '), /Forest: ultimul meci de campionat 0-2/);
});

console.log(n + ' tests passed');
