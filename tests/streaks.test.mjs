// Run: node tests/streaks.test.mjs
import assert from 'node:assert/strict';
import '../docs/app/streaks.js';

const S = globalThis.MC_STREAKS;
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const goal = (player, side = 'us', type = 'goal', minute = 10) => ({ minute, side, type, player });
// newest first, like form.recent[]
const match = (date, score, homeAway = 'H', events) => {
  const [a, b] = score.split('-').map(Number);
  const auto = [...Array(a).fill(goal('X. Other')), ...Array(b).fill(goal('Y. Them', 'opp'))];
  return { date, score, homeAway, result: a > b ? 'W' : a < b ? 'L' : 'D', opp: 'Opp ' + date, events: events || auto };
};
const squad = [
  { apiId: 1, name: 'Cristiano Ronaldo' },
  { apiId: 2, name: 'Sadio Mané' },
  { apiId: 3, name: 'João Félix' },
  { apiId: 4, name: 'Ali Al Hamdan' },
  { apiId: 5, name: 'Ahmed Al Hamdan' },
  { apiId: 6, name: 'S. Al Najdi' },
];

t('an event name finds its squad player: exact, accents, initial + surname', () => {
  const find = S.matcher(squad);
  assert.equal(find('Joao Felix').apiId, 3);
  assert.equal(find('C. Ronaldo').apiId, 1);
  assert.equal(find('S. Mane').apiId, 2);
  assert.equal(find('S. Al Najdi').apiId, 6);
});

t('an event name that fits two players, or none, finds nobody', () => {
  const find = S.matcher(squad);
  assert.equal(find('A. Al Hamdan'), null);
  assert.equal(find('R. Neves'), null);
  assert.equal(find('Ronaldo Nazario'), null);
});

t('matches of the day of the game, or later, are not counted', () => {
  const list = [match('2026-12-27', '1-0'), match('2026-12-20', '2-0')];
  assert.deepEqual(S.before(list, '2026-12-27T18:00+02:00').map((m) => m.date), ['2026-12-20']);
});

t('team: wins in a row, "at least" when the whole list is winning', () => {
  const list = ['16', '12', '08'].map((d) => match('2026-12-' + d, '2-1'));
  const got = S.teamStreaks(list, 'H');
  assert.deepEqual(got.find((s) => s.kind === 'wins' && !s.venue), { kind: 'wins', n: 3, open: true });
});

t('team: a run that stops inside the list is exact; unbeaten only when longer than the wins', () => {
  const list = [match('5', '1-0'), match('4', '1-0'), match('3', '1-0'), match('2', '1-1'), match('1', '2-0'), match('0', '0-3')];
  const got = S.teamStreaks(list, 'H').filter((s) => !s.venue);
  assert.deepEqual(got.find((s) => s.kind === 'wins'), { kind: 'wins', n: 3, open: false });
  assert.deepEqual(got.find((s) => s.kind === 'unbeaten'), { kind: 'unbeaten', n: 5, open: false });
});

t('team: clean sheets, blanks, and nothing for short runs', () => {
  const list = [match('3', '0-0'), match('2', '0-0'), match('1', '2-1')];
  const got = S.teamStreaks(list, 'H').filter((s) => !s.venue);
  assert.deepEqual(got.find((s) => s.kind === 'cleanSheets'), { kind: 'cleanSheets', n: 2, open: false });
  assert.deepEqual(got.find((s) => s.kind === 'blank'), { kind: 'blank', n: 2, open: false });
  assert.equal(got.find((s) => s.kind === 'wins'), undefined);
  assert.equal(got.find((s) => s.kind === 'scored'), undefined);
});

t('team: away run counts only away matches, and only for the away side', () => {
  const list = [match('5', '3-0', 'H'), match('4', '0-1', 'A'), match('3', '2-0', 'H'), match('2', '1-1', 'A'), match('1', '0-2', 'A')];
  assert.deepEqual(S.teamStreaks(list, 'A').find((s) => s.venue === 'A'), { kind: 'winless', n: 3, open: true, venue: 'A' });
  assert.equal(S.teamStreaks(list, 'H').find((s) => s.venue === 'A'), undefined);
});

