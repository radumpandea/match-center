// Official highlight videos for the form guides (docs/data/highlights.json).
//
//   YOUTUBE_API_KEY=... node scripts/build-highlights.mjs
//
// 1. Reads the newest uploads of each league channel (scripts/lib/highlights.mjs CHANNELS) through the YouTube
//    Data API: playlistItems on the channel's "uploads" playlist, 50 per call, 1 quota unit per call (the daily
//    quota is 10,000). Only the videos whose title is a match summary with both teams and the score are kept
//    (data/youtube-index.json, not published); the next run stops paging at the newest video it already saw.
// 2. Checks once per kept video that the owner allows embedding (youtube.com/oembed, no key needed).
// 3. For every pack in docs/data/matches, links each form.recent[] entry of a covered competition to its video
//    when team names, score and date all agree (findVideo), and writes docs/data/highlights.json:
//      { updated, channels: { <key>: { name, url } }, bySlug: { <slug>: { home: [{ d, s, id, ch }], away: [...] } } }
//    The page reads that file; the packs themselves are not touched, so nothing that rewrites a pack can lose a link.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { CHANNELS, parseTitle, resolvePack } from './lib/highlights.mjs';

const KEY = process.env.YOUTUBE_API_KEY;
const INDEX = 'data/youtube-index.json';
const OUT = 'docs/data/highlights.json';
const OUT_ALL = 'docs/data/summaries.json';
const MATCHES = 'docs/data/matches';
const KEEP_DAYS = 150;
const DRY = process.argv.includes('--offline');   // re-resolve from the stored index, no network

const keepDays = (ch) => ch.keepDays || KEEP_DAYS;
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
let calls = 0;

async function api(path) {
  calls++;
  const r = await fetch('https://www.googleapis.com/youtube/v3/' + path, { headers: { 'x-goog-api-key': KEY } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = j.error || {};
    throw new Error(`YouTube API ${r.status} ${e.status || ''} ${(e.errors && e.errors[0] && e.errors[0].reason) || ''} ${e.message || ''}`.trim());
  }
  return j;
}

async function embeddable(id) {
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
    if (r.status === 200) return true;
    if (r.status === 401 || r.status === 403) return false;
  } catch { /* unknown */ }
  return null;
}

async function refreshChannel(ch, state) {
  const playlist = 'UU' + ch.channelId.slice(2);
  const known = state.channels[ch.key] || { lastSeenId: null };
  let token = '', pages = 0, newest = null, added = 0, stop = false;
  while (!stop && pages < ch.pages) {
    const j = await api(`playlistItems?part=snippet&maxResults=50&playlistId=${playlist}${token ? '&pageToken=' + token : ''}`);
    pages++;
    for (const it of j.items || []) {
      const sn = it.snippet || {};
      const id = sn.resourceId && sn.resourceId.videoId;
      if (!id) continue;
      if (!newest) newest = id;
      if (Date.parse(sn.publishedAt) < Date.now() - keepDays(ch) * 86400000) { stop = true; break; }   // older than the index keeps
      if (known.lastSeenId && id === known.lastSeenId) { stop = true; break; }
      if (ch.accept && !ch.accept(sn.title)) continue;   // e.g. the Liga 2 channel also uploads SuperLiga summaries
      const p = (ch.parse || parseTitle)(sn.title);
      if (!p || state.videos.some((v) => v.id === id)) continue;
      state.videos.push({ id, pub: sn.publishedAt, ch: ch.key, home: p.home, away: p.away, hs: p.hs, as: p.as, ...(p.x ? { x: 1 } : {}), ...(p.comp ? { c: p.comp } : {}) });
      added++;
    }
    token = j.nextPageToken;
    if (!token) break;
  }
  state.channels[ch.key] = { lastSeenId: newest || known.lastSeenId };
  console.log(`${ch.key}: ${pages} page(s), ${added} new match video(s)`);
}

async function main() {
  const state = readJson(INDEX, { channels: {}, videos: [] });
  if (!DRY) {
    if (!KEY) { console.error('YOUTUBE_API_KEY is not set.'); process.exit(1); }
    for (const ch of CHANNELS) await refreshChannel(ch, state);
  }
  const chOf = Object.fromEntries(CHANNELS.map((c) => [c.key, c]));
  state.videos = state.videos.filter((v) => chOf[v.ch] && Date.parse(v.pub) >= Date.now() - keepDays(chOf[v.ch]) * 86400000);

  const packs = readdirSync(MATCHES).filter((f) => f.endsWith('.json') && !f.endsWith('.i18n.json'));
  const bySlug = {};
  for (const f of packs) {
    const pack = readJson(`${MATCHES}/${f}`, null);
    if (!pack) continue;
    const r = resolvePack(pack, state.videos);
    if (r.home.length || r.away.length) bySlug[f.replace(/\.json$/, '')] = r;
  }

  // embedding permission, checked once per indexed video (the summaries page lists all of them)
  if (!DRY) {
    for (const v of state.videos) if (v.emb === undefined) v.emb = await embeddable(v.id);
    for (const x of Object.values(bySlug)) for (const e of [...x.home, ...x.away]) {
      const v = state.videos.find((y) => y.id === e.id);
      if (v && v.emb === false) e.emb = false;
    }
  }

  const doc = {
    channels: Object.fromEntries(CHANNELS.map((c) => [c.key, { name: c.name, url: c.url, group: c.group }])),
    bySlug
  };
  const prev = readJson(OUT, {});
  const same = JSON.stringify({ channels: prev.channels, bySlug: prev.bySlug }) === JSON.stringify(doc);
  if (!same || !prev.updated) writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), ...doc }) + '\n');
  if (!existsSync('data')) mkdirSync('data');
  if (!DRY) writeFileSync(INDEX, JSON.stringify(state) + '\n');
  // every indexed summary, for the summaries page (docs/summaries.html): newest first
  const all = {
    channels: doc.channels,
    videos: state.videos.slice().sort((a, b) => (a.pub < b.pub ? 1 : a.pub > b.pub ? -1 : 0))
      .map((v) => ({ id: v.id, pub: v.pub, ch: v.ch, home: v.home, away: v.away, hs: v.hs, as: v.as, ...(v.x ? { x: 1 } : {}), ...(v.emb === false ? { emb: false } : {}) }))
  };
  const prevAll = readJson(OUT_ALL, {});
  const sameAll = JSON.stringify({ channels: prevAll.channels, videos: prevAll.videos }) === JSON.stringify(all);
  if (!sameAll || !prevAll.updated) writeFileSync(OUT_ALL, JSON.stringify({ updated: new Date().toISOString(), ...all }) + '\n');
  const n = Object.values(bySlug).reduce((s, x) => s + x.home.length + x.away.length, 0);
  console.log(`${state.videos.length} match video(s) indexed; ${n} form-guide entr${n === 1 ? 'y' : 'ies'} linked in ${Object.keys(bySlug).length} pack(s); ${calls} API call(s)${same ? ' (no change)' : ''}.`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
