// A postponed match leaves fixtures.json and comes back weeks later as a new entry, while its pack is still on disk:
// the list then showed no pack and no "Cere Premium" button, and the pack kept the old date
// (Rayo Vallecano - Athletic Club, moved from 10 October to 9 December).

const when = (k) => Date.parse(k);

// fixtures.json entry: a finished pack (no `partial`) makes it ready. The premium tag comes back only when the pack
// was built for this date: after a move, an old deep pack is out of date and must stay requestable.
export function flagsFromPack(entry, pack) {
  if (!pack || pack.partial) return entry;
  entry.ready = true;
  if (!entry.researchDepth && pack.researchDepth && when(pack.kickoff) === when(entry.kickoff)) entry.researchDepth = pack.researchDepth;
  return entry;
}

// The pack follows the programme's kickoff; a forecast made for the old time goes. Returns true when changed.
export function syncKickoff(doc, fixture) {
  if (Number.isNaN(when(fixture.kickoff)) || when(doc.kickoff) === when(fixture.kickoff)) return false;
  doc.kickoff = fixture.kickoff;
  if (doc.venue) delete doc.venue.weather;
  return true;
}
