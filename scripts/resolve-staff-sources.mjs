// Deterministic, no AI, no API-Football calls: for each coach / referee the "Build Player Facts" run
// is about to research, find his Wikipedia article and write the text (plus Wikidata's birth date) to
// .staff-sources/<kind>-<key>.txt (not committed). The researcher READS that file instead of searching.
//
// Matching: Wikipedia search ("<name> football manager" / "<name> football referee"); the title must
// share a real word with the name, the intro must describe a manager/coach (or referee), and, when the
// age (or exact birth date) is known, the article's birth year must agree (+-1). Romanian Wikipedia is
// tried when English has nothing.
//
// Env: STAFF = JSON array of {kind, key, name, country, age, birthDate, team}. Requires Node 18+.

import { mkdirSync, writeFileSync } from 'node:fs';
import { getJSON, sleep, findPage } from './lib/wiki-people.mjs';

const OUT = '.staff-sources';
const MAX_TEXT = 14000;

let staff;
try { staff = JSON.parse(process.env.STAFF || '[]'); } catch { staff = []; }
mkdirSync(OUT, { recursive: true });

async function wikidataBlock(qid) {
  if (!qid) return '';
  const j = await getJSON(`https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`);
  const ent = j && j.entities && j.entities[qid];
  if (!ent) return '';
  const born = ent.claims && ent.claims.P569 && ent.claims.P569[0] && ent.claims.P569[0].mainsnak && ent.claims.P569[0].mainsnak.datavalue && ent.claims.P569[0].mainsnak.datavalue.value;
  return born && born.time ? `Wikidata ${qid}:\n- born: ${born.time.slice(1, 11)}` : '';
}

let found = 0;
for (const p of staff) {
  let body;
  try {
    const page = await findPage(p);
    if (!page) {
      body = `NO_WIKIPEDIA_PAGE for ${p.kind} "${p.name}" (${p.team || p.country || '?'}, age ${p.age}). Use at most one web search; if nothing reliable turns up, write the file with funfacts [] and checkedAt.\n`;
    } else {
      found++;
      const wd = await wikidataBlock(page.qid);
      body = [`Source: https://${page.lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`, `Matched: ${page.title} (born ${page.birthYear || '?'}) for ${p.kind} ${p.name}`, wd, '', page.text.slice(0, MAX_TEXT)].join('\n');
    }
  } catch (e) {
    body = `RESOLVER_ERROR for ${p.kind} "${p.name}": ${e.message}. Search the web instead.\n`;
  }
  writeFileSync(`${OUT}/${p.kind}-${p.key}.txt`, body, 'utf8');
  console.log(`${p.kind} ${p.key} ${p.name}: ${body.split('\n')[0].slice(0, 100)}`);
  await sleep(200);
}
console.log(`${found}/${staff.length} matched to an article.`);
