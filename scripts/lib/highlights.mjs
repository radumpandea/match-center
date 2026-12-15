// Official YouTube highlights for the matches in a team's form guide.
//
// The league channels publish one video per match whose title carries both team names AND the score
// ("Rapid București vs UTA Arad 2 - 2 | REZUMAT", "OLYMPIQUE LYONNAIS - OLYMPIQUE DE MARSEILLE (1-2) | Week 14 ...").
// A form-guide entry is linked to a video only when ALL of these hold: same competition, same two teams
// (name similarity, see sim()), same score in the same orientation, and the video was published within a few
// days of the match. Anything less is left unlinked: a wrong highlight is worse than none.

// ---- Premier League: one official channel per club ----------------------------------------------------------
// Each club posts only its own matches ("Arsenal vs Bournemouth (4-1) | HIGHLIGHTS", "Ipswich Town 0 Newcastle United 3",
// "HIGHLIGHTS | TOWN 0 NEWCASTLE 3", "HIGHLIGHTS | Brighton v Everton | Premier League"), so a form-guide entry is only
// looked up on ITS OWN club's channel. Titles are free-form, so the clubs are recognised by name (aliases below) and the
// text between the two names must be a score or "v"/"vs"; anything else (reactions, youth/women's/cup matches...) is dropped.
// [club as API-Football names it, channelId, handle, aliases as they appear in titles (lower case), options]
const PL_CLUBS = [
  ['Arsenal', 'UCpryVRk_VDudG8SHXgWcG0w', '@arsenal', ['arsenal']],
  ['Aston Villa', 'UCICNP0mvtr0prFwGUQIABfQ', '@avfcofficial', ['aston villa', 'villa']],
  ['Bournemouth', 'UCeOCuVSSweaEj6oVtJZEKQw', '@afcbournemouth', ['afc bournemouth', 'bournemouth']],
  ['Brentford', 'UCAalMUm3LIf504ItA3rqfug', '@brentfordfc', ['brentford']],
  // Brighton and Everton often publish "HIGHLIGHTS | Brighton v Everton | Premier League" with no score: noScore lets those
  // be linked by the two names + "Premier League" + the upload date alone (see findVideo)
  ['Brighton', 'UCf-cpC9WAdOsas19JHipukA', '@officialbhafc', ['brighton & hove albion', 'brighton and hove albion', 'brighton', 'albion'], { noScore: true }],
  ['Chelsea', 'UCU2PacFf99vhb3hNiYDmxww', '@chelseafc', ['chelsea']],
  ['Coventry', 'UCch_NWdo3JWKngAyO9XlycA', '@coventrycityfc', ['coventry city', 'coventry']],
  ['Crystal Palace', 'UCWB9N0012fG6bGyj486Qxmg', '@officialcpfc', ['crystal palace', 'palace']],
  ['Everton', 'UCtK4QAczAN2mt2ow_jlGinQ', '@everton', ['everton fc', 'everton'], { noScore: true }],
  ['Fulham', 'UC2VLfz92cTT8jHIFOecC-LA', '@fulhamfc', ['fulham']],
  ['Hull City', 'UC8MRV5E-Bi5qWomGjOF0ZQg', '@hullcityofficial', ['hull city', 'hull']],
  ['Ipswich', 'UCjNwxJec96lMWgCXjEDhXgQ', '@ipswichtown', ['ipswich town', 'ipswich'], { town: true }],   // its own titles say just "TOWN"
  ['Leeds', 'UCyQcJHDN4uYfPa1DHzKVSnw', '@leedsunited', ['leeds united', 'leeds utd', 'leeds']],
  ['Liverpool', 'UC9LQwHZoucFT94I2h6JOcjw', '@liverpoolfc', ['liverpool fc', 'liverpool']],
  ['Manchester City', 'UCkzCjdRMrW2vXLx8mvPVLdQ', '@mancity', ['manchester city', 'man city']],
  ['Manchester United', 'UC6yW44UGJJBvYTlfC7CRg2Q', '@manutd', ['manchester united', 'man united', 'man utd']],
  ['Newcastle', 'UCywGl_BPp9QhD0uAcP2HsJw', '@nufc', ['newcastle united', 'newcastle']],
  ['Nottingham Forest', 'UCyAxjuAr8f_BFDGCO3Htbxw', '@NottinghamForestFC', ['nottingham forest', 'forest']],
  ['Sunderland', 'UCrw-7k6yJc0EMJdf-0BAkoQ', '@sunderlandafc', ['sunderland afc', 'sunderland']],
  ['Tottenham', 'UCEg25rdRZXg32iwai6N6l0w', '@tottenhamhotspur', ['tottenham hotspur', 'tottenham', 'spurs']]
];

