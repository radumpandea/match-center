// Run: node tests/api-cache.test.mjs   (the API cache, docs/data/teams/_afcache.json: 69 MB on 11 Dec 2026)
import assert from 'node:assert/strict';
import { serializeCache, pruneCache, touchUsed, USE_STAMP_DAYS } from '../scripts/lib/api-cache.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

const TODAY = '2026-12-11';
const ago = (days) => new Date(Date.parse(TODAY + 'T12:00:00Z') - days * 86400000).toISOString();
const dayAgo = (days) => ago(days).slice(0, 10);

t('serialised cache parses back to the same object', () => {
  const c = { h2h: { '35-55': { fetchedAt: ago(1), recent: [{ a: [1, 2], b: null }], summary: 'x' } }, venues: {}, note: 'é', fixtureDetails: { 475: { events: [] } } };
  assert.deepEqual(JSON.parse(serializeCache(c)), c);
});

t('one entry per line (so git diffs and merges stay per entry) and no indentation inside an entry', () => {
  const c = { careers: { 1: { career: 'A', club: 'B' }, 2: { career: 'C' } }, teamMeta: { 9: { venue: { name: 'X' } } } };
  const lines = serializeCache(c).split('\n');
  assert.equal(lines.filter((l) => l.startsWith('  "')).length, 3);
  assert.ok(lines.every((l) => !/^ {3,}/.test(l)));
});

t('is far smaller than the 2-space layout it replaces', () => {
  const entry = { recent: Array.from({ length: 5 }, () => ({ lineups: { home: Array.from({ length: 11 }, (_, i) => ({ name: 'Player ' + i, number: i, pos: 'M' })) } })) };
  const c = { h2h: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [i, entry])) };
  assert.ok(serializeCache(c).length < JSON.stringify(c, null, 2).length * 0.6);
});

t('undefined values are dropped, like JSON.stringify does', () => {
  assert.deepEqual(JSON.parse(serializeCache({ a: { x: undefined, y: 1 } })), { a: { y: 1 } });
});

t('fixtureDetails: entries without a stamp get one (a grace period), nothing is deleted on the first run', () => {
  const c = { fixtureDetails: { 1: { events: [] }, 2: { events: [], usedAt: dayAgo(200) } } };
  const r = pruneCache(c, TODAY);
  assert.equal(c.fixtureDetails[1].usedAt, TODAY);
  assert.ok(!c.fixtureDetails[2], 'stamped 200 days ago and never used since: gone');
  assert.equal(r.fixtureDetails, 1);
});

t('fixtureDetails: used within 90 days stays, older goes', () => {
  const c = { fixtureDetails: { 1: { usedAt: dayAgo(89) }, 2: { usedAt: dayAgo(91) } } };
  pruneCache(c, TODAY);
  assert.deepEqual(Object.keys(c.fixtureDetails), ['1']);
});

t('touchUsed refreshes the stamp only when it is a week old (no daily churn on every entry)', () => {
  const fresh = { usedAt: dayAgo(3) };
  touchUsed(fresh, TODAY);
  assert.equal(fresh.usedAt, dayAgo(3));
  const old = { usedAt: dayAgo(USE_STAMP_DAYS) };
  touchUsed(old, TODAY);
  assert.equal(old.usedAt, TODAY);
  const none = {};
  touchUsed(none, TODAY);
  assert.equal(none.usedAt, TODAY);
});

t('h2h: a pair not asked for in 60 days is dropped (a requested one is refetched every 14)', () => {
  const c = { h2h: { a: { fetchedAt: ago(59) }, b: { fetchedAt: ago(61) }, c: { recent: [] } } };
  const r = pruneCache(c, TODAY);
  assert.deepEqual(Object.keys(c.h2h).sort(), ['a', 'c']);   // an entry with no date is not guessed at
  assert.equal(r.h2h, 1);
});

t('careers: dropped after 120 days, counting the transfer rebuild date too', () => {
  const c = { careers: { 1: { fetchedAt: ago(121) }, 2: { fetchedAt: ago(121), tfAt: ago(10) }, 3: { fetchedAt: ago(30) } } };
  pruneCache(c, TODAY);
  assert.deepEqual(Object.keys(c.careers).sort(), ['2', '3']);
});

t('everything else is left alone, and a second run changes nothing', () => {
  const c = { standings: { 61: { fetchedAt: ago(500) } }, teamMeta: { 1: { fetchedAt: ago(500) } }, fixtureDetails: {}, h2h: { a: { fetchedAt: ago(1) } } };
  const before = JSON.stringify(c);
  const r = pruneCache(c, TODAY);
  assert.equal(JSON.stringify(c), before);
  assert.deepEqual(r, { fixtureDetails: 0, h2h: 0, careers: 0 });
});

t('a cache with missing sections is fine', () => {
  assert.deepEqual(pruneCache({}, TODAY), { fixtureDetails: 0, h2h: 0, careers: 0 });
});

console.log(`\n${n} tests passed.`);
