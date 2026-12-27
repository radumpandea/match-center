// Lineups and events of a played match, as the packs store them (form guide and head-to-head).
// Only finished matches are kept: the stored answer is never asked for again, and one taken during the match stayed
// cut at that minute for good (Fulham 2-2 Everton ended at 30').

const FINISHED = new Set(['FT', 'AET', 'PEN']);
export const isFinished = (f) => FINISHED.has(f && f.fixture && f.fixture.status && f.fixture.status.short);

// A team's last and next matches are asked for without a season: API-Football files some cups under another one (the
// Saudi Super Cup of December 2026 is "2027"), and a season filter hid them.
export const lastMatchesQuery = (teamId) => ({ team: teamId, last: 6 });
export const nextMatchesQuery = (teamId) => ({ team: teamId, next: 3 });

// "Goal"/"Card" are capitalised, "subst" is not -- API-Football's own inconsistency; compare lowercased.
// A missed penalty also arrives as a "Goal" event.
export function parseEvent(e) {
  const kind = String(e.type || '').toLowerCase();
  const detail = String(e.detail || '').toLowerCase();
  const minute = e.time && e.time.elapsed != null ? e.time.elapsed : null;
  const teamId = e.team && e.team.id != null ? e.team.id : null;
  const player = (e.player && e.player.name) || null;
  if (/shootout/i.test(String(e.comments || ''))) return null;
  if (kind === 'goal') {
    const type = detail.includes('missed') ? 'missedpen' : detail.includes('own') ? 'owngoal' : 'goal';
    return player ? { minute, teamId, type, player } : null;
  }
  if (kind === 'card') return player ? { minute, teamId, type: detail.includes('red') ? 'red' : 'yellow', player } : null;
  if (kind === 'subst') {
    // API-Football's convention for this event: `player` is who came OFF, `assist` who came ON.
    const playerIn = (e.assist && e.assist.name) || null;
    return player || playerIn ? { minute, teamId, type: 'sub', playerOut: player, playerIn } : null;
  }
  return null;
}

export function parseDetails(lineups, events) {
  const formationByTeam = {};
  const startXIByTeam = {};
  for (const l of lineups || []) {
    if (!l.team || l.team.id == null) continue;
    if (l.formation) formationByTeam[l.team.id] = l.formation;
    startXIByTeam[l.team.id] = (l.startXI || [])
      .map((s) => s.player || {})
      .filter((p) => p.name)
      // grid = "row:column" (row 1 = goalkeeper, columns counted from the team's own left); the tactics page draws from it
      .map((p) => ({ name: p.name, number: p.number != null ? p.number : null, pos: p.pos || null, ...(p.grid ? { grid: p.grid } : {}) }));
  }
  return { formationByTeam, startXIByTeam, events: (events || []).map(parseEvent).filter(Boolean) };
}

// Rewrite one stored result (teams.<side>.form.recent[] or h2h.recent[]) from a finished fixture, when it is that
// match. `rec` is parseDetails() of it. Returns true when the entry changed.
export function refreshEntry(entry, f, rec, isH2H) {
  if (!isFinished(f) || entry.date !== String(f.fixture.date || '').slice(0, 10)) return false;
  const home = f.teams.home, away = f.teams.away, goals = f.goals;
  const before = JSON.stringify(entry);
  let usId, themId;
  if (isH2H) {
    const s = String(entry.score || '');
    if (!s.startsWith(`${home.name} `) || !s.endsWith(` ${away.name}`)) return false;
    [usId, themId] = [home.id, away.id];
    entry.score = `${home.name} ${goals.home}-${goals.away} ${away.name}`;
  } else {
    const atHome = entry.opp === away.name && entry.homeAway !== 'A';
    if (!atHome && !(entry.opp === home.name && entry.homeAway !== 'H')) return false;
    [usId, themId] = atHome ? [home.id, away.id] : [away.id, home.id];
    const us = atHome ? goals.home : goals.away, them = atHome ? goals.away : goals.home;
    entry.score = `${us}-${them}`;
    entry.result = us > them ? 'W' : us < them ? 'L' : 'D';
  }
  const [a, b] = isH2H ? ['home', 'away'] : ['us', 'opp'];
  if (rec.formationByTeam[usId] || rec.formationByTeam[themId]) {
    entry.formation = { [a]: rec.formationByTeam[usId] || null, [b]: rec.formationByTeam[themId] || null };
  }
  if (rec.startXIByTeam[usId] || rec.startXIByTeam[themId]) {
    entry.lineups = { [a]: rec.startXIByTeam[usId] || [], [b]: rec.startXIByTeam[themId] || [] };
  }
  if (rec.events.length) {
    entry.events = rec.events.map((e) => ({
      minute: e.minute, side: e.teamId === usId ? a : b, type: e.type,
      player: e.player || null, playerOut: e.playerOut || null, playerIn: e.playerIn || null,
    }));
  }
  if (f.fixture.referee) entry.referee = f.fixture.referee;
  return JSON.stringify(entry) !== before;
}
