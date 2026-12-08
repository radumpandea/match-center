// scripts/cleanup-old-matches.mjs on a made-up docs folder: only matches older than a week go.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupOldMatches, cutoffDay, matchDay } from '../scripts/cleanup-old-matches.mjs';

test('the cutoff is seven calendar days before today', () => {
  assert.equal(cutoffDay('2026-12-08'), '2026-12-01');
  assert.equal(cutoffDay('2027-01-03'), '2026-12-27');
});

test('the match day is the day in Bucharest', () => {
  assert.equal(matchDay({ kickoff: '2026-12-01T23:30:00+00:00' }), '2026-12-02');
  assert.equal(matchDay({ kickoff: 'n/d' }), null);
});

test('only packs older than a week are removed, with their translations', () => {
  const root = mkdtempSync(join(tmpdir(), 'mc-clean-')) + '/';
  const dir = `${root}docs/data/matches`;
  mkdirSync(dir, { recursive: true });
  const pack = (slug, kickoff) => writeFileSync(`${dir}/${slug}.json`, JSON.stringify({ slug, kickoff }));
  pack('eight-days', '2026-11-30T20:00:00+02:00');
  pack('seven-days', '2026-12-01T20:00:00+02:00');
  pack('today', '2026-12-08T20:00:00+02:00');
  pack('future', '2026-12-20T20:00:00+02:00');
  pack('postponed', '2026-11-01T20:00:00+02:00');   // the fixtures list already has its new date
  pack('undated', 'n/d');
  writeFileSync(`${dir}/eight-days.i18n.json`, '{}');
  writeFileSync(`${dir}/today.i18n.json`, '{}');
  writeFileSync(`${dir}/gone.i18n.json`, '{}');
  writeFileSync(`${root}docs/data/fixtures.json`, JSON.stringify([{ slug: 'postponed', date: '2026-12-15' }]));
  writeFileSync(`${root}docs/data/previews.json`, JSON.stringify(['eight-days', 'future']));

  const r = cleanupOldMatches(root, { today: '2026-12-08' });

  assert.deepEqual(readdirSync(dir).sort(), ['future.json', 'postponed.json', 'seven-days.json', 'today.i18n.json', 'today.json', 'undated.json']);
  assert.deepEqual(JSON.parse(readFileSync(`${root}docs/data/previews.json`, 'utf8')), ['future']);
  assert.deepEqual(r.undated, ['undated']);
  rmSync(root, { recursive: true, force: true });
});
