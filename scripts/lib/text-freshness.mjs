// Written text (storyOfTheMatch, team stories, research notes) is frozen when the premium pack is built; the figures
// next to it are refreshed every day. England plays twice a week, so a text can be one round behind by kickoff: on
// 30 Dec 2026 it said Forest were unbeaten in five, three days after they had lost 0-2. Rule: once a team has played
// since the text was written, every claim that a match can change is removed and replaced by lines computed from the
// current data. A missing line is better than a wrong one on air. Pure functions, no network.

const NOTE = 'Textele au fost scrise înaintea ultimei etape: frazele despre formă, clasament și absențe au fost scoase, iar cifrele de mai jos sunt calculate din datele de azi.';

// claims that the next match can turn false
const VOLATILE = /neînvin|fără (înfrângere|victorie|gol)|la rând|consecutiv|ultim(a|ul|ele|ii)\b|locul \d|\d+ (de )?(etape|meciuri|puncte)|golaveraj|marcator|pase decisive|\bxG|\b\d+-\d+-\d+\b|în acest (sezon|start)|indisponibil|suspendat|suspendare|revine|urmează|joacă |cartonaș/i;
const KEEP = /^Cap la cap|duel/i;   // head to head does not move with a league round
const volatile = (s) => VOLATILE.test(s) && !KEEP.test(s);

const SIDES = ['home', 'away'];
const league = (doc, t) => ((t.form && t.form.recent) || []).filter((r) => r.comp === (doc.competition && doc.competition.name));
const dm = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

export function storySeeds(doc) {
  const out = [];
  for (const side of SIDES) {
    const t = doc.teams[side], nm = t.name, f = t.form || {}, tb = f.table || {};
    if (tb.points != null && tb.played) out.push(`${nm} — locul ${f.position ?? '?'} după ${tb.played} etape, ${tb.points} puncte, golaveraj ${tb.gf}-${tb.ga}.`);
    const games = league(doc, t);
    const last = games[0];
    if (last && last.score) out.push(`${nm}: ultimul meci de campionat ${last.score} ${last.homeAway === 'H' ? 'acasă, cu' : 'în deplasare, la'} ${last.opp} (${dm(last.date)}).`);
    const rec = games.map((r) => r.result).filter(Boolean);
    let same = 1;
    while (same < rec.length && rec[same] === rec[0]) same++;
    let unbeaten = 0;
    while (unbeaten < rec.length && rec[unbeaten] !== 'L') unbeaten++;
    if (rec.length && same >= 3) out.push(`${nm} vine după ${same} ${{ W: 'victorii', D: 'egaluri', L: 'înfrângeri' }[rec[0]]} la rând în campionat.`);
    else if (unbeaten >= 3) out.push(`${nm} — ${unbeaten} meciuri de campionat fără înfrângere.`);
    if (f.homeAway) out.push(`${nm}: ${f.homeAway} (victorii-egaluri-înfrângeri).`);
    const top = (t.squad || []).filter((p) => p.stats && p.stats.goals >= 2).sort((a, b) => b.stats.goals - a.stats.goals)[0];
    if (top) out.push(`${top.name} e cel mai bun marcator al echipei ${nm}, cu ${top.stats.goals} goluri.`);
  }
  if (doc.h2h && doc.h2h.summary) out.push(doc.h2h.summary);
  return out;
}

const texts = (doc) => [...(doc.storyOfTheMatch || []), ...SIDES.flatMap((s) => (doc.teams[s].stories || []).flatMap((x) => x.bullets || []))];

// how many league matches the text speaks of; only a count just behind the table counts, so that history does not
function countInText(doc, side, played) {
  const t = doc.teams[side];
  const own = [...(doc.storyOfTheMatch || []).filter((s) => s.includes(t.name)), ...(t.stories || []).flatMap((x) => x.bullets || [])];
  const found = own.flatMap((s) => [...s.matchAll(/(?:după|din|în) (\d+) etape/g)].map((m) => +m[1])).filter((k) => k <= played && k >= played - 3);
  return found.length ? Math.min(...found) : null;
}

// -> true when the pack was changed (text cleaned, or only stamped with what it was written from)
export function refreshStaleText(doc, today) {
  if (!doc.teams || !doc.teams.home || !doc.teams.away || !texts(doc).length) return false;
  const played = {};
  for (const s of SIDES) played[s] = (doc.teams[s].form && doc.teams[s].form.table && doc.teams[s].form.table.played) || null;
  if (!played.home && !played.away) return false;

  const stale = SIDES.some((s) => {
    if (!played[s]) return false;
    const asOf = countInText(doc, s, played[s]) ?? (doc.textAsOf && doc.textAsOf.played && doc.textAsOf.played[s]);
    return asOf != null && asOf < played[s];
  });
  if (!stale) {
    if (doc.textAsOf) return false;
    doc.textAsOf = { at: today, played };
    return true;
  }

  const keep = (s) => s !== NOTE && !volatile(s);
  doc.storyOfTheMatch = [NOTE, ...storySeeds(doc), ...(doc.storyOfTheMatch || []).filter((s) => keep(s) && !(doc.h2h && s === doc.h2h.summary))];
  for (const s of SIDES) {
    const t = doc.teams[s];
    if (t.stories) t.stories = t.stories.map((x) => ({ ...x, bullets: (x.bullets || []).filter(keep) })).filter((x) => x.bullets.length);
  }
  if (doc.commentatorResearch) doc.commentatorResearch = doc.commentatorResearch.filter((r) => keep(r.fact || '') && keep(r.topic || ''));
  doc.textAsOf = { at: today, played };
  return true;
}
