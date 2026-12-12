#!/usr/bin/env node
// One-off repair (safe to run again): every past match stored in docs/data/teams/_afcache.json is asked for once more,
// 20 per API-Football call, and the results saved in the packs are rewritten from the finished version.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { isFinished, parseDetails, refreshEntry } from './lib/fixture-details.mjs';
import { decodeDeep } from './lib/enrich-pack.mjs';

const CACHE = 'docs/data/teams/_afcache.json';
const DIR = 'docs/data/matches';
const RESERVE = Number(process.env.DAILY_RESERVE) || 2500;   // left untouched for the matchday jobs
const HEADERS = { 'x-apisports-key': process.env.APIFOOTBALL_KEY };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJSON = (p) => JSON.parse(readFileSync(p, 'utf8'));

async function main() {
  if (!process.env.APIFOOTBALL_KEY) { console.error('APIFOOTBALL_KEY missing'); process.exit(1); }
  const cache = readJSON(CACHE);
  const details = cache.fixtureDetails || {};
  const ids = Object.keys(details).filter((id) => !details[id].final);
  console.log(`${ids.length} stored match(es) to check`);

  const byDate = new Map();   // date -> [{ f, rec }]
  let calls = 0, fixed = 0;
  for (let i = 0; i < ids.length; i += 20) {
    const res = await fetch(`https://v3.football.api-sports.io/fixtures?ids=${ids.slice(i, i + 20).join('-')}`, { headers: HEADERS });
    calls++;
    const left = Number(res.headers.get('x-ratelimit-requests-remaining') ?? Infinity);
    const j = res.ok ? await res.json() : null;
    if (!j || Object.keys(j.errors || {}).length) { console.error(`call ${calls} failed: ${res.status} ${JSON.stringify(j && j.errors)}`); break; }
    decodeDeep(j);
    for (const f of j.response || []) {
      if (!isFinished(f)) continue;
      const old = details[f.fixture.id];
      if (!old) continue;
      const now = parseDetails(f.lineups, f.events);
      // an empty answer never erases what is stored
      const rec = {
        formationByTeam: Object.keys(now.formationByTeam).length ? now.formationByTeam : old.formationByTeam,
        startXIByTeam: Object.keys(now.startXIByTeam).length ? now.startXIByTeam : old.startXIByTeam,
        events: now.events.length ? now.events : old.events,
        usedAt: old.usedAt,
        final: true,
      };
      if (JSON.stringify(rec.events) !== JSON.stringify(old.events)) fixed++;
      details[f.fixture.id] = rec;
      const date = String(f.fixture.date).slice(0, 10);
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push({ f, rec });
    }
    if (left < RESERVE) { console.log(`stopping: ${left} API calls left today`); break; }
    await sleep(350);
  }
  writeFileSync(CACHE, JSON.stringify(cache, null, 2) + '\n', 'utf8');
  console.log(`${calls} call(s); ${fixed} stored match(es) had different events`);

  let packs = 0, entries = 0;
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.i18n.json'))) {
    const path = `${DIR}/${file}`;
    const raw = readFileSync(path, 'utf8');
    const m = JSON.parse(raw);
    const lists = [[true, m.h2h && m.h2h.recent], [false, m.teams?.home?.form?.recent], [false, m.teams?.away?.form?.recent]];
    let n = 0;
    for (const [isH2H, list] of lists) {
      for (const entry of list || []) {
        if ((byDate.get(entry.date) || []).some(({ f, rec }) => refreshEntry(entry, f, rec, isH2H))) n++;
      }
    }
    if (!n) continue;
    const out = JSON.stringify(m, null, 2) + '\n';
    writeFileSync(path, raw.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out, 'utf8');
    packs++;
    entries += n;
  }
  console.log(`rewrote ${entries} result(s) in ${packs} pack(s)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
