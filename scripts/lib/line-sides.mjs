// Which side of its line does each player of a predicted eleven play on?
//
// The predicted eleven carries position labels written by the editorial pass, and it often mirrored a line (Nice,
// 28 Nov 2026: Seidu labelled left centre-back, he plays on the right). The reference is the team's own recent official
// line-ups (form.recent[].lineups.us, newest first): API-Football lists every line from RIGHT to LEFT. The players of a
// line are given the places across it that are closest to where each of them actually stood, match by match. An average
// is not enough: a wing-back who plays on either flank averages to the middle and would be moved inside, pushing a
// central midfielder out to the touchline (Molina and Koné, Roma, 29 Nov 2026).

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
export const LAT = { LWB: -4, LB: -4, LM: -4, LW: -4, LCB: -2, LCM: -2, LF: -2, LST: -2, CB: 0, DM: 0, CM: 0, CAM: 0, ST: 0, RCB: 2, RCM: 2, RF: 2, RST: 2, RB: 4, RWB: 4, RM: 4, RW: 4 };

const lineSizes = (formation) => [1, ...String(formation || '').split('-').map((x) => parseInt(x, 10) || 0).filter(Boolean)];

// "A. Ouzenadji" (match sheet) is "Anis Ouzenadji" (squad): same shirt number or same first initial, and every word of
// the sheet's surname in the full name.
function sameMan(sheet, player) {
  const s = norm(sheet.name).split(' '), p = norm(player.name).split(' ');
  if (!s[0] || !p[0]) return false;
  const surname = s.length > 1 && s[0].length === 1 ? s.slice(1) : [s[s.length - 1]];
  if (!surname.every((w) => p.includes(w))) return false;
  return (sheet.number != null && player.number != null && sheet.number === player.number) || s[0].charAt(0) === p[0].charAt(0);
}

// Where across the pitch the i-th man (from the right) of a line of n stands: 0 = right touchline, 1 = left. A pair is
// two central players, a back four reaches both flanks; "right of a pair" must not count as "right back".
const STEP = { 2: 0.2, 3: 0.28, 4: 0.25, 5: 0.2, 6: 0.17 };
export const across = (i, n) => 0.5 + (i - (n - 1) / 2) * (STEP[n] || 0.15);

// Where he stood in the team's recent line-ups, newest first, older matches weighing less. Lines of one say nothing.
const DECAY = 0.8;
function stood(player, recent) {
  const out = [];
  let age = 0;
  for (const match of recent || []) {
    const xi = match.lineups && match.lineups.us;
    const sizes = lineSizes(match.formation && match.formation.us);
    if (!xi || xi.length !== 11 || sizes.reduce((a, b) => a + b, 0) !== 11) continue;
    let start = 0;
    for (const size of sizes) {
      const i = xi.slice(start, start + size).findIndex((x) => sameMan(x, player));
      if (i >= 0 && size > 1) { out.push({ x: across(i, size), weight: DECAY ** age }); break; }
      start += size;
    }
    age++;
  }
  return out;
}

const orders = (a) => (a.length < 2 ? [a] : a.flatMap((v, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map((rest) => [v, ...rest])));

// Reorders each line of `xi` (GK first, then the lines of `formation`), handing the line's own position labels out again
// from right to left. A line is touched only when every one of its players has at least `min` recent starts and another
// order fits those starts clearly better than the one shown (otherwise the editor's labels stay).
// Returns { xi, changed: [descriptions] }.
export function orderBySide(xi, formation, recent, gain = 0.05, min = 2) {
  const sizes = lineSizes(formation);
  const out = xi.map((p) => ({ ...p }));
  const changed = [];
  if (out.length !== 11 || sizes.reduce((a, b) => a + b, 0) !== 11) return { xi: out, changed };
  let start = 0;
  for (const size of sizes) {
    const line = out.slice(start, start + size);
    const from = start;
    start += size;
    if (size < 2) continue;
    const labels = line.map((p) => String(p.pos || '').toUpperCase());
    if (!labels.every((l) => l in LAT)) continue;      // no labels to hand out: the page keeps the sheet order
    const past = new Map(line.map((p) => [p, stood(p, recent)]));
    if (line.some((p) => past.get(p).length < min)) continue;
    // how far, on average, the man usually stands from the i-th place from the right of this line
    const miss = (p, i) => {
      const o = past.get(p);
      return o.reduce((a, q) => a + q.weight * Math.abs(q.x - across(i, size)), 0) / o.reduce((a, q) => a + q.weight, 0);
    };
    const total = (order) => order.reduce((a, p, i) => a + miss(p, i), 0);
    // how the page shows the line now: right to left = by label rank, highest first
    const shown = line.map((p, i) => ({ p, rank: LAT[labels[i]], i })).sort((a, b) => b.rank - a.rank || b.i - a.i).map((x) => x.p);
    let best = shown, bestTotal = total(shown);
    const now = bestTotal;
    for (const order of orders(shown)) {
      const t = total(order);
      if (t < bestTotal - 1e-9) { best = order; bestTotal = t; }
    }
    if (now - bestTotal <= gain) continue;
    const ranked = [...labels].sort((a, b) => LAT[b] - LAT[a]);                 // right ... left
    // Equivalent places (two central ones) do not change what a man is: he keeps his own label (DM stays DM)
    const pool = [...labels];
    const take = (j) => (j < 0 ? null : pool.splice(j, 1)[0]);
    const given = best.map((p, i) => { const own = String(p.pos).toUpperCase(); return LAT[own] === LAT[ranked[i]] ? take(pool.indexOf(own)) : null; });
    given.forEach((g, i) => { if (!g) given[i] = take(pool.findIndex((l) => LAT[l] === LAT[ranked[i]])); });
    // written back LEFT to right: among equal labels (two DM) the page puts the one listed first on the left
    best.forEach((p, i) => { out[from + (size - 1 - i)] = { ...p, pos: given[i] }; });
    changed.push(shown.map((p) => `${p.name.split(' ').pop()} ${p.pos}`).join(', ') + '  ->  ' + best.map((p, i) => `${p.name.split(' ').pop()} ${given[i]}`).join(', '));
  }
  return { xi: out, changed };
}