const plNorm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

const plMatchers = {};
function plMatcher(town) {
  const k = town ? 'town' : 'plain';
  if (plMatchers[k]) return plMatchers[k];
  const alias = [];
  for (const [club, , , names] of PL_CLUBS) for (const a of names) alias.push([a, club]);
  if (town) alias.push(['town', 'Ipswich']);
  alias.sort((a, b) => b[0].length - a[0].length);
  const map = new Map(alias);
  const re = new RegExp('\\b(' + alias.map(([a]) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![\\w])', 'g');
  return (plMatchers[k] = { map, re });
}

// not the club's own men's Premier League match: youth/women's sides, cups, Europe, and non-highlight uploads that carry a score
const PL_REJECT = /\bu\d{2}s?\b|\bpl2\b|premier league 2\b|next gen|women|\bwsl\b|academy|youth|\bcup\b|champions league|europa|conference|uefa|\bucl\b|\buel\b|\buecl\b|friendly|pre-?season|reaction|press conference|post-?match|interview|match cam|tunnel|behind the scenes|training|preview|analysis|full match|replay|every goal|all goals|classic|throwback|on this day|rewind|vlog/;

/**
 * A club channel's title -> { home, away, hs, as, x } (x: the "extended" cut) or null.
 * hs/as are null for "A v B" titles without a score, and only when opts.noScore (those must say "Premier League").
 */
export function parsePlTitle(title, opts = {}) {
  const t = plNorm(title);
  if (PL_REJECT.test(t)) return null;
  const { map, re } = plMatcher(!!opts.town);
  for (const seg of t.split(/\s*\|\s*|\s+l\s+/)) {
    const hits = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(seg))) hits.push({ club: map.get(m[1]), s: m.index, e: m.index + m[1].length });
    for (let i = 0; i + 1 < hits.length; i++) {
      const a = hits[i], b = hits[i + 1];
      if (a.club === b.club) continue;
      const gap = seg.slice(a.e, b.s), tail = seg.slice(b.e);
      let hs = null, as = null, ok = false, m2;
      if ((m2 = /^\s*(\d+)\s*[-–]\s*(\d+)\s*$/.exec(gap))) { hs = +m2[1]; as = +m2[2]; ok = true; }
      else if ((m2 = /^\s*(\d+)\s*$/.exec(gap))) {                 // "Ipswich Town 0 Newcastle United 3"
        const m3 = /^\s*(\d+)\b/.exec(tail);
        if (m3) { hs = +m2[1]; as = +m3[1]; ok = true; }
      } else if (/^\s*vs?\.?\s*$/.test(gap)) {                      // "Arsenal vs Bournemouth (4-1)" / "Brighton v Everton"
        const m3 = /^\s*\(\s*(\d+)\s*[-–]\s*(\d+)\s*\)/.exec(tail);
        if (m3) { hs = +m3[1]; as = +m3[2]; ok = true; }
        else if (opts.noScore && /premier league/.test(t)) ok = true;
      }
      if (ok) return { home: a.club, away: b.club, hs, as, x: /extended/.test(t) };
    }
  }
  return null;
}


// ---- La Liga, Serie A and the UEFA competitions -----------------------------------------------------------------
// La Liga: "REAL MADRID 5 - 0 CA OSASUNA | HIGHLIGHTS LALIGA EA SPORTS" (or "| RESUMEN LALIGA EA SPORTS"); the older
// "... 2024/25 | Extended Highlights" and "FULL MATCH" uploads are not matched by the closing words.
export function parseLaLiga(title) {
  const m = /^(.+?) (\d+) - (\d+) (.+?)\s*\|\s*(?:HIGHLIGHTS|RESUMEN) LALIGA EA SPORTS\s*$/i.exec(plClean(title));
  return m ? { home: m[1].trim(), away: m[4].trim(), hs: +m[2], as: +m[3] } : null;
}