t('player: scoring in each of the last matches, and goals over the list', () => {
  const r = (d, names) => match(d, names.length + '-0', 'H', names.map((x) => goal(x)));
  const list = [r('4', ['C. Ronaldo', 'C. Ronaldo']), r('3', ['C. Ronaldo']), r('2', ['S. Mane']), r('1', ['C. Ronaldo'])];
  const got = S.playerStreaks(list, squad);
  const ron = got.find((s) => s.player.apiId === 1);
  assert.equal(ron.inRow, 2);
  assert.equal(ron.open, false);
  assert.equal(ron.goals, 4);
  assert.equal(ron.matches, 4);
  assert.equal(got.find((s) => s.player.apiId === 2), undefined);
});

t('player: own goals and missed penalties are not his goals', () => {
  const list = [match('2', '1-0', 'H', [goal('C. Ronaldo', 'us', 'owngoal'), goal('C. Ronaldo', 'us', 'missedpen')]),
    match('1', '1-0', 'H', [goal('C. Ronaldo')])];
  assert.equal(S.playerStreaks(list, squad).find((s) => s.player.apiId === 1), undefined);
});

t('player: a match whose scorers do not add up to the score ends the list (shoot-out penalties stored as goals)', () => {
  const ok = (d) => match(d, '1-0', 'H', [goal('C. Ronaldo')]);
  const bad = match('2', '1-1', 'H', [goal('C. Ronaldo'), goal('C. Ronaldo'), goal('C. Ronaldo'), goal('Y. Them', 'opp')]);
  const got = S.playerStreaks([ok('4'), ok('3'), bad, ok('1')], squad).find((s) => s.player.apiId === 1);
  assert.equal(got.inRow, 2);
  assert.equal(got.goals, 2);
  assert.equal(got.matches, 2);
  assert.equal(got.open, true);
});

const stats = { goals: 7, apps: 10, sameComp: true };
const base = { player: { apiId: 1, name: 'Cristiano Ronaldo', stats }, squad, recent: [match('2026-12-16', '1-0', 'H', [goal('C. Ronaldo')])], kickoff: '2026-12-27T18:00+02:00', statsAt: '2026-12-25', today: 2 };

t('scorer card: season total includes today, run of matches includes today', () => {
  const c = S.scorerCard(base);
  assert.equal(c.today, 2);
  assert.equal(c.season, 9);
  assert.deepEqual(c.run, { n: 2, open: true });
  assert.deepEqual(c.window, { goals: 3, matches: 2 });
});

t('scorer card: no season total when the numbers are old, undated, after the match, or from another competition', () => {
  assert.equal(S.scorerCard({ ...base, statsAt: '2026-12-16' }).season, null);
  assert.equal(S.scorerCard({ ...base, statsAt: null }).season, null);
  assert.equal(S.scorerCard({ ...base, statsAt: '2026-12-28' }).season, null);
  assert.equal(S.scorerCard({ ...base, player: { ...base.player, stats: { goals: 7 } } }).season, null);
});

t('scorer card: a first goal in a run is not a run', () => {
  const c = S.scorerCard({ ...base, recent: [match('2026-12-16', '1-0')], today: 1 });
  assert.equal(c.run, null);
  assert.deepEqual(c.window, { goals: 1, matches: 2 });
});

t('today goals: the log and the live feed describe the same goals, so the larger count per player wins', () => {
  const got = S.todayGoals(
    [{ key: 1, minute: 20 }],
    [{ key: 1, minute: 21 }, { key: 1, minute: 60 }, { key: 2, minute: 70 }],
  );
  assert.deepEqual(got, [{ key: 2, goals: 1, minutes: [70] }, { key: 1, goals: 2, minutes: [21, 60] }]);
});

console.log(n + ' tests passed');
