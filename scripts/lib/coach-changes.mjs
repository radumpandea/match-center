// Head coach changes API-Football has not caught up with (it kept Haise at Rennes a month after the sacking). Each
// entry of docs/data/coach-changes.json names the men it replaces, so it stops acting by itself once the API gives
// anyone else. Pure function, no network.

// -> true when the pack was changed
export function applyCoachChanges(doc, changes, factsFor = () => []) {
  let touched = false;
  for (const side of ['home', 'away']) {
    const team = doc.teams && doc.teams[side];
    const old = team && team.coach;
    if (!old) continue;
    const change = (changes || []).find((c) => c.team === team.name && c.replaces.includes(old.apiId)
      && Date.parse(doc.kickoff) >= Date.parse(c.since));
    if (!change) continue;
    const coach = structuredClone(change.coach);
    const facts = coach.apiId != null ? factsFor(coach.apiId) : [];
    if (facts && facts.length) coach.funfacts = facts.slice();
    team.coach = coach;
    if (change.assistants) {
      if (change.assistants.length) team.assistants = structuredClone(change.assistants);
      else delete team.assistants;
    }
    touched = true;
  }
  return touched;
}

const nameWords = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 1);

// true when the API's record is about the man the pack names, so that its photo, birth date and trophies may be copied.
export function samePerson(packCoach, apiCoach) {
  if (!packCoach || !apiCoach || apiCoach.apiId == null) return false;
  if (packCoach.apiId != null) return packCoach.apiId === apiCoach.apiId;
  const a = nameWords(packCoach.name), b = nameWords(apiCoach.name);
  return a.length > 0 && b.length > 0 && a[a.length - 1] === b[b.length - 1];
}