// Serie A: "Lautaro to the Rescue Again! | INTER-TORINO | HIGHLIGHTS | Serie A 2026/27" has no score; the later
// "INTER-TORINO 3-3 | EXTENDED HIGHLIGHTS | SERIE A 2026/27" has one. Coppa Italia videos end differently.
export function parseSerieA(title) {
  const segs = plClean(title).split(/\s*\|\s*/);
  if (segs.length < 3 || !/^serie a 20\d\d\/\d\d$/i.test(segs[segs.length - 1])) return null;
  const kind = segs[segs.length - 2].trim().toUpperCase();
  if (kind !== 'HIGHLIGHTS' && kind !== 'EXTENDED HIGHLIGHTS') return null;
  for (const seg of segs.slice(0, -2)) {
    const m = /^([A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ .']*?)-([A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ .']*?)(?:\s+(\d+)-(\d+))?$/.exec(seg.trim());
    if (m) return { home: m[1].trim(), away: m[2].trim(), hs: m[3] == null ? null : +m[3], as: m[4] == null ? null : +m[4], x: kind.startsWith('EXTENDED') };
  }
  return null;
}

// UEFA competitions have no per-match channel of their own: the official broadcasters' channels carry the highlights, with
// no score in the title.
//   DAZN UEFA Champions League: "Mbappé & Co. off to a flying start: Arsenal vs. Real Madrid | Matchday 6 | UEFA Champions League | DAZN"
//   RTL Sport:                  "Brighton & Hove Albion vs. AS Monaco - Highlights | UEFA Conference League | RTL Sport"
const UEFA_COMPS = [['UEFA Champions League', /uefa champions league/i], ['UEFA Europa League', /uefa europa league/i],
  ['UEFA Europa Conference League', /uefa (?:europa )?conference league/i]];
