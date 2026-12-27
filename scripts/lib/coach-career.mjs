// A coach's full managerial career from the infobox of his English Wikipedia article. API-Football often holds two
// records for one man, and the one used for his current club carries only that job (Postecoglou at Al-Nassr,
// 27 Dec 2026). Pure functions, no network: scripts/refresh-coach-careers.mjs does the fetching.

import { nameScore } from '../../supabase/functions/_shared/espn-lineups.mjs';

// words shared by different clubs: a match on one of these alone says nothing
const GENERIC = /\b(al|el|real|manchester|athletic|atletico|sporting|dinamo|dynamo|united|city)\b/gi;
const bare = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(GENERIC, ' ');

export function sameTeam(a, b) {
  const s = nameScore(a, b);
  return s === 1 || (s >= 0.5 && nameScore(bare(a), bare(b)) > 0);
}

const noRefs = (w) => String(w || '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<ref[^>]*\/>/gi, '')
  .replace(/<ref[\s\S]*?<\/ref>/gi, '')
  .replace(/\{\{\s*(?:nowrap|nobr)\s*\|((?:\[\[[^\]]*\]\]|[^{}])*)\}\}/gi, '$1');

const PARAM = /\|\s*manager_?(years|clubs)(\d+)\s*=((?:\[\[[^\]]*\]\]|\{\{[^{}]*\}\}|[^|\n}])*)/gi;

// -> [{ club, target, start, end (null while he is there), role: null|'interimar'|'antrenor secund' }], in page order
export function parseManagerCareer(wikitext) {
  const rows = new Map();
  for (const m of noRefs(wikitext).matchAll(PARAM)) {
    const i = Number(m[2]);
    if (!rows.has(i)) rows.set(i, {});
    rows.get(i)[m[1].toLowerCase()] = m[3].trim();
  }
  const out = [];
  for (const i of [...rows.keys()].sort((a, b) => a - b)) {
    const { years: y, clubs: c } = rows.get(i);
    if (!y || !c) continue;
    const link = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(c);
    const plain = c.replace(/\{\{[^{}]*\}\}/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''?/g, '');
    const club = (link ? link[2] || link[1] : plain.replace(/\(.*?\)/g, '')).trim();
    const when = y.replace(/\{\{[^{}]*\}\}/g, ' ');
    const nums = when.match(/(?:19|20)\d{2}/g);
    if (!club || !nums) continue;
    const open = /[–—-]\s*(?:present|prezent)?\s*$/i.test(when.trim()) || /present/i.test(when);
    out.push({
      club,
      target: link ? link[1].trim() : club,
      start: Number(nums[0]),
      end: open ? null : Number(nums[nums.length - 1]),
      role: /interim|caretaker/i.test(plain) ? 'interimar' : /assistant/i.test(plain) ? 'antrenor secund' : null,
    });
  }
  return out;
}

// youth and reserve sides: Wikipedia's infobox often lists only senior jobs
const YOUTH = /\b(U-?\d\d|II|B|Youth|Primavera|Juniores|Juvenil|Reserves)\b/i;

const startOf = (period) => Number((/\d{4}/.exec(period || '') || [0])[0]);
const periodOf = (r) => (r.end == null ? `${r.start}–prezent` : r.start === r.end ? String(r.start) : `${r.start}–${r.end}`);

// Youth and reserve spells the pack already had are kept too.
// The career rows for a pack, newest first, or null when Wikipedia does not have him at `teamName` now (a namesake or
// a page not updated yet). Notes written by hand are never lost: they move to the matching spell, rows Wikipedia does
// not list stay, and a noted career at least as long as Wikipedia's is kept as it is.
export function careerForPack(entries, teamName, existing = []) {
  if (!entries.some((r) => r.end == null && (sameTeam(teamName, r.club) || sameTeam(teamName, r.target)))) return null;
  const noted = (existing || []).filter((r) => r.note);
  if (noted.length && existing.length >= entries.length) return existing;
  const used = new Set();
  const rows = entries.map((r) => {
    const own = noted.find((x) => !used.has(x) && Math.abs(startOf(x.period) - r.start) <= 1
      && (sameTeam(x.club, r.club) || sameTeam(x.club, r.target)));
    if (own) used.add(own);
    return { club: r.club, period: periodOf(r), note: own ? own.note : r.role };
  });
  const listed = (x) => rows.some((r) => YOUTH.test(r.club) && startOf(r.period) === startOf(x.period) && sameTeam(x.club, r.club));
  const rest = (existing || []).filter((x) => !used.has(x) && (x.note || (YOUTH.test(x.club) && !listed(x))))
    .map((x) => ({ club: x.club, period: x.period, note: x.note || null }));
  const openFirst = (p) => (/prezent/.test(p) ? 1 : 0);
  return [...rows, ...rest].sort((a, b) => startOf(b.period) - startOf(a.period) || openFirst(b.period) - openFirst(a.period));
}
