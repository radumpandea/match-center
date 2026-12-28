// When the confirmed-lineups job has something to do. One rule for both sides: the Edge Function lineups-tick, which
// starts the job on time (GitHub runs its own */10 schedule hours late), and scripts/fetch-confirmed-lineups.mjs.
// Plain ES module with no dependencies (Deno and Node 18+).

export const LINEUP_WINDOW_MINUTES = 40;
export const GRACE_MINUTES = 15;   // keep trying a little past kickoff in case it is late

export function minutesToKickoff(f, now) {
  if (!f.kickoff || f.kickoff === 'n/d') return null;
  const ko = new Date(f.kickoff).getTime();
  return Number.isNaN(ko) ? null : (ko - now) / 60000;
}

export function dueFixtures(fixtures, now) {
  return (fixtures || []).filter((f) => {
    if (!f.eventId) return false;
    const mins = minutesToKickoff(f, now);
    return mins !== null && mins <= LINEUP_WINDOW_MINUTES && mins >= -GRACE_MINUTES;
  });
}

export function missingLineup(doc) {
  if (!doc || !doc.teams || !doc.teams.home || !doc.teams.away) return false;
  return ['home', 'away'].some((s) => !doc.teams[s].confirmedXI || !doc.teams[s].confirmedXI.length);
}

// getJSON(path) reads a published file of the site (null when it cannot), dispatch(slugs) starts the job.
export async function lineupsTick({ now, getJSON, dispatch }) {
  const fixtures = await getJSON('data/fixtures.json');
  if (!Array.isArray(fixtures)) throw new Error('fixtures list not readable');
  const due = dueFixtures(fixtures, now);
  const missing = [];
  for (const f of due) if (missingLineup(await getJSON(`data/matches/${f.slug}.json`))) missing.push(f.slug);
  return { due: due.length, missing, dispatch: missing.length ? await dispatch(missing) : null };
}
