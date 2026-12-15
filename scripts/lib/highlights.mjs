// Official YouTube highlights for the matches in a team's form guide.
//
// The league channels publish one video per match whose title carries both team names AND the score
// ("Rapid București vs UTA Arad 2 - 2 | REZUMAT", "OLYMPIQUE LYONNAIS - OLYMPIQUE DE MARSEILLE (1-2) | Week 14 ...").
// A form-guide entry is linked to a video only when ALL of these hold: same competition, same two teams
// (name similarity, see sim()), same score in the same orientation, and the video was published within a few
// days of the match. Anything less is left unlinked: a wrong highlight is worse than none.

export const CHANNELS = [
  {
    key: 'superliga', name: 'Superliga România', url: 'https://www.youtube.com/@SuperligaRomaniei',
    channelId: 'UCjHsFM0xGU-TyNCNWYc_SAw', comps: ['Liga I'], pages: 8,
    // only the match summary, not the per-goal clips ("Gol X vs Y - Etapa 19")
    accept: (title) => /\|\s*REZUMAT\s*$/i.test(title.trim()) || /\|\s*REZUMAT\s*\|/i.test(title)
  },
  {
    key: 'ligue1', name: "Ligue 1 McDonald's", url: 'https://www.youtube.com/@ligue1',
    channelId: 'UCQsH5XtIc9hONE1BQjucM0g', comps: ['Ligue 1'], pages: 12,
    // the per-match video has the score in brackets; "Highlights Week N" / "All goals" / "Top saves" do not
    accept: () => true
  },
  {
    // Prima Sport's channel: SuperLiga, Liga 2 and the Cup. Only its Liga 2 summaries are used here (Superliga comes
    // from the league's own channel). It covers part of each round's matches, not all of them.
    key: 'liga2', name: 'Fotbal Romania (Prima Sport) – Liga 2', url: 'https://www.youtube.com/@FotbalRomaniaTV',
    channelId: 'UCiDRA0Fl2btJHP3nX-CpGcw', comps: ['Liga II'], pages: 120,
    // "REZUMAT | Poli Timișoara - CSM Slatina 1-1 | Liga 2, Etapa 17, 2026-2027"
    accept: (title) => /^\s*REZUMAT\s*\|.*\|\s*Liga 2,/i.test(title)
  }
];

const STOP = new Set(['fc', 'cf', 'ac', 'as', 'sc', 'rc', 'ogc', 'losc', 'sco', 'aj', 'afc', 'cs', 'fk', 'sk', 'acs',
  'stade', 'olympique', 'de', 'du', 'des', 'la', 'le', 'alsace', 'estac', 'football', 'club', 'the',
  'csm', 'scm', 'csc', 'csa']);                  // Romanian sports-club prefixes ("CSM Slatina" is "Slatina")
const ALIAS = { u: ['universitatea'], brestois: ['brest'], lyonnais: ['lyon'], rennais: ['rennes'], psg: ['paris', 'saint', 'germain'], poli: ['politehnica'] };

export function nameTokens(s) {
  const base = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  const out = new Set();
  for (const w of base.split(/\s+/).filter(Boolean)) {
    if (/^\d+$/.test(w)) continue;                 // "29", "1907", "1948"
    if (ALIAS[w]) { ALIAS[w].forEach((x) => out.add(x)); continue; }
    if (STOP.has(w)) continue;
    out.add(w);
  }
  return out;
}

// Jaccard similarity of the distinctive words of two club names (0..1).
export function sim(a, b) {
  const A = nameTokens(a), B = nameTokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export const MIN_SIM = 0.5;

// Title -> { home, away, hs, as } or null. Two shapes:
//   "Home vs Away 2 - 2 | REZUMAT"            (Superliga)   also "RAPID - SLOBOZIA 4-1 | REZUMAT"
//   "HOME - AWAY (1-2) | Week 14 - ..."        (Ligue 1)
//   "REZUMAT | Poli Timișoara - CSM Slatina 1-1 | Liga 2, Etapa 17, 2026-2027"   (Prima Sport, Liga 2)
export function parseTitle(title) {
  const t = String(title || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/^REZUMAT\s*\|\s*/i, '').trim();
  let m = /^(.+?) - (.+?) \((\d+)-(\d+)\)\s*\|/.exec(t);
  if (m) return { home: m[1].trim(), away: m[2].trim(), hs: +m[3], as: +m[4] };
  m = /^(.+?) vs (.+?) (\d+) - (\d+)\s*\|/i.exec(t);
  if (m) return { home: m[1].trim(), away: m[2].trim(), hs: +m[3], as: +m[4] };
  m = /^(.+?) - (.+?) (\d+)-(\d+)\s*\|/.exec(t);
  if (m) return { home: m[1].trim(), away: m[2].trim(), hs: +m[3], as: +m[4] };
  return null;
}

function dayNum(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : null;
}

// Window, in days, between the match date and the upload (a match late in the evening is posted the next day;
// the date in the pack can also be one day off the YouTube date because of time zones).
export const WINDOW_BEFORE = 1, WINDOW_AFTER = 5;

/**
 * videos: [{ id, pub (ISO), ch, home, away, hs, as }]
 * entry:  one form.recent[] item { date, opp, homeAway, comp, score (this team first) }
 * Returns the matching video or null.
 */
export function findVideo(videos, team, entry, channelKey) {
  const sc = /^(\d+)-(\d+)$/.exec(String(entry.score || '').trim());
  const day = dayNum(entry.date);
  if (!sc || day == null || !entry.opp || !team) return null;
  const us = +sc[1], them = +sc[2];
  const orient = entry.homeAway === 'H' ? ['H'] : entry.homeAway === 'A' ? ['A'] : ['H', 'A'];
  let best = null;
  for (const v of videos) {
    if (channelKey && v.ch !== channelKey) continue;
    const diff = dayNum(v.pub) - day;
    if (diff < -WINDOW_BEFORE || diff > WINDOW_AFTER) continue;
    for (const o of orient) {
      const home = o === 'H' ? team : entry.opp, away = o === 'H' ? entry.opp : team;
      const hs = o === 'H' ? us : them, as = o === 'H' ? them : us;
      if (v.hs !== hs || v.as !== as) continue;
      const a = sim(home, v.home), b = sim(away, v.away);
      if (a < MIN_SIM || b < MIN_SIM) continue;
      const cand = { v, score: a + b, diff: Math.abs(diff) };
      if (!best || cand.score > best.score || (cand.score === best.score && (cand.diff < best.diff ||
        (cand.diff === best.diff && v.pub < best.v.pub)))) best = cand;
    }
  }
  return best ? best.v : null;
}

const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * Resolve the highlights of one pack: { home: [{ d, s, id, ch }], away: [...] }.
 * Only form.recent[] entries of a competition a channel covers are tried.
 */
export function resolvePack(pack, videos) {
  const out = { home: [], away: [] };
  for (const side of ['home', 'away']) {
    const tm = pack && pack.teams && pack.teams[side];
    if (!tm || !tm.form || !Array.isArray(tm.form.recent)) continue;
    for (const r of tm.form.recent) {
      const ch = CHANNELS.find((c) => c.comps.some((x) => norm(x) === norm(r.comp)));
      if (!ch) continue;
      const v = findVideo(videos, tm.name, r, ch.key);
      if (v) out[side].push({ d: r.date, s: r.score, id: v.id, ch: ch.key, ...(v.emb === false ? { emb: false } : {}) });
    }
  }
  return out;
}
