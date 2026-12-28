// Run: node tests/lineup-due.test.mjs
import assert from 'node:assert/strict';
import { dueFixtures, missingLineup, lineupsTick } from '../supabase/functions/_shared/lineup-due.mjs';

let n = 0;
async function t(name, fn) { await fn(); n++; console.log('ok  ' + name); }

const now = Date.parse('2026-12-29T20:00:00+02:00');
const at = (hhmm, slug = hhmm, eventId = 1) => ({ slug, eventId, kickoff: `2026-12-29T${hhmm}:00+02:00` });
const xi = Array.from({ length: 11 }, (_, i) => ({ number: i + 1 }));
const pack = (home, away) => ({ teams: { home: { confirmedXI: home }, away: { confirmedXI: away } } });

await t('due from 40 minutes before kickoff until 15 minutes after', () => {
  const got = dueFixtures([at('20:41'), at('20:40'), at('20:00'), at('19:45'), at('19:44')], now).map((f) => f.slug);
  assert.deepEqual(got, ['20:40', '20:00', '19:45']);
});

await t('a fixture without an API event or a kickoff time is never due', () => {
  assert.deepEqual(dueFixtures([at('20:10', 'a', null), { slug: 'b', eventId: 2, kickoff: 'n/d' }, { slug: 'c', eventId: 3 }], now), []);
});

await t('a line-up is missing until both sides have one', () => {
  assert.equal(missingLineup(pack(xi, xi)), false);
  assert.equal(missingLineup(pack(xi, [])), true);
  assert.equal(missingLineup(pack(undefined, undefined)), true);
  assert.equal(missingLineup({}), false);
});

const world = (fixtures, packs) => {
  const sent = [];
  return {
    sent,
    deps: {
      now,
      getJSON: async (path) => (path === 'data/fixtures.json' ? fixtures : packs[path] ?? null),
      dispatch: async (slugs) => { sent.push(slugs); return { ok: true }; },
    },
  };
};

await t('the job is started once, for the matches that still miss a line-up', async () => {
  const w = world([at('20:30', 'm1'), at('20:35', 'm2'), at('20:20', 'm3'), at('23:00', 'm4')], {
    'data/matches/m1.json': pack([], []), 'data/matches/m2.json': pack(xi, xi), 'data/matches/m3.json': pack(xi, []),
  });
  const out = await lineupsTick(w.deps);
  assert.deepEqual(w.sent, [['m1', 'm3']]);
  assert.deepEqual(out, { due: 3, missing: ['m1', 'm3'], dispatch: { ok: true } });
});

await t('nothing is started when no match is near, or every line-up is in, or a pack does not exist', async () => {
  for (const [fixtures, packs] of [[[at('23:00', 'm1')], {}], [[at('20:30', 'm1')], { 'data/matches/m1.json': pack(xi, xi) }], [[at('20:30', 'm1')], {}]]) {
    const w = world(fixtures, packs);
    await lineupsTick(w.deps);
    assert.deepEqual(w.sent, []);
  }
});

await t('an unreadable fixtures list is an error, not a quiet "no matches"', async () => {
  const w = world(null, {});
  await assert.rejects(() => lineupsTick(w.deps), /fixtures/);
});

console.log(n + ' tests passed');
