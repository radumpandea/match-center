// Which side of its line does each player of a predicted eleven play on?
//
// The predicted eleven carries position labels written by the editorial pass, and it often mirrored a line (Nice,
// 28 Nov 2026: Seidu labelled left centre-back, he plays on the right). The reference is the team's own recent official
// line-ups (form.recent[].lineups.us): API-Football lists every line from RIGHT to LEFT. A player's side is the average
// of his place in his line there (0 = far right, 1 = far left).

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

// Average place of a player over the team's recent line-ups, or null with fewer than `min` starts in a line of two or
// more (one match can be an exception: a switch of flank, a reshuffle).
export function sideScore(player, recent, min = 2) {
  let sum = 0, n = 0;
  for (const match of recent || []) {
    const xi = match.lineups && match.lineups.us;
    const sizes = lineSizes(match.formation && match.formation.us);
    if (!xi || xi.length !== 11 || sizes.reduce((a, b) => a + b, 0) !== 11) continue;
    let start = 0;
    for (const size of sizes) {
      const i = xi.slice(start, start + size).findIndex((x) => sameMan(x, player));
      if (i >= 0 && size > 1) { sum += across(i, size); n++; break; }
      start += size;
    }
  }
  return n >= min ? sum / n : null;
}

// Reorders each line of `xi` (GK first, then the lines of `formation`) right to left by the players' side, handing the
// line's own position labels out again from right to left. A line is touched only when every one of its players has a
// side and the sides are clearly apart (otherwise the editor's labels stay). Returns { xi, changed: [descriptions] }.
export function orderBySide(xi, formation, recent, gap = 0.12) {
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
    const scored = line.map((p) => ({ p, s: sideScore(p, recent) }));
    if (scored.some((x) => x.s == null)) continue;
    // how the page shows the line now: right to left = by label rank, highest first
    const shown = line.map((p, i) => ({ p, rank: LAT[labels[i]], i })).sort((a, b) => b.rank - a.rank || b.i - a.i).map((x) => x.p);
    const scoreOf = new Map(scored.map((x) => [x.p, x.s]));
    const wrong = shown.some((p, i) => shown.slice(i + 1).some((q) => scoreOf.get(p) - scoreOf.get(q) > gap));
    if (!wrong) continue;
    const ranked = [...labels].sort((a, b) => LAT[b] - LAT[a]);                 // right ... left
    const order = [...shown].sort((a, b) => { const d = scoreOf.get(a) - scoreOf.get(b); return Math.abs(d) > gap ? d : 0; });
    // written back LEFT to right: among equal labels (two DM) the page puts the one listed first on the left
    const n = order.length;
    order.forEach((p, i) => { out[from + (n - 1 - i)] = { ...p, pos: ranked[i] }; });
    changed.push(shown.map((p) => `${p.name.split(' ').pop()} ${p.pos}`).join(', ') + '  ->  ' + order.map((p, i) => `${p.name.split(' ').pop()} ${ranked[i]}`).join(', '));
  }
  return { xi: out, changed };
}
