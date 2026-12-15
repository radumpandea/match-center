// One-off probe of GOAL API for ONE match: finds it by team name among today's live/dated fixtures, then tries every
// plausible endpoint around it and saves each raw response to OUT_DIR (uploaded as a workflow artifact), so the
// level of detail can be compared with API-Football. Prints only status + key names. Never prints the key.
// Env: GOAL_API (bearer), TEAM (substring of a team name), DATE (YYYY-MM-DD, optional), MAX_CALLS, OUT_DIR.
import { mkdirSync, writeFileSync } from 'node:fs';

const KEY = process.env.GOAL_API;
const TEAM = String(process.env.TEAM || '').toLowerCase();
const PATHS = String(process.env.PATHS || '').split('\n').map((x) => x.trim()).filter(Boolean);
if (!KEY || (!TEAM && !PATHS.length)) { console.error('Need GOAL_API and TEAM or PATHS.'); process.exit(1); }
const BASE = 'https://api.goal-api.com/v1';
const OUT = process.env.OUT_DIR || 'goal-out';
const MAX = Number(process.env.MAX_CALLS) || 40;
mkdirSync(OUT, { recursive: true });
let calls = 0;

async function get(path, label) {
  if (calls >= MAX) { console.log(`(cap ${MAX}) skip ${path}`); return null; }
  calls++;
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  const left = res.headers.get('x-ratelimit-remaining');
  const d = json && json.data;
  const shape = Array.isArray(d) ? `array[${d.length}] of {${Object.keys(d[0] || {}).join(',')}}`
    : d && typeof d === 'object' ? `{${Object.keys(d).map((k) => k + (Array.isArray(d[k]) ? `[${d[k].length}]` : '')).join(',')}}`
    : json ? `{${Object.keys(json).join(',')}}` : text.slice(0, 120);
  console.log(`${res.status} ${path}  (daily left ${left})\n    ${shape.slice(0, 700)}`);
  writeFileSync(`${OUT}/${label.replace(/[^a-z0-9_-]/gi, '_')}.json`, text);
  return res.ok ? json : null;
}

const names = (f) => `${f.homeTeamName} ${f.awayTeamName}`.toLowerCase();
const find = (j) => ((j && Array.isArray(j.data)) ? j.data : []).find((f) => names(f).includes(TEAM));

const extra = async () => {
  for (const [i, p] of PATHS.entries()) await get(p, `path_${i}_${p.split('?')[0].split('/').slice(1, 3).join('_')}`);
};

async function main() {
  if (!TEAM) { await extra(); console.log(`${calls} call(s) used.`); return; }
  let f = find(await get('/fixtures/live', 'live'));
  if (!f && process.env.DATE) f = find(await get(`/fixtures?date=${process.env.DATE}&limit=500`, 'dated'));
  if (!f) { console.log('match not found'); return; }
  console.log(`\nFOUND ${f.id}: ${f.homeTeamName} ${f.homeTeamScore}-${f.awayTeamScore} ${f.awayTeamName} ${f.matchStatus} ${f.matchMinute} ref=${f.matchReferee}\n`);
  const id = f.id;
  await get(`/fixtures/${id}`, 'fixture');
  for (const sub of ['lineups', 'events', 'statistics', 'stats', 'commentary', 'timeline', 'incidents', 'odds', 'h2h', 'headtohead', 'standings', 'predictions', 'players', 'referee', 'officials', 'videos', 'highlights', 'form', 'injuries', 'missing', 'substitutions', 'cards', 'goals', 'teams']) {
    await get(`/fixtures/${id}/${sub}`, `fixture_${sub}`);
  }
  for (const [side, tid] of [['home', f.homeTeamId], ['away', f.awayTeamId]]) {
    await get(`/teams/${tid}`, `team_${side}`);
    await get(`/teams/${tid}/squad`, `team_${side}_squad`);
    await get(`/teams/${tid}/players`, `team_${side}_players`);
    await get(`/teams/${tid}/fixtures?limit=5`, `team_${side}_fixtures`);
    await get(`/teams/${tid}/results?limit=5`, `team_${side}_results`);
    await get(`/teams/${tid}/statistics`, `team_${side}_statistics`);
  }
  await get(`/leagues/${f.leagueId}/standings`, 'league_standings');
  await get(`/leagues/${f.leagueId}/top-scorers`, 'league_topscorers');
  await extra();
  console.log(`\n${calls} call(s) used.`);
}
main().catch((e) => { console.error(e); process.exit(1); });
