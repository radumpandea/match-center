// What a saved players/teams answer says about the national team a squad player represents, written onto the player.
// A saved answer is used even when it is waiting to be looked up again (an older NAT_V): the lookups are capped per
// run, and skipping the answer meanwhile showed Magri as French although Cameroon was already on record. If the newer
// lookup disagrees, `natWas` takes the old value back out.
// Returns true when the player changed. Fill-only: an editor's natTeam is never overwritten.
export function applyNatAnswer(p, entry) {
  if (!entry) return false;
  let touched = false;
  if (entry.natWas && entry.natWas !== entry.natTeam && p.natTeam === entry.natWas) { p.natTeam = null; touched = true; }
  if (!p.natTeam && entry.natTeam && entry.natTeam !== p.nat) { p.natTeam = entry.natTeam; touched = true; }
  return touched;
}