export function parseUefaTitle(title, allow, need) {
  const segs = plClean(title).split(/\s*\|\s*/);
  if (segs.length < 2 || (need && !need.test(title))) return null;
  const hit = UEFA_COMPS.find(([name, re]) => (!allow || allow.includes(name)) && segs.slice(1).some((x) => re.test(x)));
  if (!hit) return null;
  let first = segs[0].replace(/\s+-\s+Highlights\s*$/i, '');
  const colon = first.lastIndexOf(': ');
  if (colon >= 0) first = first.slice(colon + 2);       // "Wirtz goal not enough: Liverpool FC - FC Porto"
  let hs = null, as = null;
  const sc = /\s+(\d+):(\d+)$/.exec(first);                 // older DAZN titles: "PSG - Man City 2:0"
  if (sc) { hs = +sc[1]; as = +sc[2]; first = first.slice(0, sc.index); }
  const m = /^(.+?)\s+vs\.?\s+(.+)$/i.exec(first) || /^(.+?)\s+-\s+(.+)$/.exec(first);
  if (!m || /^\[/.test(first)) return null;
  return { home: m[1].trim(), away: m[2].trim(), hs, as, comp: hit[0] };
}
function plClean(t) { return String(t || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").trim(); }

export const CHANNELS = [
  ...PL_CLUBS.map(([club, channelId, handle, , o = {}]) => ({
    key: 'pl-' + club.toLowerCase().replace(/[^a-z]+/g, '-'), name: club + ' – official channel', group: 'Premier League',
    url: 'https://www.youtube.com/' + handle, channelId, comps: ['Premier League'], club,
    pages: 14, keepDays: 75,      // a club uploads several videos a day; the form guide reaches back about 6 weeks
    accept: () => true, parse: (title) => parsePlTitle(title, o)
  })),
  {
    key: 'superliga', name: 'Superliga România', group: 'Superliga', url: 'https://www.youtube.com/@SuperligaRomaniei',
    channelId: 'UCjHsFM0xGU-TyNCNWYc_SAw', comps: ['Liga I'], pages: 8,
    // only the match summary, not the per-goal clips ("Gol X vs Y - Etapa 19")
    accept: (title) => /\|\s*REZUMAT\s*$/i.test(title.trim()) || /\|\s*REZUMAT\s*\|/i.test(title)
  },
  {
    key: 'ligue1', name: "Ligue 1 McDonald's", group: 'Ligue 1', url: 'https://www.youtube.com/@ligue1',
    channelId: 'UCQsH5XtIc9hONE1BQjucM0g', comps: ['Ligue 1'], pages: 12,
    // the per-match video has the score in brackets; "Highlights Week N" / "All goals" / "Top saves" do not
    accept: () => true
  },
  {
    // Prima Sport's channel: SuperLiga, Liga 2 and the Cup. Only its Liga 2 summaries are used here (Superliga comes
    // from the league's own channel). It covers part of each round's matches, not all of them.
    key: 'liga2', name: 'Fotbal Romania (Prima Sport) – Liga 2', group: 'Liga 2', url: 'https://www.youtube.com/@FotbalRomaniaTV',
    channelId: 'UCiDRA0Fl2btJHP3nX-CpGcw', comps: ['Liga II'], pages: 120,
    // "REZUMAT | Poli Timișoara - CSM Slatina 1-1 | Liga 2, Etapa 17, 2026-2027"
    accept: (title) => /^\s*REZUMAT\s*\|.*\|\s*Liga 2,/i.test(title)
  },
  {
    key: 'laliga', name: 'LALIGA EA SPORTS', group: 'La Liga', url: 'https://www.youtube.com/@LaLiga',
    channelId: 'UCTv-XvfzLX3i4IGWAm4sbmA', comps: ['La Liga'], pages: 40, keepDays: 75, accept: () => true, parse: parseLaLiga
  },
  {
    key: 'seriea', name: 'Serie A', group: 'Serie A', url: 'https://www.youtube.com/@SerieA',
    channelId: 'UCBJeMCIeLQos7wacox4hmLQ', comps: ['Serie A'], pages: 40, keepDays: 75, accept: () => true, parse: parseSerieA
  },
  {
    // German broadcaster of the Champions League (commentary in German); every match, no score in the title
    key: 'ucl', name: 'DAZN UEFA Champions League', group: 'UEFA', url: 'https://www.youtube.com/@DAZNUEFAChampionsLeague',
    channelId: 'UCB-GdMjyokO9lZkKU_oIK6g', comps: ['UEFA Champions League'], pages: 30, keepDays: 75, accept: () => true,
    parse: (title) => parseUefaTitle(title, ['UEFA Champions League'], /matchday|spieltag|hinspiel|r[uü]ckspiel|\bleg\b|round|play-?off|final|achtel|viertel|halb/i)
  },
  {
    // German broadcaster of the Europa League and the Conference League (commentary in German)
    key: 'uel', name: 'RTL Sport', group: 'UEFA', url: 'https://www.youtube.com/@RTLSport',
    channelId: 'UC8WYi3XQXsf-6FNvqoEvxag', comps: ['UEFA Europa League', 'UEFA Europa Conference League'], pages: 40, keepDays: 75, accept: () => true,
    parse: (title) => parseUefaTitle(title, ['UEFA Europa League', 'UEFA Europa Conference League'], /highlights/i)
  }
];

const STOP = new Set(['fc', 'cf', 'ac', 'as', 'sc', 'rc', 'ogc', 'losc', 'sco', 'aj', 'afc', 'cs', 'fk', 'sk', 'acs',
  'stade', 'olympique', 'de', 'du', 'des', 'la', 'le', 'alsace', 'estac', 'football', 'club', 'the',
  'csm', 'scm', 'csc', 'csa', 'ssc',                    // Romanian sports-club prefixes ("CSM Slatina" is "Slatina")
  'r']);                                         // "R. Racing Club"
const ALIAS = {
  u: ['universitatea'], brestois: ['brest'], lyonnais: ['lyon'], rennais: ['rennes'], psg: ['paris', 'saint', 'germain'], poli: ['politehnica'],
  // European competitions: the same club spelled differently by the broadcaster and by our data
  st: ['saint'], sint: ['saint'], praha: ['prague'], munchen: ['munich'], kobenhavn: ['copenhagen'], internazionale: ['inter'],
  ferencvarosi: ['ferencvaros'], crvena: ['red'], zvezda: ['star'], man: ['manchester'], utd: ['united'],
  // German broadcasters (DAZN, RTL Sport)
  athen: ['athens'], prag: ['prague'], nikosia: ['nicosia'], schachtar: ['shakhtar'], donezk: ['donetsk'], kopenhagen: ['copenhagen'],
  neapel: ['napoli'], rom: ['roma'], pilsen: ['plzen'], piraus: ['piraeus'], zska: ['cska'], roter: ['red'], stern: ['star'], belgrad: ['belgrade'], lissabon: ['lisbon'], kiew: ['kyiv'], mailand: ['milan']
};
const CHARS = { 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'ł': 'l', 'đ': 'd', 'ı': 'i' };

export function nameTokens(s) {
  const base = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[øæœßłđı]/g, (c) => CHARS[c]).replace(/['’]/g, '')
    .replace(/\bbrighton (?:and|&) hove albion\b/g, 'brighton').replace(/\binter milan\b/g, 'inter').replace(/\bred bull\b/g, '')   // "Inter Milan" must not look like "AC Milan"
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
  const ecomp = norm(entry.comp);
  const sc = /^(\d+)-(\d+)$/.exec(String(entry.score || '').trim());
  const day = dayNum(entry.date);
  if (!sc || day == null || !entry.opp || !team) return null;
  const us = +sc[1], them = +sc[2];
  const orient = entry.homeAway === 'H' ? ['H'] : entry.homeAway === 'A' ? ['A'] : ['H', 'A'];
  let best = null;
  for (const v of videos) {
    if (channelKey && v.ch !== channelKey) continue;
    if (v.c && ecomp && norm(v.c) !== ecomp) continue;       // a channel that carries several competitions
    const diff = dayNum(v.pub) - day;
    if (diff < -WINDOW_BEFORE || diff > WINDOW_AFTER) continue;
    for (const o of orient) {
      const home = o === 'H' ? team : entry.opp, away = o === 'H' ? entry.opp : team;
      const hs = o === 'H' ? us : them, as = o === 'H' ? them : us;
      // a title without a score (only indexed for the channels that publish them, and only with "Premier League" in it)
      // is accepted on the two names, their order and the upload date alone
      const scored = v.hs != null;
      if (scored && (v.hs !== hs || v.as !== as)) continue;
      const a = sim(home, v.home), b = sim(away, v.away);
      if (a < MIN_SIM || b < MIN_SIM) continue;
      // best first: closer names, then a verified score over none, then the normal cut over the extended one, then the
      // nearest upload date, then the earliest
      const cand = { v, score: a + b, scored, ext: !!v.x, diff: Math.abs(diff) };
      const better = !best || cand.score !== best.score ? !best || cand.score > best.score
        : cand.scored !== best.scored ? cand.scored
        : cand.ext !== best.ext ? !cand.ext
        : cand.diff !== best.diff ? cand.diff < best.diff
        : v.pub < best.v.pub;
      if (better) best = cand;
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
      let chs = CHANNELS.filter((c) => c.comps.some((x) => norm(x) === norm(r.comp)));
      // one channel per club (Premier League): only the team's own channel posts its summaries
      if (chs.some((c) => c.club)) chs = chs.filter((c) => c.club && sim(c.club, tm.name) >= MIN_SIM).sort((a, b) => sim(b.club, tm.name) - sim(a.club, tm.name));
      const ch = chs[0];
      if (!ch) continue;
      const v = findVideo(videos, tm.name, r, ch.key);
      if (v) out[side].push({ d: r.date, s: r.score, id: v.id, ch: ch.key, ...(v.emb === false ? { emb: false } : {}) });
    }
  }
  return out;
}
