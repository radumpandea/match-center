// Is a player of this club here on loan? Read from the provider's transfer record (transfers?team=), never guessed.
//
// A player is on loan at the club only when his LATEST recorded move is a loan INTO this club, dated in the current
// season. Anything later (permanent move, return from loan, a move elsewhere) or two records of different kinds on
// that day means "not claimed". A loan from an earlier season is not claimed either: the provider often never records
// that it became permanent. Missing a loan is better than announcing one that is over.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isLoanType = (type) => /loan/i.test(String(type || '')) && !/back|return|end of/i.test(String(type || ''));

// rows: the API response [{ player: { id }, transfers: [{ date, type, teams: { in, out } }] }]
// -> { "<playerId>": { from: "Parent club" | null, since: "YYYY-MM-DD" } }
export function currentLoans(rows, teamId, seasonStart, today) {
  const moves = new Map();
  for (const row of rows || []) {
    const id = row && row.player && row.player.id;
    if (!id) continue;
    if (!moves.has(id)) moves.set(id, []);
    moves.get(id).push(...(row.transfers || []).filter((t) => t && DATE.test(String(t.date)) && t.date <= today && t.teams));
  }
  const out = {};
  for (const [id, list] of moves) {
    if (!list.length) continue;
    const latest = list.reduce((a, t) => (t.date > a ? t.date : a), '');
    if (latest < seasonStart) continue;
    const day = list.filter((t) => t.date === latest);
    if (!day.every((t) => isLoanType(t.type) && t.teams.in && t.teams.in.id === teamId && (!t.teams.out || t.teams.out.id !== teamId))) continue;
    out[id] = { from: (day[0].teams.out && day[0].teams.out.name) || null, since: latest };
  }
  return out;
}

// Writes the result onto squad[].loan. Only entries this step wrote (source "api") are changed or removed: a loan an
// editor verified from another source stays.
export function applyLoanList(squad, loans) {
  let changed = false;
  for (const p of squad || []) {
    if (p.loan && p.loan.source !== 'api') continue;
    const want = p.apiId != null && loans[p.apiId] ? { ...loans[p.apiId], source: 'api' } : null;
    if (!want) {
      if (p.loan !== undefined) { delete p.loan; changed = true; }
    } else if (!p.loan || p.loan.from !== want.from || p.loan.since !== want.since) {
      p.loan = want; changed = true;
    }
  }
  return changed;
}

// National-team packs: the club is not a side of the match, so the loan comes from the career string the prefetch
// builds from the same transfer record: "<current club> (2026–prezent, împrumut)".
export function loanFromCareer(career, clubName, seasonYear) {
  return String(career || '').split(' · ').some((part) => {
    const m = /^(.*?)\s*\((\d{4})[–-]prezent, împrumut\)$/.exec(part.trim());
    return !!m && m[1] === clubName && +m[2] >= seasonYear;
  });
}
