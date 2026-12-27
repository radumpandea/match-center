// Wikipedia / Wikidata lookups for coaches and referees, shared by scripts/resolve-staff-sources.mjs (article text for
// the fun-facts research) and scripts/refresh-referee-profiles.mjs (birth date and place, no AI).
// No API-Football calls. Requires Node 18+.

const UA = { 'User-Agent': 'match-center-staff-facts/1.0 (https://github.com/radumpandea/match-center)' };
const THIS_YEAR = new Date().getFullYear();

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getJSON(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.ok) return await r.json();
      if (r.status !== 429 && r.status < 500) return null;
    } catch { /* retry */ }
    await sleep(800 * (attempt + 1));
  }
  return null;
}

export const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const words = (s) => strip(s).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3);

export function birthYearFrom(text) {
  const m = /\(\s*(?:born|n\.|născut[ăa]?)[^)]*?(\d{4})/i.exec(text || '') || /\bborn[^.]{0,40}?(\d{4})/i.exec(text || '');
  return m ? Number(m[1]) : null;
}

async function search(lang, query) {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=6&srprop=snippet&srsearch=${encodeURIComponent(query)}`;
  const j = await getJSON(url);
  return (j && j.query && j.query.search) || [];
}

export async function article(lang, title) {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=extracts|pageprops&explaintext=1&ppprop=wikibase_item&titles=${encodeURIComponent(title)}`;
  const j = await getJSON(url);
  const pages = j && j.query && j.query.pages;
  const page = pages && Object.values(pages)[0];
  if (!page || page.missing !== undefined) return null;
  return { title: page.title, text: page.extract || '', qid: page.pageprops && page.pageprops.wikibase_item };
}

// p = {kind: 'coach'|'referee', name, team, country, age, birthDate}.
// strict: the title must contain the person's first AND last word (a birth date is a fact read on air: a namesake is a
// wrong answer), instead of any one word.
export async function findPage(p, { strict = false } = {}) {
  let expected = null;
  if (p.birthDate && /^\d{4}/.test(p.birthDate)) expected = Number(p.birthDate.slice(0, 4));
  else if (p.age != null) expected = THIS_YEAR - Number(p.age);
  const mine = words(p.name);
  const parts = String(p.name || '').split(/\s+/).filter(Boolean);
  const names = [p.name];
  if (parts.length > 2) names.push(`${parts[0]} ${parts[parts.length - 1]}`);
  const ends = [strip(parts[0]).replace(/[^a-z0-9]/g, ''), strip(parts[parts.length - 1]).replace(/[^a-z0-9]/g, '')];
  for (const lang of ['en', 'ro']) {
    const role = p.kind === 'referee' ? (lang === 'en' ? 'football referee' : 'arbitru de fotbal') : (lang === 'en' ? 'football manager' : 'antrenor de fotbal');
    const seen = new Set();
    for (const nm of names) {
      for (const q of [`${nm} ${role}`, `${nm} ${p.team || p.country || ''} ${role}`]) {
        for (const hit of await search(lang, q)) {
          if (seen.has(hit.title)) continue;
          seen.add(hit.title);
          const tw = words(hit.title);
          if (!mine.some((w) => tw.includes(w))) continue;
          if (strict && !ends.every((w) => w.length < 3 || tw.includes(w))) continue;
          const art = await article(lang, hit.title);
          if (!art) continue;
          const intro = art.text.slice(0, 800);
          const ok = p.kind === 'referee'
            ? /referee|arbitru|arbitre|schiedsrichter|árbitro/i.test(intro)
            : /manager|coach|antrenor|entraîneur|trainer|allenatore|entrenador/i.test(intro);
          if (!ok) continue;
          const by = birthYearFrom(intro);
          if (expected != null && by != null && Math.abs(by - expected) > 1) continue;
          return { lang, ...art, birthYear: by };
        }
        await sleep(150);
      }
    }
  }
  return null;
}

// A football referee by name straight from Wikidata (the search ranks people with that exact label first, which the
// Wikipedia full-text search does not: it returns season and tournament pages for a referee's name). The label must
// carry the first and last word of the name and the description must say referee, not another sport; two different
// people that fit is "ambiguous" and returns null.
export async function findRefereeEntity(name) {
  const parts = String(name || '').split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const ends = [parts[0], parts[parts.length - 1]].map((w) => strip(w).replace(/[^a-z0-9]/g, ''));
  const hits = [];
  for (const q of [name, `${parts[0]} ${parts[parts.length - 1]}`]) {
    const j = await getJSON(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&type=item&language=en&uselang=en&limit=10&search=${encodeURIComponent(q)}`);
    for (const r of (j && j.search) || []) {
      const lw = words(r.label || '');
      if (!/referee/i.test(r.description || '') || /cricket|rugby|basketball|baseball|hockey|handball|tennis|volleyball|american football/i.test(r.description || '')) continue;
      if (!ends.every((w) => lw.includes(w))) continue;
      if (!hits.some((h) => h.id === r.id)) hits.push({ id: r.id, label: r.label, description: r.description });
    }
    if (hits.length) break;
    await sleep(150);
  }
  return hits.length === 1 ? hits[0] : null;
}

// Wikidata birth date and place of an entity. date is "YYYY-MM-DD" only when Wikidata knows the day (precision 11);
// with only a year, year is set and date is null. place is the label of the birth place, Romanian when it has one.
export async function wikidataBirth(qid) {
  if (!qid) return null;
  const j = await getJSON(`https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`);
  const ent = j && j.entities && j.entities[qid];
  if (!ent || !ent.claims) return null;
  const val = (prop) => {
    const c = (ent.claims[prop] || []).find((x) => x.rank !== 'deprecated' && x.mainsnak && x.mainsnak.datavalue);
    return c ? c.mainsnak.datavalue.value : null;
  };
  const t = val('P569');
  let date = null, year = null;
  if (t && t.time) {
    const m = /^\+?(\d{4})-(\d{2})-(\d{2})/.exec(t.time);
    if (m) { year = Number(m[1]); if (t.precision >= 11 && m[2] !== '00' && m[3] !== '00') date = `${m[1]}-${m[2]}-${m[3]}`; }
  }
  let place = null;
  const pl = val('P19');
  if (pl && pl.id) {
    const lj = await getJSON(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=ro|en&ids=${pl.id}`);
    const labels = lj && lj.entities && lj.entities[pl.id] && lj.entities[pl.id].labels;
    place = (labels && ((labels.ro && labels.ro.value) || (labels.en && labels.en.value))) || null;
  }
  if (year == null && !place) return null;
  return { date, year, place };
}

// whole years between an ISO birth date and an ISO "today"
export function ageOn(birthDate, today) {
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate || ''), n = /^(\d{4})-(\d{2})-(\d{2})/.exec(today || '');
  if (!b || !n) return null;
  let age = Number(n[1]) - Number(b[1]);
  if (Number(n[2]) < Number(b[2]) || (Number(n[2]) === Number(b[2]) && Number(n[3]) < Number(b[3]))) age--;
  return age >= 0 && age < 120 ? age : null;
}

// The raw wikitext of an English Wikipedia article (the infobox is not part of the plain-text extract).
export async function wikitext(title) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=revisions&rvprop=content&rvslots=main&titles=${encodeURIComponent(title)}`;
  const j = await getJSON(url);
  const page = j && j.query && j.query.pages && j.query.pages[0];
  return (page && page.revisions && page.revisions[0].slots.main.content) || null;
}
