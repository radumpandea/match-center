// Which of the provider's statistic rows is a player's "this season" at the match's club?
//
// players?season= returns one row per club and competition. Only rows of THIS club count: a new signing who has not
// played here yet has no numbers, and another club's are never shown in their place (Ansah, Hull, 29 Nov 2026: his
// one Union Berlin match appeared as a Hull appearance on the day of his debut). In a league match only that league
// counts; in a cup or national-team match without a row for it, the club's busiest competition stands in.
const LEAGUES = new Set([39, 61, 140, 135, 78, 79, 283, 284, 94]);

export function statRowFor(statistics, leagueId, teamId) {
  const mine = (Array.isArray(statistics) ? statistics : []).filter((s) => s && s.team && s.team.id === teamId);
  const exact = mine.find((s) => s.league && s.league.id === leagueId);
  if (exact || LEAGUES.has(leagueId)) return exact || null;
  const minutes = (s) => (s.games && s.games.minutes) || 0;
  return mine.sort((a, b) => minutes(b) - minutes(a))[0] || null;
}

// Whether the numbers really are from this competition (a cup match may get the club's busiest one instead).
export const sameCompetition = (row, leagueId) => !!(row && row.league && leagueId != null && row.league.id === leagueId);

// Numbers fetched on or before the day of the last result may not include it.
export const resultSinceFetch = (fetchedAt, lastPlayed) => !!(fetchedAt && lastPlayed && lastPlayed >= fetchedAt);

// The day of the team's last result, from the guide and from any "next" fixture whose day has passed.
export function lastPlayedDate(form, today) {
  const past = [...(form?.recent || []), ...(form?.next || [])].map((m) => m && m.date).filter((d) => d && d < today);
  return past.sort().pop();
}

// From kickoff on, a pack keeps the numbers it had: the page adds today's goals on top of them.
export const kickedOff = (kickoff, now) => { const at = Date.parse(kickoff); return !Number.isNaN(at) && at <= now; };

// Copies a freshly fetched squad's numbers onto a pack's player. No numbers there means none for this club: the old
// value is removed, but only when the fetch evidently worked (somebody in the squad has numbers).
export function takeStats(player, fresh, fetched) {
  const next = fresh.stats || null;
  if (!next && (!fetched || !player.stats)) return false;
  if (JSON.stringify(next) === JSON.stringify(player.stats)) return false;
  player.stats = next;
  return true;
}
