#!/usr/bin/env node
// Deterministic, no AI, no API calls: the Romanian players who have a match at a club outside Romania, with what the
// home page needs for a short presentation, written to docs/data/romanians.json. Everything comes from files that are
// already there: the fixture list, the match packs, docs/data/seasons/ and docs/data/players/. Nothing is inferred:
// a line with no source is left out. Run by .github/workflows/romanians.yml after every job that changes those files.
//
//   [TODAY=YYYY-MM-DD] node scripts/build-romanians.mjs
// Requires Node 18+.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = 'docs/data/romanians.json';
// the leagues where a pack's squad numbers are certainly that league's (scripts/lib/season-stats.mjs)
const LEAGUES = new Set([39, 61, 140, 135, 78, 79, 283, 284, 94]);
const MAX_FACTS = 2;

export const bucharestDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });
const seasonOf = (day) => { const [y, m] = day.split('-').map(Number); return m >= 7 ? y : y - 1; };

// Plays for Romania, or is Romanian and plays for no other national team that we know of.
export const isRomanian = (p) => (p.natTeam ? p.natTeam === 'ROU' : p.nat === 'ROU');

// Ids of the clubs of Romanian competitions, from the fixture list.
export function romanianClubs(fixtures) {
  const ids = new Set();
  for (const f of fixtures) {
    if (f.country !== 'RO') continue;
    if (f.homeId != null) ids.add(f.homeId);
    if (f.awayId != null) ids.add(f.awayId);
  }
  return ids;
}

// A side is Romanian by its id, or (a cup opponent, the national team) because most of its squad is.
export function isRomanianSide(team, teamId, clubs) {
  if (clubs.has(teamId)) return true;
  const squad = (team && team.squad) || [];
  return squad.length > 0 && squad.filter((p) => p.nat === 'ROU').length * 2 > squad.length;
}

const listed = (list, p) => (list || []).some((x) => x && x.apiId === p.apiId);

export function statusOf(team, p) {
  if ((team.confirmedXI || []).length) {
    if (listed(team.confirmedXI, p)) return 'xi';
    if (listed(team.substitutes, p)) return 'bench';
    return (team.substitutes || []).length ? 'notInSquad' : 'notStarting';
  }
  if (p.status === 'out' || p.status === 'suspended') return p.status;
  if (p.status === 'doubt') return 'doubt';
  return listed(team.predictedXI, p) ? 'expected' : 'squad';
}

function ageOn(birthDate, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate || '')) return null;
  return Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4)) - (day.slice(5) < birthDate.slice(5) ? 1 : 0);
}

const line = (competition, s) => ({ competition, apps: s.apps, goals: s.goals || 0, assists: s.assists || 0, minutes: s.minutes || 0 });

// This season at this club, per competition. Without the imported record, the pack's numbers are used only in a league
// match, the one case where it is certain which competition they belong to.
export function seasonLines(record, teamId, fixture, p) {
  const year = String(seasonOf(fixture.date));
  const rows = ((record && record.seasons && record.seasons[year]) || [])
    .filter((r) => r.teamId === teamId && r.apps > 0)
    .sort((a, b) => (b.minutes || 0) - (a.minutes || 0))
    .slice(0, 3)
    .map((r) => line(r.league, r));
  if (rows.length) {
    const at = (record.fetched && record.fetched[year]) || record.updatedAt || null;
    return { rows, asOf: at ? bucharestDay(new Date(at)) : null };
  }
  if (LEAGUES.has(fixture.leagueId) && p.stats && p.stats.apps > 0) return { rows: [line(fixture.comp, p.stats)], asOf: null };
  return { rows: [], asOf: null };
}

// Up to two of the checked facts: the one about this club, the one about the national team, else the first ones.
export function pickFacts(file, teamName) {
  if (!file || !(file.rev >= 2)) return [];
  const facts = (file.funfacts || []).filter((x) => typeof x === 'string' && x.trim());
  const club = facts.find((x) => teamName && x.includes(teamName));
  const national = facts.find((x) => /naționa|selecți/i.test(x) && x !== club);
  const chosen = [club, national].filter(Boolean);
  for (const x of facts) if (chosen.length < MAX_FACTS && !chosen.includes(x)) chosen.push(x);
  return chosen.slice(0, MAX_FACTS);
}

export function buildRomanians({ fixtures, today, readPack, readSeasons, readFacts }) {
  const clubs = romanianClubs(fixtures);
  const out = [];
  for (const f of fixtures) {
    if (!f.date || f.date < today) continue;
    const doc = readPack(f.slug);
    if (!doc || !doc.teams) continue;
    for (const side of ['home', 'away']) {
      const team = doc.teams[side];
      const teamId = f[side + 'Id'];
      if (!team || isRomanianSide(team, teamId, clubs)) continue;
      for (const p of team.squad || []) {
        if (p.apiId == null || !isRomanian(p)) continue;
        const season = seasonLines(readSeasons(p.apiId), teamId, f, p);
        out.push({
          date: f.date, ko: f.ko || null, comp: f.comp, slug: f.slug, home: f.home, away: f.away,
          team: f[side], apiId: p.apiId, name: p.name, photo: p.photo || null, number: p.number ?? null,
          role: p.role || null, age: ageOn(p.birthDate, f.date), status: statusOf(team, p), statusNote: p.statusNote || null,
          career: typeof p.career === 'string' && p.career !== 'n/d' ? p.career : null,
          season: season.rows, asOf: season.asOf, facts: pickFacts(readFacts(p.apiId), f[side]),
        });
      }
    }
  }
  return out.sort((a, b) => (a.date + (a.ko || '') + a.name).localeCompare(b.date + (b.ko || '') + b.name));
}

function main() {
  const read = (path) => { try { return JSON.parse(readFileSync(ROOT + path, 'utf8')); } catch { return null; } };
  const players = buildRomanians({
    fixtures: read('docs/data/fixtures.json') || [],
    today: process.env.TODAY || bucharestDay(),
    readPack: (slug) => read(`docs/data/matches/${slug}.json`),
    readSeasons: (id) => read(`docs/data/seasons/${id}.json`),
    readFacts: (id) => read(`docs/data/players/${id}.json`),
  });
  writeFileSync(ROOT + OUT, JSON.stringify(players, null, 1) + '\n');   // no timestamp: unchanged data, no commit
  console.log(`${players.length} appearance(s) of Romanians abroad written to ${OUT}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
