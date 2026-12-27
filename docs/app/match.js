/* Gata de meci — render of docs/data/matches/<slug>.json when it exists;
   otherwise a skeleton built from docs/data/fixtures.json, best-effort filled
   from a client-side call to the live football feed, with the rest fillable
   by hand. Vanilla JS, no build step. */
(function () {
  'use strict';

  var $ = function (sel, el) { return (el || document).querySelector(sel); };
  var root = $('#root');
  var I18N = window.MC_I18N;
  var t = I18N.t;
  var allFixtures = [];   // set from data/fixtures.json below
  // Translated editorial content (storyOfTheMatch, funfacts, news...) for the
  // UI languages other than Romanian, if a translation pass has produced one
  // for this match — see docs/data/matches/<slug>.i18n.json and
  // .claude/skills/match-i18n-json/SKILL.md. null/absent is normal (not every
  // match has been translated yet) and just means every language shows the
  // Romanian original, same as before this existed.
  var i18nDoc = null;
  var hlDoc = null;   // docs/data/highlights.json: official YouTube summaries of the matches in the form guides
  var psSort = {};   // player-stats table sort per side: { home|away: { col, dir } }
  var curFixture = null;   // this match's fixtures.json row (eventId / homeId / awayId for the API lineup button)

  // The API sometimes sends names with HTML entities ("L. O&apos;Nien"). Packs are cleaned when written, but a
  // lineup this browser stored earlier (mine.apiLineup) or a fresh API answer can still carry them.
  var ENT = { apos: "'", quot: '"', amp: '&', lt: '<', gt: '>', nbsp: ' ' };
  function decodeText(s) {
    if (typeof s !== 'string' || s.indexOf('&') < 0 || /^https?:\/\//i.test(s)) return s;
    return s.replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (m, n) { return String.fromCodePoint(parseInt(n, 10)); })
      .replace(/&(apos|quot|amp|lt|gt|nbsp);/g, function (m, n) { return ENT[n]; });
  }
  function decodeEntitiesDeep(o) {
    if (Array.isArray(o)) {
      for (var i = 0; i < o.length; i++) {
        if (typeof o[i] === 'string') o[i] = decodeText(o[i]); else if (o[i] && typeof o[i] === 'object') decodeEntitiesDeep(o[i]);
      }
    } else if (o && typeof o === 'object') {
      Object.keys(o).forEach(function (k) {
        if (typeof o[k] === 'string') o[k] = decodeText(o[k]); else if (o[k] && typeof o[k] === 'object') decodeEntitiesDeep(o[k]);
      });
    }
    return o;
  }

  var params = new URLSearchParams(location.search);
  var slug = (params.get('m') || '').trim();
  if (!slug) { fail(t('err.missingSlug')); return; }

  Promise.all([
    fetch('data/fixtures.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; }),
    fetch('data/matches/' + encodeURIComponent(slug) + '.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
    fetch('data/matches/' + encodeURIComponent(slug) + '.i18n.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
    fetch('data/highlights.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
  ]).then(function (results) {
    hlDoc = results[3];
    var fixtures = results[0] || [];
    // matches added by hand in this browser from the list page (index.html)
    try {
      var localManual = JSON.parse(localStorage.getItem('mc:manualFixtures'));
      if (Array.isArray(localManual)) fixtures = fixtures.concat(localManual);
    } catch (e) { /* none */ }
    allFixtures = fixtures;
    var prep = results[1];
    if (prep) decodeEntitiesDeep(prep);
    if (typeof mine !== 'undefined' && mine.apiLineup) decodeEntitiesDeep(mine.apiLineup);
    i18nDoc = results[2];
    var fixture = fixtures.filter(function (f) { return f.slug === slug; })[0];
    curFixture = fixture || null;
    if (!prep && !fixture) {
      fail(t('err.notFound', { slug: esc(slug) }));
      return;
    }
    // A file with "partial": true is the deterministic prefetch (squads / coach /
    // form / h2h / injuries / referee / venue). A file with no prep JSON at all
    // is a bare skeleton from the fixture row. Either way there is no live
    // client-side call any more — the daily prefetch fills these, and anything
    // still missing is fillable by hand.
    var partial = !!(prep && prep.partial);
    var data = prep || skeletonFromFixture(fixture, slug);
    data._skeleton = !prep;
    data._partial = partial;
    render(data);
    connectCollaboration(data);
    connectTabs(data);
    connectEntities(data, fixture);
    liveStart(data);
  });

  function fail(html) { root.innerHTML = '<div class="errbox">' + html + '</div>'; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  }); }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function has(v) { return v != null && v !== '' && v !== 'n/d'; }
  // Shared avatar for player/coach modal heads: a real headshot photo from
  // API-Football (media.api-sports.io) when we have one, the existing
  // initials-on-a-colored-circle fallback otherwise (referees have no photo
  // field in the API at all, so that one stays initials-only).
  function avatarEl(photo, label, bg) {
    var attrs = { class: 'avatar' + (photo ? ' has-photo' : '') };
    if (bg) attrs.style = 'background:' + bg;
    if (photo) return el('div', attrs, [el('img', { src: photo, alt: '' })]);
    attrs.text = label;
    return el('div', attrs);
  }
  // Season stat blurb for a squad/lineup entry: appearances + goals/assists
  // for outfield players, appearances + goals conceded for goalkeepers (API-
  // Football doesn't expose per-player clean sheets, only conceded/saves).
  // Under-name label. In an international fixture (competition.country == 'INT')
  // everyone on a side shares the nationality, so show the club he plays for and
  // that club's country instead; any other fixture, or a player whose club isn't
  // known yet, keeps age + nationality.
  function playerSubLabel(d, p) {
    if (d && d.competition && d.competition.country === 'INT' && p.club && has(p.club.name)) {
      return '(' + [p.club.name, has(p.club.country) ? p.club.country : null].filter(Boolean).join(', ') + ')';
    }
    if (has(p.age) || has(natOf(p))) {
      return '(' + [has(p.age) ? t('player.ageValue', { n: p.age }) : null, natOf(p)].filter(Boolean).join(', ') + ')';
    }
    return null;
  }
  // the national team a player represents matters more than his passport
  function natOf(p) { return has(p.natTeam) ? p.natTeam : p.nat; }
  function onLoan(p) { return !!(p && p.loan); }
  // short form for the pitch: "împr. Chelsea"
  function loanShort(p) { return t('loan.short') + (has(p.loan.from) ? ' ' + p.loan.from : ''); }
  // full sentence for the player card
  function loanText(p) {
    var since = has(p.loan.since) ? String(p.loan.since).split('-').reverse().join('.') : null;
    return (has(p.loan.from) ? t('loan.from', { club: p.loan.from }) : t('loan.plain')) + (since ? ' (' + t('loan.since', { date: since }) + ')' : '');
  }

  function statLine(p) {
    var s = p.stats;
    if (!s) return '';
    if (s.apps != null) {
      var line = s.apps + (s.apps === 1 ? ' ' + t('statLine.matchOne') : ' ' + t('statLine.matchMany'));
      if (p.role === 'GK') {
        if (s.conceded != null) line += ', ' + s.conceded + ' ' + t('statLine.conceded');
      } else if (s.goals || s.assists) {
        line += ', ' + (s.goals || 0) + 'G/' + (s.assists || 0) + 'A';
      }
      return line;
    }
    if (p.role !== 'GK' && (s.goals || s.assists)) {
      return (s.goals || 0) + 'G/' + (s.assists || 0) + 'A';
    }
    return '';
  }
  function initials(name) {
    return String(name || '?').split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join('').toUpperCase();
  }
  function teamKey(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
  }

  /* ---------- skeleton (no prep JSON yet) ---------- */
  function emptyTeam(name) {
    return {
      name: name, shortName: null, colors: null,
      coach: { name: null }, formation: 'n/d',
      predictedXI: Array.from({ length: 11 }, function () { return { number: null, name: null, pos: null }; }),
      confirmedXI: null, squad: [],
      form: null, absences: [], mercatoIn: [], mercatoOut: [], preseason: [], news: [], stories: []
    };
  }
  function skeletonFromFixture(f) {
    return {
      slug: f.slug, generatedAt: null, sources: [],
      competition: { name: f.comp, round: f.round, country: f.country },
      kickoff: f.kickoff || 'n/d',
      venue: { name: has(f.venue) ? f.venue : null, capacity: null, city: null, notes: null },
      referee: { name: null },
      h2h: { recent: [], summary: null },
      storyOfTheMatch: [],
      teams: { home: emptyTeam(f.home), away: emptyTeam(f.away) }
    };
  }

  /* Live client-side football-feed calls were removed when the pipeline moved
     to API-Football (server-side only). The daily prefetch now fills squads,
     coach, form, h2h, injuries, referee and venue; whatever is still missing
     is entered by hand. No API key ships in the page any more. */


  /* ---------- notes (localStorage) ---------- */
  var NKEY = 'mc:' + slug;
  var store = load();
  function load() {
    try { return JSON.parse(localStorage.getItem(NKEY)) || {}; } catch (e) { return {}; }
  }
  function save() {
    try { localStorage.setItem(NKEY, JSON.stringify(store)); } catch (e) {}
    if (window.MC_COLLAB) window.MC_COLLAB.persist(store);
  }
  // Per-user (per-device) state for this match, kept in its own localStorage key
  // and NEVER passed to MC_COLLAB.persist: how the teams are shown (view, names,
  // colours, panel layout, mini pitch) AND the user's own lineup work (XI swaps
  // and subs, bench, formation, dragged positions, the confirm lock, the API
  // lineup). Only notes, numbers, captain, events, manually added players and
  // similar stay in the shared state.
  var MKEY = 'mc:' + slug + ':me';
  var mine = (function () { try { return JSON.parse(localStorage.getItem(MKEY)) || {}; } catch (e) { return {}; } })();
  function saveMine() {
    try { localStorage.setItem(MKEY, JSON.stringify(mine)); } catch (e) {}
    // notes and corrections follow the signed-in user to his other devices (collab.js, table mc_user_state)
    if (window.MC_COLLAB && window.MC_COLLAB.persistMine) window.MC_COLLAB.persistMine();
  }
  var PRIVATE_KEYS = ['view', 'pname', 'discColors', 'panelOrder', 'panelWide', 'panelSlot', 'miniPitchClosed', 'miniPitchWidth',
                      'xi', 'bench', 'formation', 'lineup', 'confirmed', 'apiLineup', 'miniPitchPos', 'notes'];
  // These two used to live in the shared state. Move what THIS device already
  // had into the private bucket once; anything that arrives from the shared
  // state afterwards (another user, an older cached client) is just dropped.
  PRIVATE_KEYS.forEach(function (k) {
    if (store[k] !== undefined) { if (mine[k] === undefined) mine[k] = store[k]; delete store[k]; }
  });
  // The mini pitch's closed flag / position / width used to be shared: a colleague
  // closing or moving it could hide it for everyone. Start everybody visible once.
  if (!mine._mp2) { delete mine.miniPitchClosed; delete mine.miniPitchPos; mine._mp2 = true; }
  saveMine();
  try { localStorage.setItem(NKEY, JSON.stringify(store)); } catch (e) {}
  function dropPrivate(st) { PRIVATE_KEYS.forEach(function (k) { if (st) delete st[k]; }); return st; }

  // Another tab of this browser (the cards screen, or this page twice) changed this match: take its state over, so
  // that the next save from here does not overwrite it with an older copy.
  function connectTabs(data) {
    window.addEventListener('storage', function (e) {
      if (e.key !== NKEY && e.key !== MKEY) return;
      var next;
      try { next = JSON.parse(e.newValue || '{}') || {}; } catch (err) { return; }
      if (e.key === NKEY) store = dropPrivate(next); else mine = next;
      render(data);
    });
  }

  var collaborationStarted = false;
  function connectCollaboration(data) {
    if (collaborationStarted || !window.MC_COLLAB) return;
    collaborationStarted = true;
    // a getter, not `store` itself: the object is replaced whenever a merged state arrives
    window.MC_COLLAB.start(slug, function () { return store; }, function (remoteState) {
      store = dropPrivate(remoteState || {});   // this user's own view/names are not shared
      try { localStorage.setItem(NKEY, JSON.stringify(store)); } catch (e) {}
      render(data);
    }, function () {   // this user's own notes and corrections changed on another device: take them over
      try { mine = JSON.parse(localStorage.getItem(MKEY)) || {}; } catch (e) { mine = {}; }
      render(data);
    });
  }
  // Overlays ONLY the coach's name from the canonical, shared record
  // (mc_entities, via collab.js) onto this match's embedded copy, once, on
  // load. `coach.apiId` only exists on files built after this was added;
  // older files simply have no apiId and this is a silent no-op, keeping the
  // embedded coach as-is. Name-only is deliberate: mc_entities is synced by a
  // deterministic, API-only script (scripts/sync-entities.mjs) with no
  // editorial research behind it, so its career[]/trophies[] are much
  // thinner than what the match-data-json skill writes into the file
  // directly — overlaying the whole object would clobber that research with
  // a worse copy. Name is the one field that genuinely goes stale between a
  // match file's build date and kickoff (the Wagner/Baum, Baines/Moyes bugs
  // from 2026-09), and is cheap to keep fresh this way everywhere at once.
  function afKey(apiId) { return apiId == null ? null : 'af:' + apiId; }
  // Referees have no id from API-Football, so the surname (+ first initial,
  // to cut down on two different referees who happen to share a surname) is
  // the closest thing to a stable identity -- same key derivation as
  // scripts/sync-referee-entities.mjs, duplicated here on purpose (small,
  // pure function; this codebase already duplicates norm()/has() across
  // scripts rather than sharing a module).
  function refKey(name) {
    var n = String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z\s.]/g, '').replace(/\./g, '').trim();
    var tokens = n.split(/\s+/).filter(Boolean);
    if (!tokens.length) return null;
    var surname = tokens[tokens.length - 1];
    var initial = tokens.length > 1 ? tokens[0][0] : '';
    return 'name:' + surname + (initial ? '-' + initial : '');
  }
  function connectEntities(data, fixture) {
    if (!window.MC_COLLAB) return;
    ['home', 'away'].forEach(function (side) {
      var coach = data.teams[side] && data.teams[side].coach;
      if (!coach || coach.apiId == null) return;
      window.MC_COLLAB.getEntity('coach', afKey(coach.apiId)).then(function (entity) {
        if (!entity || !has(entity.name) || entity.name === coach.name) return;
        coach.name = entity.name;
        if (coach._name0 !== undefined) coach._name0 = entity.name;   // keep the "researched" name in step so resetting a local override lands on it
        render(data);
      });
    });
    connectPlayerEntities(data);
    connectRefereeEntity(data);
    connectTeamEntities(data, fixture);
  }
  // Team-level facts (nickname, stadium/city trivia) have no API-Football
  // source -- they're researched once by the AI editorial skill and pushed
  // into mc_entities by scripts/sync-entities.mjs (from docs/data/teams/
  // <teamId>.json). Overlaying them here means a team researched on ONE
  // match immediately shows the same facts on every OTHER match involving
  // that team, without waiting for the prefetch top-up loop to touch each
  // file individually. Fill-only (never overwrites an already-present
  // value): unlike coach.name, these never go stale, so there's nothing to
  // correct, only to backfill.
  function connectTeamEntities(data, fixture) {
    if (!window.MC_COLLAB || !fixture) return;
    var ids = { home: fixture.homeId, away: fixture.awayId };
    var keys = [];
    ['home', 'away'].forEach(function (side) { if (ids[side] != null) keys.push(afKey(ids[side])); });
    if (!keys.length) return;
    window.MC_COLLAB.getEntities('team', keys).then(function (map) {
      var touched = false;
      ['home', 'away'].forEach(function (side) {
        var entity = ids[side] != null && map[afKey(ids[side])];
        if (!entity) return;
        var t = data.teams[side];
        if (t && !has(t.nickname) && has(entity.nickname)) { t.nickname = entity.nickname; touched = true; }
        if (side === 'home' && (!data.venue.stories || !data.venue.stories.length) &&
            entity.venueStories && entity.venueStories.length) {
          data.venue.stories = entity.venueStories; touched = true;
        }
      });
      if (touched) render(data);
    });
  }
  // Same name-only overlay as coaches, batched for every squad/predictedXI/
  // confirmedXI entry that carries an apiId (see scripts/sync-player-entities.mjs
  // and fix-squad-names.mjs, which backfills apiId onto existing files). One
  // round trip for the whole match instead of one query per player.
  function connectPlayerEntities(data) {
    var keys = [];
    ['home', 'away'].forEach(function (side) {
      var t = data.teams[side];
      if (!t) return;
      [t.squad, t.predictedXI, t.confirmedXI, t.substitutes].forEach(function (list) {
        (list || []).forEach(function (p) { if (p && p.apiId != null) keys.push(afKey(p.apiId)); });
      });
    });
    if (!keys.length || !window.MC_COLLAB) return;
    window.MC_COLLAB.getEntities('player', keys).then(function (map) {
      var touched = false;
      ['home', 'away'].forEach(function (side) {
        var t = data.teams[side];
        if (!t) return;
        [t.squad, t.predictedXI, t.confirmedXI, t.substitutes].forEach(function (list) {
          (list || []).forEach(function (p) {
            var entity = p && p.apiId != null && map[afKey(p.apiId)];
            if (!entity || !has(entity.name) || entity.name === p.name) return;
            entityNames[p._name0 !== undefined ? p._name0 : p.name] = entity.name;
            p.name = entity.name;
            if (p._name0 !== undefined) p._name0 = entity.name;
            touched = true;
          });
        });
      });
      if (touched) render(data);
    });
  }
  // Same name-only overlay, keyed by surname+initial instead of apiId (see
  // refKey() above and scripts/sync-referee-entities.mjs). Lower confidence
  // than the apiId-based overlays -- a shared surname could in principle
  // belong to a different referee -- so this only ever proposes a LONGER
  // name for the same surname+initial, never a same-length rewrite, and is
  // named "referee" everywhere so it's easy to disable in one place if it
  // ever misfires.
  function connectRefereeEntity(data) {
    if (!window.MC_COLLAB || !data.referee || !has(data.referee.name)) return;
    var key = refKey(data.referee.name);
    if (!key) return;
    window.MC_COLLAB.getEntity('referee', key).then(function (entity) {
      if (!entity || !has(entity.name) || entity.name === data.referee.name) return;
      if (entity.name.length <= data.referee.name.length) return;
      data.referee.name = entity.name;
      render(data);
    });
  }

  // Notes are private to this browser (the 'notes' private key): a colleague on the same match never sees them.
  function notesFor(id) { return (mine.notes && mine.notes[id]) || []; }
  // one input line -> { kind, text }. A leading -, *, • or – marks a bullet;
  // two markers (--, **) or a 2-space indent marks a sub-bullet.
  function parseNoteLine(raw, dflt) {
    var lead = (raw.match(/^\s*/) || [''])[0].length;
    var s = raw.trim();
    var m2 = s.match(/^([-*]{2}|[-*•–]\s*[-*•–])\s+(.*)$/);
    if (m2) return { kind: 'sub', text: m2[2].trim() };
    var m1 = s.match(/^[-*•–]\s+(.*)$/);
    if (m1) return { kind: lead >= 2 ? 'sub' : 'bullet', text: m1[1].trim() };
    if (lead >= 2 && s) return { kind: 'sub', text: s };
    return { kind: dflt || 'text', text: s };
  }
  function addNote(id, text, kind) {
    var rows = String(text || '').split('\n')
      .map(function (l) { return parseNoteLine(l, kind); })
      .filter(function (r) { return r.text; });
    if (!rows.length) return;
    mine.notes = mine.notes || {};
    var arr = (mine.notes[id] = mine.notes[id] || []);
    rows.forEach(function (r) {
      arr.push({ id: Date.now() + '' + Math.random().toString(36).slice(2, 6), text: r.text, kind: r.kind, ts: Date.now() });
    });
    saveMine();
  }
  function delNote(id, noteId) {
    if (!mine.notes || !mine.notes[id]) return;
    mine.notes[id].forEach(function (n) { if (n.id === noteId) talkForget(n.text); });
    mine.notes[id] = mine.notes[id].filter(function (n) { return n.id !== noteId; });
    saveMine();
  }

  // Reordering of the user's own lines (the notes, and the lines added under a panel). A bullet or a plain line
  // moves together with the sub-bullets under it; a sub-bullet moves on its own. Used by the ↑ ↓ buttons (they also
  // work on a touch screen) and by dragging the ⠿ handle.
  function blockEnd(arr, i) {
    var j = i + 1;
    if (arr[i].kind === 'sub') return j;
    while (j < arr.length && arr[j].kind === 'sub') j++;
    return j;
  }
  function indexOfId(arr, id) {
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return i;
    return -1;
  }
  function moveItem(arr, id, delta) {
    var i = indexOfId(arr, id);
    if (i < 0) return false;
    var end = blockEnd(arr, i), blk = arr.slice(i, end), at;
    if (delta < 0) {
      if (i === 0) return false;
      at = i - 1;
      if (arr[i].kind !== 'sub') while (at > 0 && arr[at].kind === 'sub') at--;
    } else {
      if (end >= arr.length) return false;
      at = (arr[i].kind === 'sub' ? end + 1 : blockEnd(arr, end)) - blk.length;
    }
    arr.splice(i, blk.length);
    Array.prototype.splice.apply(arr, [at, 0].concat(blk));
    return true;
  }
  function moveItemTo(arr, id, targetId, after) {
    var i = indexOfId(arr, id), ti0 = indexOfId(arr, targetId);
    if (i < 0 || ti0 < 0 || id === targetId) return false;
    var end = blockEnd(arr, i);
    if (ti0 >= i && ti0 < end) return false;   // dropped onto itself or onto one of its own sub-bullets
    var blk = arr.slice(i, end), before = arr.slice();
    arr.splice(i, blk.length);
    var ti = indexOfId(arr, targetId);
    var at = after ? (blk[0].kind === 'sub' ? ti + 1 : blockEnd(arr, ti)) : ti;
    Array.prototype.splice.apply(arr, [at, 0].concat(blk));
    return arr.some(function (x, k) { return x !== before[k]; });
  }
  var _rowDrag = null;
  // the ⠿ handle and the ↑ ↓ buttons of one line; `row` is the element that shows the line, `scope` names its list
  function rowMoveControls(row, scope, id, getArr, commit) {
    var grip = el('span', { class: 'row-grip', title: t('notes.drag'), text: '⠿' });
    grip.setAttribute('draggable', 'true');
    grip.addEventListener('dragstart', function (e) {
      _rowDrag = { scope: scope, id: id };
      row.classList.add('row-dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); } catch (err) {}
    });
    grip.addEventListener('dragend', function () {
      _rowDrag = null;
      [].forEach.call(document.querySelectorAll('.row-dragging,.row-drop-before,.row-drop-after'), function (x) { x.classList.remove('row-dragging', 'row-drop-before', 'row-drop-after'); });
    });
    function mine_() { return _rowDrag && _rowDrag.scope === scope && _rowDrag.id !== id; }
    row.addEventListener('dragover', function (e) {
      if (!mine_()) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch (err) {}
      var r = row.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      row.classList.toggle('row-drop-after', after);
      row.classList.toggle('row-drop-before', !after);
    });
    row.addEventListener('dragleave', function () { row.classList.remove('row-drop-before', 'row-drop-after'); });
    row.addEventListener('drop', function (e) {
      if (!mine_()) return;
      e.preventDefault();
      var r = row.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2, from = _rowDrag.id;
      _rowDrag = null;
      if (moveItemTo(getArr(), from, id, after)) commit();
    });
    function mv(delta, glyph, key) {
      return el('button', { class: 'row-mv', type: 'button', title: t(key), text: glyph, onclick: function () { if (moveItem(getArr(), id, delta)) commit(); } });
    }
    return [grip, mv(-1, '↑', 'notes.up'), mv(1, '↓', 'notes.down')];
  }

  function notesBlock(id, label) {
    var wrap = el('div', { class: 'notes' });
    var list = el('div');
    var curKind = 'text';
    var KIND = { text: { pre: '', cls: 'nk-t' }, bullet: { pre: '• ', cls: 'nk-b' }, sub: { pre: '– ', cls: 'nk-s' } };
    function redraw() {
      list.innerHTML = '';
      notesFor(id).forEach(function (n) {
        var k = KIND[n.kind] || KIND.text;
        var row = el('div', { class: 'note ' + k.cls + talkClass(n.text), 'data-talk': talkKey(n.text) });
        row.appendChild(el('span', { class: 'row-text' }, [talkMark(n.text), document.createTextNode(k.pre + n.text)]));
        row.appendChild(el('span', { class: 'row-tools' }, rowMoveControls(row, 'n:' + id, n.id, function () { return notesFor(id); }, function () { saveMine(); redraw(); }).concat([
          el('time', { text: new Date(n.ts).toLocaleString('ro-RO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) }),
          el('button', { text: '✕', title: t('common.delete'), onclick: function () { delNote(id, n.id); redraw(); talkSync(); } })
        ])));
        list.appendChild(row);
      });
    }
    var ta = el('textarea', { placeholder: t('notes.placeholder', { label: label || id }) });
    function commit() { addNote(id, ta.value, curKind); ta.value = ''; redraw(); ta.focus(); }
    var kindBtns = ['text', 'bullet', 'sub'].map(function (k) {
      return el('button', {
        class: 'note-kind' + (k === curKind ? ' on' : ''),
        title: { text: t('notes.kindText'), bullet: t('notes.kindBullet'), sub: t('notes.kindSub') }[k],
        text: { text: '¶', bullet: '•', sub: '–' }[k],
        onclick: function () {
          curKind = k;
          [].forEach.call(kindRow.children, function (b, i) { b.classList.toggle('on', ['text', 'bullet', 'sub'][i] === k); });
          ta.focus();
        }
      });
    });
    var kindRow = el('span', { class: 'note-kinds' }, kindBtns);
    var addBtn = el('button', { text: t('common.add'), onclick: commit });
    ta.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') commit();
    });
    wrap.appendChild(list);
    wrap.appendChild(ta);
    wrap.appendChild(el('div', { class: 'notes-row' }, [kindRow, addBtn]));
    redraw();
    return wrap;
  }

  function exportNotes(data) {
    var lines = [t('export.title', { home: data.teams.home.name, away: data.teams.away.name }),
      '', '_' + (data.competition.name || '') + ' · ' + (data.competition.round || '') + ' · ' + t('export.generatedAt', { when: new Date().toLocaleString(I18N.localeTag()) }) + '_', ''];
    var n = mine.notes || {};
    function nameOf(id) {
      var p = id.split(':');
      if (p[0] === 'match') return t('export.matchGeneral');
      if (p[0] === 'team') return data.teams[p[1]] ? data.teams[p[1]].name : p[1];
      if (p[0] === 'player') {
        var tm = data.teams[p[1]]; var pl = tm && effSquad(data, p[1]).filter(function (x) { return String(x.number) === p[2] || x.name === p[2]; })[0];
        return (pl ? pl.name : p[2]) + ' (' + (tm ? tm.name : p[1]) + ')';
      }
      if (p[0] === 'coach') return t('export.coach', { team: data.teams[p[1]] ? data.teams[p[1]].name : p[1] });
      if (p[0] === 'ref') return t('export.referee');
      return id;
    }
    Object.keys(n).forEach(function (id) {
      if (!n[id] || !n[id].length) return;
      lines.push('## ' + nameOf(id));
      n[id].forEach(function (note) {
        var ind = note.kind === 'sub' ? '  ' : '';
        lines.push(ind + '- ' + note.text + '  \n  ' + ind + '_' + new Date(note.ts).toLocaleString(I18N.localeTag()) + '_');
      });
      lines.push('');
    });
    var px = store.panelExtra || {};
    var pxKeys = Object.keys(px).filter(function (k) { return px[k] && px[k].length; });
    if (pxKeys.length) {
      lines.push('## ' + t('export.addedInfo'));
      pxKeys.forEach(function (k) {
        var head = k.indexOf('teaminfo:') === 0
          ? (data.teams[k.split(':')[1]] ? data.teams[k.split(':')[1]].name : k)
          : k;
        lines.push('', '### ' + head);
        px[k].forEach(function (it) { lines.push('- ' + it.text); });
      });
      lines.push('');
    }
    var blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    var a = el('a', { href: URL.createObjectURL(blob), download: 'notite-' + slug + '.md' });
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------- pitch view (orientation + which team is nearest the viewer) ---------- */
  var view = (mine.view && typeof mine.view === 'object')
    ? { orientation: mine.view.orientation === 'v' ? 'v' : 'h', swapped: !!mine.view.swapped, fullNames: !!mine.view.fullNames, photos: !!mine.view.photos, labelSize: [0, 1, 2].indexOf(mine.view.labelSize) >= 0 ? mine.view.labelSize : 0 }
    : { orientation: 'h', swapped: false, fullNames: false, photos: false, labelSize: 0 };
  function saveView() { mine.view = { orientation: view.orientation, swapped: view.swapped, fullNames: view.fullNames, photos: view.photos, labelSize: view.labelSize }; saveMine(); }

  /* ---------- disc (player node) colours per team ----------
     user override (mine.discColors) wins; then the pack's colors.primary;
     then a default. Applied to the --home / --away CSS vars on <html>. */
  var DISC_DEFAULT = { home: '#6d28d9', away: '#b91c1c' };
  function hex6(v) { return /^#[0-9a-fA-F]{6}$/.test(v || '') ? v : null; }
  function resolveDisc(d, side) {
    var ov = mine.discColors && mine.discColors[side];
    if (hex6(ov)) return ov;
    var c = d.teams[side] && d.teams[side].colors;
    if (c && hex6(c.primary)) return c.primary;
    return DISC_DEFAULT[side];
  }
  // The shirt-number text inside a disc used to be hard-coded white — fine
  // against the default purple/red, invisible against a light custom colour
  // (e.g. a white kit, reported 2026-09-14 on Universitatea Cluj's white
  // discs). Picks dark or light text by the background's perceived
  // brightness instead of assuming it's always dark.
  function inkFor(hex) {
    var h = hex6(hex) || '#000000';
    var r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
    var brightness = (r * 299 + g * 587 + b * 114) / 1000;
    return brightness > 150 ? '#111' : '#fff';
  }
  function applyDiscColors(d) {
    var home = resolveDisc(d, 'home'), away = resolveDisc(d, 'away');
    document.documentElement.style.setProperty('--home', home);
    document.documentElement.style.setProperty('--away', away);
    document.documentElement.style.setProperty('--home-ink', inkFor(home));
    document.documentElement.style.setProperty('--away-ink', inkFor(away));
  }
  function discSwatch(d, side) {
    var inp = el('input', {
      type: 'color', class: 'ds-input', value: resolveDisc(d, side),
      title: t('toolbar.discColorTitle', { team: d.teams[side].name }),
      oninput: function () {
        mine.discColors = mine.discColors || {};
        mine.discColors[side] = inp.value;
        saveMine(); applyDiscColors(d); rerenderPitch(d);
      }
    });
    return el('label', { class: 'disc-swatch' }, [
      el('span', { text: (d.teams[side].shortName || d.teams[side].name).slice(0, 3).toUpperCase() }),
      inp
    ]);
  }

  /* ---------- tactical formation (user override) ----------
     Pick this before placing players into slots: layout() always produces
     exactly 11 points (1 GK + the outfield lines) for any of these, so
     switching formation just reflows whichever 11 slots already exist. */
  var FORMATIONS = ['3-4-3', '3-5-2', '4-1-4-1', '4-2-3-1', '4-3-3', '4-4-2', '4-5-1', '5-3-2', '5-4-1'];
  function baseFormation(d, side) {
    return has(d.teams[side].formation) ? d.teams[side].formation : '4-4-2';
  }
  function effFormation(d, side) {
    return (mine.formation && mine.formation[side]) || baseFormation(d, side);
  }
  function formationSelect(d, side) {
    var cur = effFormation(d, side);
    var opts = FORMATIONS.indexOf(cur) < 0 ? [cur].concat(FORMATIONS) : FORMATIONS;
    var sel = el('select', {
      class: 'formation-select',
      title: 'Sistem tactic — ' + d.teams[side].name,
      onchange: function () {
        mine.formation = mine.formation || {};
        if (sel.value === baseFormation(d, side)) delete mine.formation[side];
        else mine.formation[side] = sel.value;
        if (!Object.keys(mine.formation).length) delete mine.formation;
        saveMine();
        rerenderPitch(d);
      }
    }, opts.map(function (f) { return el('option', { value: f, text: f }); }));
    sel.value = cur;
    return el('label', { class: 'formation-label' }, [
      el('span', { text: (d.teams[side].shortName || d.teams[side].name).slice(0, 3).toUpperCase() }),
      sel
    ]);
  }

  /* Each player is placed by (d, w): d = depth from own goal-line (0.05) to just
     short of halfway (~0.45); w = position across the pitch width (0..1). The
     view transform below turns (d, w) into left/top % for the chosen orientation
     and near/far end. */
  function layout(formation) {
    var counts = [1].concat(String(formation || '4-4-2').split('-')
      .map(function (x) { return parseInt(x, 10) || 0; }).filter(Boolean));
    var rows = counts.length, pts = [];
    counts.forEach(function (nn, ri) {
      var d = rows === 1 ? 0.24 : (0.05 + (ri / (rows - 1)) * 0.40);
      for (var i = 0; i < nn; i++) {
        var span = nn >= 5 ? 0.66 : nn === 4 ? 0.60 : nn === 3 ? 0.52 : 0.36;
        var w = nn === 1 ? 0.5 : (0.5 - span / 2 + (i / (nn - 1)) * span);
        pts.push({ d: d, w: w });
      }
    });
    return pts;
  }

  // (d, w) + near/far end -> {left, top} in %.
  // w runs from the team's own LEFT (0) to its own RIGHT (1), looking towards the
  // opponent's goal. The near team attacks towards the far end, the far team the
  // other way, so the far team is the near team's layout rotated 180 degrees: its
  // d axis AND its w axis are reversed. (Reversing only d would mirror the team --
  // its right back would end up on its left whenever the sides are swapped.)
  function place(pt, isNear) {
    var d = pt.d, w = pt.w;
    if (view.orientation === 'v') {
      return isNear ? { left: w * 100, top: (1 - d) * 100 } : { left: (1 - w) * 100, top: d * 100 };
    }
    return isNear ? { left: d * 100, top: w * 100 } : { left: (1 - d) * 100, top: (1 - w) * 100 };
  }
  // inverse of place(): left/top % (0..100) back to orientation-independent (d, w)
  function unplace(left, top, isNear) {
    var L = left / 100, T = top / 100;
    if (view.orientation === 'v') {
      return isNear ? { d: 1 - T, w: L } : { d: T, w: 1 - L };
    }
    return isNear ? { d: L, w: T } : { d: 1 - L, w: 1 - T };
  }
  // Left-to-right rank of a position label, from the team's own point of view.
  var LAT_RANK = {
    LWB: -4, LB: -4, LM: -4, LW: -4,
    LCB: -2, LCM: -2, LF: -2, LST: -2,
    CB: 0, DM: 0, CM: 0, CAM: 0, ST: 0,
    RCB: 2, RCM: 2, RF: 2, RST: 2,
    RB: 4, RWB: 4, RM: 4, RW: 4
  };
  // One layout point per XI slot. The XI is listed line by line (GK, then the lines of
  // the formation) but the order WITHIN a line differs between sources -- some packs
  // list right-to-left (Arsenal: RB, RCB, LCB, LB, which is also the API's grid order),
  // others left-to-right -- so each line is arranged by the players' own position
  // labels (LB left, RB right...). A line whose labels are not all known falls back
  // to the right-to-left order the API uses, i.e. reversed.
  function slotPoints(xi, formation) {
    var pts = layout(formation);
    var counts = [1].concat(String(formation || '4-4-2').split('-').map(function (x) { return parseInt(x, 10) || 0; }).filter(Boolean));
    var out = new Array(xi.length);
    var start = 0;
    counts.forEach(function (n) {
      var idx = [];
      for (var k = 0; k < n; k++) idx.push(start + k);
      if (n > 1) {
        var ranks = idx.map(function (i) { var sl = xi[i]; return sl && LAT_RANK[String(sl.pos || '').toUpperCase()]; });
        if (ranks.every(function (r) { return r !== undefined; })) {
          idx.sort(function (a, b) { return ranks[a - start] - ranks[b - start] || a - b; });
        } else {
          idx.reverse();
        }
      }
      idx.forEach(function (slotIndex, j) { out[slotIndex] = pts[start + j]; });
      start += n;
    });
    return out;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- who is on the pitch (lineup overrides) ---------- */
  // apiId-first, like playerByNameOrNum(): two different players sharing a
  // shirt number (a real case -- reported 2026-09 on Paris FC, #15 Mbemba/
  // Koleosho) must never resolve to "the same player" just because the
  // number matches. Falls back to number/name only for manually-added
  // players, who have no apiId.
  function sameP(a, b) {
    if (!a || !b) return false;
    if (a.apiId != null && b.apiId != null) return a.apiId === b.apiId;
    if (a.number != null && b.number != null) return a.number === b.number;
    return a.name === b.name;
  }
  function keyOf(p) {
    if (!p) return 's';
    if (p.apiId != null) return 'a' + p.apiId;
    return p.number != null ? 'n' + p.number : 's' + p.name;
  }
  // squad plus any players added by hand (see openAddPlayer)
  function effSquad(d, side) {
    return (d.teams[side].squad || []).concat((store.manualSquad && store.manualSquad[side]) || []);
  }
  function addManualPlayer(side, player) {
    store.manualSquad = store.manualSquad || {};
    store.manualSquad[side] = store.manualSquad[side] || [];
    store.manualSquad[side].push(player);
    save();
  }
  // Manually-entered referee/coach/venue (store.manual) win over whatever the
  // skeleton/prep/live data has — applied fresh on every render() call.
  function applyManualOverlay(d) {
    var man = store.manual;
    // The referee from the data is kept aside so removing a manual one brings it back.
    if (man && man.referee) {
      if (d._ref0 === undefined) d._ref0 = d.referee || null;
      d.referee = man.referee;
    } else if (d._ref0 !== undefined) {
      d.referee = d._ref0;
      delete d._ref0;
    }
    if (!man) return;
    if (man.venue) d.venue = man.venue;
    ['home', 'away'].forEach(function (side) {
      if (man.coach && man.coach[side]) d.teams[side].coach = man.coach[side];
    });
  }
  // Per-player shirt-number overrides (store.pnum[side][name]) — for numbers that
  // are missing or have changed. Keyed by name (stable), applied every render().
  function applyPnum(d) {
    var pn = store.pnum;
    if (!pn) return;
    ['home', 'away'].forEach(function (side) {
      var map = pn[side];
      if (!map) return;
      var set = function (o) {
        if (!o || o.name == null || !Object.prototype.hasOwnProperty.call(map, o.name)) return;
        if (o._num0 === undefined) o._num0 = o.number;   // remember the pristine number
        o.number = map[o.name];
      };
      (d.teams[side].squad || []).forEach(set);
      (d.teams[side].predictedXI || []).forEach(set);
      (d.teams[side].confirmedXI || []).forEach(set);
      (store.manualSquad && store.manualSquad[side] || []).forEach(set);
      var xi = mine.xi && mine.xi[side];
      if (xi) Object.keys(xi).forEach(function (k) { set(xi[k]); });
    });
  }
  // researched name -> display name, rebuilt by applyPname() on every render().
  // Squad/XI/bench entries are objects and get renamed in place; the lineups and
  // events of PAST matches (H2H / form-guide details) are plain strings with no
  // object to rename, so they go through nm() instead.
  var nameMap = Object.create(null);
  // researched name -> shared entity name (mc_entities, incl. user corrections),
  // filled by connectPlayerEntities() so past-match strings follow it too.
  var entityNames = Object.create(null);
  // names typed by this user: shown exactly as typed, never cut down to "initial + surname" (see shortName)
  var chosenNames = Object.create(null);
  function nm(n) {
    if (n == null) return n;
    if (nameMap[n] !== undefined) return nameMap[n];
    return entityNames[n] !== undefined ? entityNames[n] : n;
  }
  // Per-coach display name (store.cname[side]) -- same idea for the head coach,
  // applied every render() so a researched/API name that is abbreviated
  // ("L. Rosenior") or longer than wanted can be replaced.
  function applyCname(d) {
    var cn = store.cname || {};
    ['home', 'away'].forEach(function (side) {
      var c = d.teams[side].coach;
      if (!c) return;
      if (cn[side]) {
        if (c._name0 === undefined) c._name0 = c.name;
        c.name = cn[side];
      } else if (c._name0 !== undefined) {
        c.name = c._name0;
      }
    });
  }
  // Per-player display-name overrides (mine.pname[side][keyOf(p)], private to this user) — lets the
  // user show something other than the researched name (a nickname, a
  // correction) everywhere the player appears, without touching the source
  // data. Keyed by keyOf() (number-first, falls back to the pristine name) so
  // the override survives a later number edit. Applied every render(), right
  // after applyPnum so keyOf() already reflects any number override.
  function applyPname(d) {
    var pn = mine.pname || {};
    nameMap = Object.create(null);
    chosenNames = Object.create(null);
    ['home', 'away'].forEach(function (side) {
      var map = pn[side] || {};
      Object.keys(map).forEach(function (k) { if (k !== '@coach') chosenNames[map[k]] = true; });
      var squadAll = effSquad(d, side);
      // Manual XI swaps / subs (mine.xi) are snapshots {number, name, pos} saved
      // WITHOUT apiId, so keyOf() gave them a number key that never matched the
      // apiId key an override is stored under -- a swapped-in player kept his
      // long researched name on the pitch and also showed up on the bench.
      // Link such a snapshot back to its squad player (number + name first,
      // then name alone) and adopt his apiId.
      var link = function (o) {
        if (!o || o.apiId != null || o.name == null) return null;
        var same = function (p) { return p.name === o.name || p._name0 === o.name; };
        var ref = squadAll.filter(function (p) { return p.number === o.number && same(p); })[0] || squadAll.filter(same)[0];
        if (ref && ref.apiId != null) o.apiId = ref.apiId;
        return ref || null;
      };
      var set = function (o) {
        if (!o) return;
        var ref = link(o);
        var k = keyOf(o);
        if (Object.prototype.hasOwnProperty.call(map, k)) {
          if (o._name0 === undefined) o._name0 = ref ? (ref._name0 !== undefined ? ref._name0 : ref.name) : o.name;   // remember the researched name
          o.name = map[k];
          nameMap[o._name0] = o.name;
        } else if (o._name0 !== undefined) {
          o.name = o._name0;   // override was cleared -- restore the researched name
        }
      };
      (d.teams[side].squad || []).forEach(set);
      (d.teams[side].predictedXI || []).forEach(set);
      (d.teams[side].confirmedXI || []).forEach(set);
      (d.teams[side].substitutes || []).forEach(set);
      (store.manualSquad && store.manualSquad[side] || []).forEach(set);
      var xi = mine.xi && mine.xi[side];
      if (xi) Object.keys(xi).forEach(function (k) { set(xi[k]); });
    });
  }
  /* ---------- lineup from API-Football (button) ----------
     The browser never talks to api-sports.io itself (that would publish the API
     key): the button asks a Supabase Edge Function (supabase/functions/api-lineups)
     which holds the key. If that function isn't reachable, it falls back to the
     lineup the fetch-confirmed-lineups workflow already wrote into the published
     match file. Either way the result is stored in the SHARED state
     (mine.apiLineup[side], private to this user like every lineup edit) and
     re-applied on every render by
     applyApiLineup(), which also marks the team as API-confirmed. */
  var POS_FROM_LETTER = { G: 'GK', D: 'DEF', M: 'MID', F: 'ATT' };
  // API lineup names are "K. Trapp" (initial + surname). The squad entry has the
  // given names, but often more of them than anyone says ("Yvon Landry Mvogo
  // Nganoma"), and shortName() would then pick the wrong surname. So combine: the
  // squad's given name that starts with the API's initial + the API's surname.
  function lineupName(apiName, ref) {
    var m = /^(\S)\.\s+(.+)$/.exec(apiName || '');
    var base = ref ? (ref._name0 !== undefined ? ref._name0 : ref.name) : null;
    if (!m || !base) return apiName || base;
    var plain = function (x) { return String(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); };
    var tokens = String(base).split(/\s+/);
    var given = tokens.filter(function (x, i) { return i < tokens.length - 1 && plain(x.charAt(0)) === plain(m[1]); })[0];
    return given ? given + ' ' + m[2] : apiName;
  }
  // Squad entry for a player of the backup source: surname (+ shirt number), or a unique surname.
  function squadMatch(squad, sl) {
    var norm = function (x) { return String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’`]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length > 1; }); };
    var hit = function (a, b) {
      if (a === b) return true;
      var n = Math.min(a.length, b.length), i = 0;
      if (n < 4) return false;
      while (i < n && a.charAt(i) === b.charAt(i)) i++;
      return i >= 4;
    };
    var pt = norm(sl.name), last = pt[pt.length - 1];
    if (!last) return null;
    var cands = squad.filter(function (p) { return norm(p.name).some(function (t) { return hit(t, last); }); });
    var sameNo = cands.filter(function (p) { return sl.number != null && p.number === sl.number; });
    if (sameNo.length === 1) return sameNo[0];
    if (cands.length === 1) return cands[0];
    var both = cands.filter(function (p) { return pt.filter(function (t) { return norm(p.name).some(function (u) { return hit(t, u); }); }).length >= 2; });
    return both.length === 1 ? both[0] : null;
  }
  function applyApiLineup(d) {
    var al = mine.apiLineup;
    if (!al) return;
    if ([mendApiOrder(al.home), mendApiOrder(al.away)].some(Boolean)) saveMine();
    ['home', 'away'].forEach(function (side) {
      var a = al[side], tm = d.teams[side];
      if (!a || !a.xi || a.xi.length !== 11 || !tm) return;
      tm.squad = tm.squad || [];
      var viaEspn = a.source === 'espn';
      var conv = function (sl) {
        // the backup source (ESPN) has no API-Football ids: find the player in the squad by name / number
        var ref = sl.apiId != null ? tm.squad.filter(function (p) { return p.apiId === sl.apiId; })[0] : (viaEspn ? squadMatch(tm.squad, sl) : null);
        if (!ref && viaEspn && sl.apiId == null) {
          ref = { apiId: null, number: sl.number != null ? sl.number : null, name: sl.name, role: POS_FROM_LETTER[sl.pos] || 'MID',
                  pos: null, status: 'available', statusNote: null, _fromApiLineup: true };
          tm.squad.push(ref);
        }
        if (!ref && sl.apiId != null) {
          // a player on the official sheet who isn't in the squad file yet: add a
          // minimal entry so his card opens (appended, so translation indexes hold)
          ref = { apiId: sl.apiId, number: sl.number != null ? sl.number : null, name: sl.name, role: POS_FROM_LETTER[sl.pos] || 'MID',
                  pos: null, status: 'available', statusNote: null, _fromApiLineup: true };
          tm.squad.push(ref);
        }
        return {
          apiId: ref && ref.apiId != null ? ref.apiId : sl.apiId,
          number: sl.number != null ? sl.number : (ref ? ref.number : null),
          // ESPN spells names its own way: the squad's name is the one the rest of the page uses
          name: viaEspn && ref ? (ref._name0 !== undefined ? ref._name0 : ref.name) : lineupName(sl.name, ref),
          // the backup's position label (RCB, LCM...) is what the pitch uses to order a line; the API's letters are not
          pos: (viaEspn && (sl.pos === 'GK' || LAT_RANK[String(sl.pos || '').toUpperCase()] !== undefined) ? sl.pos : null) ||
               (ref && ref.pos) || POS_FROM_LETTER[sl.pos] || sl.pos || null
        };
      };
      tm.confirmedXI = a.xi.map(conv);
      tm.predictedXI = a.xi.map(conv);
      tm.substitutes = (a.subs || []).map(conv);
      if (has(a.formation)) tm.formation = a.formation;
      tm._apiAt = a.fetchedAt || null;
      tm._apiSource = a.source || 'api';
    });
  }
  // API-Football's grid is "row:column" with the columns counted from the team's LEFT (checked on 28 Nov 2026: Dalot
  // 2:4, Lisandro Martinez 2:1). The pages want each line right to left, the order of the API's own player list.
  function gridKey(sl) {
    var m = /^(\d+):(\d+)$/.exec(sl.grid || '');
    return m ? parseInt(m[1], 10) * 100 - parseInt(m[2], 10) : 0;
  }
  // A lineup stored by the button before that fix has every line mirrored: turn each line round, once.
  function mendApiOrder(a) {
    if (!a || a.order === 2 || a.source !== 'api' || !a.xi || a.xi.length !== 11 || !has(a.formation)) return false;
    var start = 1, out = [a.xi[0]];
    String(a.formation).split('-').forEach(function (x) { var n = parseInt(x, 10) || 0; out = out.concat(a.xi.slice(start, start + n).reverse()); start += n; });
    if (out.length !== 11) return false;
    a.xi = out; a.order = 2;
    return true;
  }
  function slotsOf(list) {
    var out = (list || []).map(function (x, i) {
      return { apiId: x.apiId != null ? x.apiId : (x.id != null ? x.id : null), number: x.number != null ? x.number : null,
               name: x.name, pos: x.pos || null, grid: x.grid || null, _i: i };
    });
    // rows from the goalkeeper outwards, each line right to left (see gridKey); no grid (published file) = keep order
    if (out.some(function (x) { return x.grid; })) out.sort(function (a, b) { return gridKey(a) - gridKey(b) || a._i - b._i; });
    return out.map(function (x) { return { apiId: x.apiId, number: x.number, name: x.name, pos: x.pos }; });
  }
  function lineupsFromApi(data, fx) {
    var out = {};
    (data.teams || []).forEach(function (row) {
      var side = row.teamId === fx.homeId ? 'home' : row.teamId === fx.awayId ? 'away' : null;
      if (side && row.startXI && row.startXI.length === 11) {
        out[side] = { fetchedAt: data.fetchedAt || new Date().toISOString(), source: data.source === 'espn' ? 'espn' : 'api', order: 2, formation: row.formation || null,
                      approx: !!row.approx, apiProblem: data.apiProblem || null, xi: slotsOf(row.startXI), subs: slotsOf(row.substitutes) };
      }
    });
    return out.home && out.away ? out : null;
  }
  function lineupsFromPublished() {
    return fetch('data/matches/' + encodeURIComponent(slug) + '.json?_=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (doc) {
        if (!doc || !doc.teams) return null;
        decodeEntitiesDeep(doc);
        var out = {};
        ['home', 'away'].forEach(function (side) {
          var tm = doc.teams[side];
          if (tm && tm.confirmedXI && tm.confirmedXI.length === 11) {
            out[side] = { fetchedAt: null, source: 'published', formation: tm.formation || null, xi: slotsOf(tm.confirmedXI), subs: slotsOf(tm.substitutes) };
          }
        });
        return out.home && out.away ? out : null;
      }).catch(function () { return null; });
  }
  function hasManualLineup() {
    var xiEdits = ['home', 'away'].some(function (side) {
      var m = mine.xi && mine.xi[side];
      return m && Object.keys(m).some(function (i) { return m[i] && m[i].kind !== 'sub'; });
    });
    var bench = mine.bench && Object.keys(mine.bench).length;
    var form = mine.formation && Object.keys(mine.formation).length;
    return !!(xiEdits || bench || form);
  }
  // Manual edits of the XI / bench / formation give way to the official sheet.
  // In-match substitutions (kind 'sub', with a minute) are match history, not
  // lineup edits, so they stay.
  function clearManualLineup(side) {
    if (mine.formation) { delete mine.formation[side]; if (!Object.keys(mine.formation).length) delete mine.formation; }
    if (mine.xi && mine.xi[side]) {
      Object.keys(mine.xi[side]).forEach(function (i) { if (mine.xi[side][i] && mine.xi[side][i].kind !== 'sub') delete mine.xi[side][i]; });
      if (!Object.keys(mine.xi[side]).length) delete mine.xi[side];
      if (!Object.keys(mine.xi).length) delete mine.xi;
    }
    if (mine.bench) { delete mine.bench[side]; if (!Object.keys(mine.bench).length) delete mine.bench; }
  }
  var lineupBusy = false, lineupStatus = null;
  function timeLabel(iso) {
    try { return new Date(iso).toLocaleTimeString(I18N.getLang(), { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; }
  }
  function refreshLineups(d) {
    if (lineupBusy) return;
    lineupBusy = true;
    var finish = function (text, kind) { lineupBusy = false; lineupStatus = text ? { text: text, kind: kind || 'info' } : null; render(d); };
    lineupStatus = { text: t('lineup.loading'), kind: 'busy' };
    render(d);
    var fx = curFixture;
    var canAsk = fx && fx.eventId != null && window.MC_COLLAB && window.MC_COLLAB.fetchApiLineups;
    // the match, for the backup source the function falls back to when API-Football cannot answer
    var backup = fx ? { kickoff: fx.kickoff, home: fx.home, away: fx.away, homeId: fx.homeId, awayId: fx.awayId } : null;
    (canAsk ? window.MC_COLLAB.fetchApiLineups(fx.eventId, backup) : Promise.resolve({ ok: false, reason: 'not_configured' }))
      .then(function (r) {
        if (r.ok && r.data && !r.data.published) { finish(t('lineup.notPublished'), 'warn'); return null; }
        var fromApi = r.ok ? lineupsFromApi(r.data, fx) : null;
        return fromApi ? fromApi : lineupsFromPublished().then(function (pub) {
          if (!pub) finish(r.reason === 'not_signed_in' ? t('lineup.needSignIn') : t('lineup.unavailable'), 'warn');
          return pub;
        });
      })
      .then(function (res) {
        if (!res) return;
        if (hasManualLineup() && !window.confirm(t('lineup.confirmOverwrite'))) { finish(null); return; }
        mine.apiLineup = mine.apiLineup || {};
        mine.confirmed = mine.confirmed || {};
        ['home', 'away'].forEach(function (side) {
          clearManualLineup(side);
          mine.apiLineup[side] = decodeEntitiesDeep(res[side]);
          mine.confirmed[side] = true;   // official sheet = final, same lock as the manual "confirm" tick
        });
        saveMine();
        finish(res.home.source === 'api' ? t('lineup.doneApi', { time: timeLabel(res.home.fetchedAt) })
          : res.home.source === 'espn' ? t('lineup.doneEspn', { time: timeLabel(res.home.fetchedAt) }) + (res.home.approx || res.away.approx ? ' ' + t('lineup.espnApprox') : '')
          : t('lineup.doneFile'), 'ok');
      })
      .catch(function () { finish(t('lineup.unavailable'), 'warn'); });
  }

  /* ---------- in-browser translation (Chrome's built-in Translator API) ----------
     When the chosen language has no translation file for this match (the
     server-side pipeline hasn't produced one), a button translates the
     Romanian editorial text on this device with the browser's own on-device
     model. Nothing is sent to a server and no key or credit is involved. The
     result has exactly the shape of a <slug>.i18n.json language block, so the
     normal applyI18nOverlay() shows it; it is flagged _machine, cached in
     localStorage (valid while the Romanian source is unchanged) and dropped as
     soon as a real translation file exists. Career strings are NOT machine
     translated (club names would get mangled): only their connecting words. */
  var BT_WORDS = {
    en: { prezent: 'present', 'împrumut': 'loan' },
    de: { prezent: 'heute', 'împrumut': 'Leihe' },
    it: { prezent: 'presente', 'împrumut': 'prestito' },
    fr: { prezent: 'présent', 'împrumut': 'prêt' }
  };
  var btState = { busy: false, text: '', kind: 'info' };
  function btSrc(o, k) {
    if (!o) return undefined;
    var b = o['_ro$' + k];
    return b !== undefined ? b : o[k];
  }
  function btArr(o, k) { var v = btSrc(o, k); return Array.isArray(v) ? v : []; }
  // Same field list as scripts/translate-match-data-openrouter.mjs collectUnits()
  // and applyI18nOverlay() above, read from the Romanian originals.
  function btUnits(d) {
    var units = [];
    var add = function (path, text, kind) {
      if (typeof text === 'string' && text.trim() && text.trim() !== 'n/d') units.push({ path: path, text: text, kind: kind || 'text' });
    };
    btArr(d, 'storyOfTheMatch').forEach(function (s, i) { add(['storyOfTheMatch', i], s); });
    if (d.h2h) add(['h2h', 'summary'], btSrc(d.h2h, 'summary'));
    if (d.referee) add(['referee', 'history'], btSrc(d.referee, 'history'));
    if (d.referee) btArr(d.referee, 'funfacts').forEach(function (f, i) { add(['referee', 'funfacts', i], f); });
    if (d.venue) {
      add(['venue', 'notes'], btSrc(d.venue, 'notes'));
      add(['venue', 'cityInfo'], btSrc(d.venue, 'cityInfo'));
      btArr(d.venue, 'stories').forEach(function (s, i) { add(['venue', 'stories', i], s); });
    }
    (d.commentatorResearch || []).forEach(function (c, i) {
      add(['commentatorResearch', i, 'topic'], btSrc(c, 'topic'));
      add(['commentatorResearch', i, 'fact'], btSrc(c, 'fact'));
    });
    ['home', 'away'].forEach(function (side) {
      var team = d.teams && d.teams[side];
      if (!team) return;
      if (team.coach && Array.isArray(team.coach.career)) {
        team.coach.career.forEach(function (c, i) { add(['teams', side, 'coach', 'career', i], btSrc(c, 'note')); });
      }
      (team.news || []).forEach(function (n, i) { add(['teams', side, 'news', i], btSrc(n, 'text')); });
      (team.pressQuotes || []).forEach(function (q, i) { add(['teams', side, 'pressQuotes', i], btSrc(q, 'text')); });
      btArr(team, 'clubFacts').forEach(function (f, i) { add(['teams', side, 'clubFacts', i], f); });
      if (team.coach) btArr(team.coach, 'funfacts').forEach(function (f, i) { add(['teams', side, 'coach', 'funfacts', i], f); });
      (team.stories || []).forEach(function (s, i) {
        add(['teams', side, 'stories', i, 'title'], btSrc(s, 'title'));
        btArr(s, 'bullets').forEach(function (b, j) { add(['teams', side, 'stories', i, 'bullets', j], b); });
      });
      (team.squad || []).forEach(function (p, i) {
        add(['teams', side, 'squad', i, 'funfact'], btSrc(p, 'funfact'));
        btArr(p, 'funfacts').forEach(function (f, j) { add(['teams', side, 'squad', i, 'funfacts', j], f); });
        add(['teams', side, 'squad', i, 'linkLine'], btSrc(p, 'linkLine'));
        add(['teams', side, 'squad', i, 'career'], btSrc(p, 'career'), 'career');
        add(['teams', side, 'squad', i, 'lastSeason'], btSrc(p, 'lastSeason'));
        add(['teams', side, 'squad', i, 'statusNote'], btSrc(p, 'statusNote'));
      });
    });
    return units;
  }
  // Every array must keep the source length (the overlay maps by index), so
  // start from a skeleton of nulls -- same as the server script's buildSkeleton().
  function btSkeleton(d) {
    var out = {};
    if (Array.isArray(btSrc(d, 'storyOfTheMatch'))) out.storyOfTheMatch = btArr(d, 'storyOfTheMatch').map(function () { return null; });
    if (d.h2h) out.h2h = { summary: null };
    if (d.referee) out.referee = { history: null };
    if (d.venue) {
      out.venue = { notes: null };
      if (typeof btSrc(d.venue, 'cityInfo') === 'string' && btSrc(d.venue, 'cityInfo').trim()) out.venue.cityInfo = null;
      if (Array.isArray(btSrc(d.venue, 'stories'))) out.venue.stories = btArr(d.venue, 'stories').map(function () { return null; });
    }
    if (d.referee && Array.isArray(btSrc(d.referee, 'funfacts'))) out.referee.funfacts = btArr(d.referee, 'funfacts').map(function () { return null; });
    if (Array.isArray(d.commentatorResearch)) out.commentatorResearch = d.commentatorResearch.map(function () { return { topic: null, fact: null }; });
    out.teams = {};
    ['home', 'away'].forEach(function (side) {
      var team = d.teams && d.teams[side];
      if (!team) return;
      var o = {};
      if (team.coach && (Array.isArray(team.coach.career) || Array.isArray(btSrc(team.coach, 'funfacts')))) {
        o.coach = {};
        if (Array.isArray(team.coach.career)) o.coach.career = team.coach.career.map(function () { return null; });
        if (Array.isArray(btSrc(team.coach, 'funfacts'))) o.coach.funfacts = btArr(team.coach, 'funfacts').map(function () { return null; });
      }
      if (Array.isArray(team.news)) o.news = team.news.map(function () { return null; });
      if (Array.isArray(team.pressQuotes)) o.pressQuotes = team.pressQuotes.map(function () { return null; });
      if (Array.isArray(team.clubFacts)) o.clubFacts = team.clubFacts.map(function () { return null; });
      if (Array.isArray(team.stories)) o.stories = team.stories.map(function (s) {
        return { title: null, bullets: btArr(s, 'bullets').map(function () { return null; }) };
      });
      if (Array.isArray(team.squad)) o.squad = team.squad.map(function (p) {
        return { funfact: null, funfacts: btArr(p, 'funfacts').map(function () { return null; }), linkLine: null, career: null, lastSeason: null, statusNote: null };
      });
      out.teams[side] = o;
    });
    return out;
  }
  function btSet(root, path, value) {
    var node = root;
    for (var i = 0; i < path.length - 1; i++) node = node[path[i]];
    node[path[path.length - 1]] = value;
  }
  function btHash(units) {
    var h = 5381;
    units.forEach(function (u) {
      var s = u.text;
      for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    });
    return units.length + ':' + h;
  }
  function btCareer(text, lang) {
    var w = BT_WORDS[lang] || {};
    return text.replace(/prezent|împrumut/g, function (m) { return w[m] || m; });
  }
  var BT_KEY = function (lang) { return 'mc:bt:' + slug + ':' + lang; };
  // Re-attach a cached machine translation to i18nDoc (render pipeline, before
  // applyI18nOverlay). Skipped as soon as a real translation file exists.
  function btLoadCache(d) {
    var lang = I18N.getLang();
    if (lang === 'ro' || (i18nDoc && i18nDoc[lang])) return;
    var raw; try { raw = localStorage.getItem(BT_KEY(lang)); } catch (e) { raw = null; }
    if (!raw) return;
    try {
      var c = JSON.parse(raw);
      if (c && c.doc && c.h === btHash(btUnits(d))) { i18nDoc = i18nDoc || {}; i18nDoc[lang] = c.doc; }
    } catch (e) { /* unreadable cache: ignore */ }
  }
  function btSetStatus(text, kind) {
    btState.text = text; btState.kind = kind || 'info';
    var el0 = document.querySelector('.bt-status');
    if (el0) { el0.textContent = text; el0.className = 'lineup-status bt-status ' + btState.kind; }
  }
  function btClear(d, lang) {
    if (i18nDoc && i18nDoc[lang] && i18nDoc[lang]._machine) delete i18nDoc[lang];
    try { localStorage.removeItem(BT_KEY(lang)); } catch (e) {}
    btState = { busy: false, text: '', kind: 'info' };
    render(d);
  }
  function btStart(d, lang) {
    if (btState.busy) return;
    var T = self.Translator;
    if (!T || typeof T.create !== 'function') { btState = { busy: false, text: t('tr.unsupported'), kind: 'warn' }; render(d); return; }
    btState = { busy: true, text: t('tr.progress', { done: 0, total: '…' }), kind: 'busy' };
    render(d);
    var units = btUnits(d);
    var made = [];   // translators to chain: ro -> lang, or ro -> en -> lang
    var onDl = function (e) { btSetStatus(t('tr.downloading', { pct: Math.round((e.loaded || 0) * 100) }), 'busy'); };
    // An API that exists but never answers (some embedded browsers) must not leave
    // the button spinning forever.
    var within = function (p, ms) {
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () { reject(new Error('timeout')); }, ms);
        p.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
      });
    };
    var make = function (from, to) {
      return within(T.availability({ sourceLanguage: from, targetLanguage: to }), 8000).then(function (a) {
        if (a === 'unavailable') return null;
        return T.create({ sourceLanguage: from, targetLanguage: to, monitor: function (m) { m.addEventListener('downloadprogress', onDl); } });
      });
    };
    // create() needs the click's user activation when a model must be downloaded,
    // so it is started right here, synchronously, before any other await.
    var direct = make('ro', lang);
    direct.then(function (tr) {
      if (tr) return [tr];
      if (lang === 'en') return null;
      return Promise.all([make('ro', 'en'), make('en', lang)]).then(function (pair) { return pair[0] && pair[1] ? pair : null; });
    }).then(function (chain) {
      if (!chain) { btState = { busy: false, text: t('tr.pairUnavailable'), kind: 'warn' }; render(d); return; }
      made = chain;
      var run = function (text) {
        return made.reduce(function (p, tr) { return p.then(function (x) { return within(tr.translate(x), 30000); }); }, Promise.resolve(text));
      };
      var out = btSkeleton(d);
      var done = 0, next = 0, total = units.filter(function (u) { return u.kind !== 'career'; }).length;
      var worker = function () {
        if (next >= units.length) return Promise.resolve();
        var u = units[next++];
        if (u.kind === 'career') { btSet(out, u.path, btCareer(u.text, lang)); return worker(); }
        return run(u.text).then(function (res) {
          btSet(out, u.path, String(res || '').trim() || null);
          done++;
          if (done % 5 === 0 || done === total) btSetStatus(t('tr.progress', { done: done, total: total }), 'busy');
        }).then(worker);
      };
      var pool = []; for (var k = 0; k < 6; k++) pool.push(worker());
      return Promise.all(pool).then(function () {
        out._machine = true;
        i18nDoc = i18nDoc || {};
        i18nDoc[lang] = out;
        try { localStorage.setItem(BT_KEY(lang), JSON.stringify({ h: btHash(units), doc: out })); } catch (e) {}
        btState = { busy: false, text: '', kind: 'info' };
        render(d);
      });
    }).catch(function () {
      btState = { busy: false, text: t('tr.error'), kind: 'warn' };
      render(d);
    });
  }

  // Overlays translated editorial text (i18nDoc[lang]) onto the Romanian
  // source doc, applied fresh on every render() call — same pattern as
  // applyManualOverlay/applyPnum/applyPname above. Every translated array
  // must line up POSITIONALLY with its Romanian source array (see the
  // match-i18n-json skill); this only ever reads by index, never by
  // content, so a translation file with the right shape is required.
  // Backs up the original Romanian value the first time a field is
  // overridden (so switching back to 'ro', or to a language the file
  // doesn't cover, restores it) — mirrors _name0/_num0 above.
  function applyI18nOverlay(d) {
    var lang = I18N.getLang();
    var tr = lang !== 'ro' && i18nDoc ? i18nDoc[lang] : null;
    function field(obj, key, val) {
      if (!obj) return;
      var bk = '_ro$' + key;
      if (val) {
        if (obj[bk] === undefined) obj[bk] = obj[key] !== undefined ? obj[key] : null;
        obj[key] = val;
      } else if (obj[bk] !== undefined) {
        obj[key] = obj[bk];
      }
    }
    // storyOfTheMatch[] / venue.stories[] are arrays of bare strings -- no
    // per-item object to hang a backup marker on, so back up the whole
    // array on the parent instead.
    function stringArrayField(parent, key, trArr) {
      if (!parent || !Array.isArray(parent[key])) return;
      var bk = '_ro$' + key;
      if (trArr) {
        if (parent[bk] === undefined) parent[bk] = parent[key];
        parent[key] = parent[bk].map(function (s, i) { return (trArr[i] != null && trArr[i] !== '') ? trArr[i] : s; });
      } else if (parent[bk] !== undefined) {
        parent[key] = parent[bk];
      }
    }
    stringArrayField(d, 'storyOfTheMatch', tr && tr.storyOfTheMatch);
    field(d.h2h, 'summary', tr && tr.h2h && tr.h2h.summary);
    field(d.referee, 'history', tr && tr.referee && tr.referee.history);
    if (d.referee) stringArrayField(d.referee, 'funfacts', tr && tr.referee && tr.referee.funfacts);
    if (d.venue) {
      field(d.venue, 'notes', tr && tr.venue && tr.venue.notes);
      field(d.venue, 'cityInfo', tr && tr.venue && tr.venue.cityInfo);
      stringArrayField(d.venue, 'stories', tr && tr.venue && tr.venue.stories);
    }
    if (d.commentatorResearch) {
      d.commentatorResearch.forEach(function (c, i) {
        var tc = tr && tr.commentatorResearch && tr.commentatorResearch[i];
        field(c, 'topic', tc && tc.topic);
        field(c, 'fact', tc && tc.fact);
      });
    }
    ['home', 'away'].forEach(function (side) {
      var team = d.teams[side];
      var tt = tr && tr.teams && tr.teams[side];
      if (team.coach && team.coach.career) {
        team.coach.career.forEach(function (c, i) {
          field(c, 'note', tt && tt.coach && tt.coach.career && tt.coach.career[i]);
        });
      }
      (team.news || []).forEach(function (n, i) {
        field(n, 'text', tt && tt.news && tt.news[i]);
      });
      (team.pressQuotes || []).forEach(function (q, i) {
        field(q, 'text', tt && tt.pressQuotes && tt.pressQuotes[i]);
      });
      stringArrayField(team, 'clubFacts', tt && tt.clubFacts);
      if (team.coach) stringArrayField(team.coach, 'funfacts', tt && tt.coach && tt.coach.funfacts);
      (team.stories || []).forEach(function (s, i) {
        var ts = tt && tt.stories && tt.stories[i];
        field(s, 'title', ts && ts.title);
        stringArrayField(s, 'bullets', ts && ts.bullets);
      });
      (team.squad || []).forEach(function (p, i) {
        var tp = tt && tt.squad && tt.squad[i];
        field(p, 'funfact', tp && tp.funfact);
        stringArrayField(p, 'funfacts', tp && tp.funfacts);
        field(p, 'linkLine', tp && tp.linkLine);
        field(p, 'career', tp && tp.career);
        field(p, 'lastSeason', tp && tp.lastSeason);
        field(p, 'statusNote', tp && tp.statusNote);
      });
    });
  }

  function setPlayerName(d, side, p, name) {
    var k = keyOf(p);
    var orig = p._name0 !== undefined ? p._name0 : p.name;
    name = (name || '').trim();
    mine.pname = mine.pname || {};
    mine.pname[side] = mine.pname[side] || {};
    if (!name || name === orig) delete mine.pname[side][k]; else mine.pname[side][k] = name;
    if (!Object.keys(mine.pname[side]).length) delete mine.pname[side];
    if (!Object.keys(mine.pname).length) delete mine.pname;
    saveMine();
    var back = document.querySelector('.modal-back');
    if (back) back.remove();
    render(d);
  }
  // Shared display-name correction on mc_entities.overrides (see
  // MC_COLLAB.setEntityOverride). Used for COACHES only (a correction of the
  // source name, e.g. "L. Rosenior"); players' display names are private to
  // each user. Best effort: signed out / no apiId / offline just means the
  // per-match override is all that exists.
  function pushEntityName(kind, apiId, value) {
    if (apiId == null || !window.MC_COLLAB || !window.MC_COLLAB.setEntityOverride) return;
    window.MC_COLLAB.setEntityOverride(kind, afKey(apiId), 'name', value, apiId);
  }
  function setCoachName(d, side, c, name) {
    name = (name || '').trim();
    var orig = c._name0 !== undefined ? c._name0 : c.name;
    store.cname = store.cname || {};
    if (!name || name === orig) delete store.cname[side]; else store.cname[side] = name;
    if (!Object.keys(store.cname).length) delete store.cname;
    save();
    pushEntityName('coach', c.apiId, (name && name !== orig) ? name : null);
    var back = document.querySelector('.modal-back');
    if (back) back.remove();
    render(d);
  }
  function setPlayerNumber(d, side, p, n) {
    var oldKey = keyOf(p);
    // A player with an apiId keeps the same identity key regardless of
    // number (keyOf() is apiId-first) -- only players without one (added
    // by hand) actually change key when their number changes.
    var newKey = p.apiId != null ? oldKey : ((n != null && !isNaN(n)) ? 'n' + n : 's' + p.name);
    n = (n != null && !isNaN(n)) ? n : null;
    var orig = (d.teams[side].squad || []).filter(function (x) { return x.name === p.name; })[0];
    var origNum = orig ? (orig._num0 !== undefined ? orig._num0 : orig.number) : (p._num0 !== undefined ? p._num0 : null);
    store.pnum = store.pnum || {};
    store.pnum[side] = store.pnum[side] || {};
    if (n === origNum) delete store.pnum[side][p.name];
    else store.pnum[side][p.name] = n;
    if (!Object.keys(store.pnum[side]).length) delete store.pnum[side];
    if (oldKey !== newKey) {
      if (mine.bench && mine.bench[side]) {
        mine.bench[side] = mine.bench[side].map(function (k) { return k === oldKey ? newKey : k; });
      }
      if (store.captain && store.captain[side] === oldKey) store.captain[side] = newKey;
      if (mine.pname && mine.pname[side] && Object.prototype.hasOwnProperty.call(mine.pname[side], oldKey)) {
        mine.pname[side][newKey] = mine.pname[side][oldKey];
        delete mine.pname[side][oldKey];
        saveMine();
      }
      if (store.events) {
        var oe = side + ':' + oldKey;
        var ne = side + ':' + newKey;
        if (oe !== ne && store.events[oe]) {
          store.events[ne] = (store.events[ne] || []).concat(store.events[oe]);
          delete store.events[oe];
        }
      }
    }
    if (p._num0 === undefined) p._num0 = p.number;   // keep pristine before mutating
    p.number = n;
    save(); saveMine();
    var back = document.querySelector('.modal-back');
    if (back) back.remove();
    render(d);
  }
  // predictedXI, falling back to confirmedXI when the research skill hasn't
  // copied the official lineup into predictedXI yet (Level 1's prefetch can
  // populate confirmedXI on its own, before Level 2 ever runs on this match
  // -- until then predictedXI is genuinely empty even though a real, official
  // lineup is already sitting in confirmedXI). Every reader of "the starting
  // XI" goes through this, not d.teams[side].predictedXI directly, so a
  // match in that state still shows real players instead of 11 blank slots.
  function baseXI(d, side) {
    var team = d.teams[side];
    var pred = team.predictedXI || [];
    return pred.length ? pred : (team.confirmedXI || []);
  }
  // predicted XI for a side with the user's manual swaps applied. Padded to 11
  // blank slots so a skeleton / partial-prefetch match still shows a full pitch
  // to build the lineup on (real packs already carry exactly 11).
  // The changes to the eleven, by position: this user's own line-up corrections (mine.xi, private) and the substitutions
  // made during the match (store.subs, shared with everyone like goals and cards; they win over a correction at the same
  // position). A shared entry is shown with the name and number this user's squad has for that player.
  function xiChanges(d, side) {
    var out = {}, own = (mine.xi && mine.xi[side]) || {}, shared = (store.subs && store.subs[side]) || {};
    Object.keys(own).forEach(function (k) { out[k] = own[k]; });
    var now = baseXI(d, side).slice();
    Object.keys(out).forEach(function (k) { now[k] = out[k]; });
    Object.keys(shared).filter(function (k) { return shared[k]; }).sort(function (a, b) { return (shared[a].minute || 0) - (shared[b].minute || 0); }).forEach(function (stored) {
      var e = shared[stored], k = stored;
      if (e.off) {   // where the man who went off stands in this user's eleven (the saved position if he is not found)
        for (var i = 0; i < now.length; i++) {
          if (now[i] && (e.off.apiId != null ? now[i].apiId === e.off.apiId : (now[i]._name0 || now[i].name) === e.off.name)) { k = String(i); break; }
        }
      }
      var ref = effSquad(d, side).filter(function (p) { return e.apiId != null ? p.apiId === e.apiId : (p._name0 || p.name) === e.name; })[0];
      var copy = {};
      Object.keys(e).forEach(function (f) { copy[f] = e[f]; });
      if (ref) { copy.name = ref.name; if (ref._name0 !== undefined) copy._name0 = ref._name0; if (ref.number != null) copy.number = ref.number; }
      // a man the squad file does not list: this user's own name for him still applies
      var named = ((mine.pname || {})[side] || {})[keyOf(copy)];
      if (named && named !== copy.name) { copy._name0 = copy._name0 !== undefined ? copy._name0 : copy.name; copy.name = named; }
      copy._stored = stored;
      out[k] = copy; now[k] = copy;
    });
    return out;
  }
  // idx: a position of the eleven as shown; the substitution there may have been saved under another one
  function dropSharedSub(side, idx, d) {
    if (d && store.subs && store.subs[side] && !store.subs[side][idx]) {
      var shown = xiChanges(d, side)[idx];
      if (shown && shown._stored !== undefined) idx = shown._stored;
    }
    if (!(store.subs && store.subs[side] && store.subs[side][idx])) return;
    delete store.subs[side][idx];
    if (!Object.keys(store.subs[side]).length) delete store.subs[side];
    if (!Object.keys(store.subs).length) delete store.subs;
    save();
  }
  function effXI(d, side) {
    var pred = baseXI(d, side).slice();
    while (pred.length < 11) pred.push({ number: null, name: null, pos: null });
    var ov = xiChanges(d, side);
    return pred.map(function (slot, i) { return ov[i] || slot; });
  }
  // matchday bench: an explicit list of squad keys in mine.bench[side]; when
  // unset, the implicit bench prefers the API-confirmed substitutes list
  // (d.teams[side].substitutes -- filled alongside confirmedXI, never a
  // guess, see docs/data/schema.json) over the whole rest of the squad, so
  // a match with an official lineup already shows the real matchday
  // reserves instead of every fringe player still in the squad file.
  function benchList(d, side) {
    var xiKeys = effXI(d, side).map(keyOf);
    var squad = effSquad(d, side);
    var offPitch = function (p) { return xiKeys.indexOf(keyOf(p)) < 0; };
    var explicit = mine.bench && mine.bench[side];
    if (explicit && explicit.length) {
      return explicit
        .map(function (k) { return squad.filter(function (p) { return keyOf(p) === k; })[0]; })
        .filter(function (p) { return p && offPitch(p); });
    }
    var subs = d.teams[side].substitutes;
    if (subs && subs.length) {
      return subs.map(function (s) { return playerByNameOrNum(squad, s); }).filter(offPitch);
    }
    return squad.filter(offPitch);
  }
  function setBench(d, side, keys) {
    mine.bench = mine.bench || {};
    if (keys && keys.length) mine.bench[side] = keys; else delete mine.bench[side];
    saveMine();
    rerenderPitch(d);
  }
  // Locking the starting XI + bench in as final -- once confirmed, the
  // in-match substitution picker (subTab, kind 'sub') only offers this
  // side's actual bench (benchList) instead of the whole squad, since a
  // real substitution can only bring on a player who was named among the
  // reserves. Correcting the announced XI (kind 'xi') stays unrestricted
  // even after confirming, in case the graphic itself turns out wrong.
  function isLineupConfirmed(side) { return !!(mine.confirmed && mine.confirmed[side]); }
  function setLineupConfirmed(d, side, val) {
    mine.confirmed = mine.confirmed || {};
    if (val) mine.confirmed[side] = true; else delete mine.confirmed[side];
    if (!Object.keys(mine.confirmed).length) delete mine.confirmed;
    saveMine();
    rerenderPitch(d);
  }
  // one captain per team, keyed by keyOf() like the bench
  function isCaptain(side, p) { return !!p && !!(store.captain && store.captain[side] === keyOf(p)); }
  function setCaptain(d, side, p) {
    store.captain = store.captain || {};
    var k = keyOf(p);
    if (store.captain[side] === k) delete store.captain[side]; else store.captain[side] = k;
    if (!Object.keys(store.captain).length) delete store.captain;
    save();
    var back = document.querySelector('.modal-back');
    if (back) back.remove();
    render(d);
  }
  // kind: 'xi' = a correction to the announced first XI (this player actually
  // starts); 'sub' = an in-match substitution (has a minute, shows in the match
  // log). Legacy entries with no `kind` are treated as 'xi'.
  function applySub(d, side, idx, player, minute, kind) {
    var pred = baseXI(d, side);
    var m = parseInt(minute, 10);
    var change = {
      apiId: player.apiId != null ? player.apiId : null,
      number: player.number != null ? player.number : null,
      name: player._name0 !== undefined ? player._name0 : player.name,   // researched name; the display override is re-applied on render
      pos: pred[idx] ? pred[idx].pos : player.pos,
      minute: isNaN(m) ? null : m,
      kind: kind === 'sub' ? 'sub' : 'xi'
    };
    mine.xi = mine.xi || {};
    mine.xi[side] = mine.xi[side] || {};
    if (change.kind === 'sub') {   // a fact of the match: shared
      var gone = effXI(d, side)[idx];
      if (gone && has(gone.name)) change.off = { apiId: gone.apiId != null ? gone.apiId : null, name: gone._name0 !== undefined ? gone._name0 : gone.name };
      delete mine.xi[side][idx];
      store.subs = store.subs || {};
      store.subs[side] = store.subs[side] || {};
      store.subs[side][idx] = change;
      save();
    } else {                       // a correction of the eleven: this user's own
      mine.xi[side][idx] = change;
      dropSharedSub(side, idx, d);
    }
    saveMine();
    rerenderPitch(d);
    rerenderPanels(d);
  }
  function clearSub(d, side, idx) {
    dropSharedSub(side, idx, d);
    if (mine.xi && mine.xi[side]) { delete mine.xi[side][idx]; saveMine(); }
    rerenderPitch(d); rerenderPanels(d);
  }

  /* ---------- goals & cards per player (store.events) ---------- */
  var EV_ICON = { goal: '⚽', owngoal: '⚽', missedpen: '❌', yellow: '🟨', red: '🟥', sub: '🔄' };
  function evMeta(type) { return EV_ICON[type] ? { icon: EV_ICON[type], label: t('events.' + type) } : null; }
  // apiId-first via keyOf(), same reasoning as sameP()/keyOf() above -- a
  // shirt-number-only key would file a goal/card under the wrong player
  // whenever two squad members share a number.
  function evKey(side, p) { return side + ':' + (p && p._staff ? p._staff : keyOf(p)); }
  /* Coaching staff on the bench. The head coach and every assistant can be booked, so they get the same event log as a
     player, under a key of their own: <side>:c (head coach) and <side>:t<name> (assistant). */
  function staffP(kind, name) { return { _staff: kind === 'c' ? 'c' : 't' + name, name: name }; }
  function coachP(d, side) { var c = d.teams[side].coach; return staffP('c', c && has(c.name) ? c.name : ''); }
  // assistants from the data pack plus those added by hand (shared: store.manualStaff[side], each with an id)
  function effAssistants(d, side) {
    var out = ((d.teams[side].assistants) || []).filter(function (a) { return a && has(a.name); }).map(function (a) { return { name: a.name, role: a.role, country: a.country }; });
    ((store.manualStaff && store.manualStaff[side]) || []).forEach(function (a) { if (a && has(a.name)) out.push({ name: a.name, role: a.role || null, country: a.country || null, manualId: a.id }); });
    return out;
  }
  function staffCards(side, p) { var c = evCounts(side, p); return { yellow: c.yellow, red: c.red }; }
  // 🟨/🟥 of the head coach and the assistants, shown on the coach's card on the pitch
  function staffMarks(d, side) {
    var parts = [], c = staffCards(side, coachP(d, side));
    if (c.yellow || c.red) parts.push(cardMarks(c));
    effAssistants(d, side).forEach(function (a) {
      var k = staffCards(side, staffP('t', a.name));
      if (k.yellow || k.red) parts.push(cardMarks(k) + ' ' + shortName(a.name));
    });
    return parts.length ? el('div', { class: 'mc-cards', text: parts.join('  ') }) : null;
  }
  function cardMarks(c) { return (c.yellow ? '🟨'.repeat(Math.min(c.yellow, 3)) : '') + (c.red ? '🟥'.repeat(Math.min(c.red, 2)) : ''); }
  function eventsFor(side, p) { return (store.events && store.events[evKey(side, p)]) || []; }
  function addEvent(side, p, type, minute) {
    if (!EV_ICON[type]) return;
    var m = parseInt(minute, 10);
    store.events = store.events || {};
    var k = evKey(side, p);
    (store.events[k] = store.events[k] || []).push({
      id: Date.now() + '' + Math.random().toString(36).slice(2, 6),
      type: type, minute: isNaN(m) ? null : m
    });
    save();
  }
  function delEvent(side, p, eventId) {
    var k = evKey(side, p);
    if (!store.events || !store.events[k]) return;
    store.events[k] = store.events[k].filter(function (e) { return e.id !== eventId; });
    if (!store.events[k].length) delete store.events[k];
    save();
  }
  function evCounts(side, p) {
    var e = eventsFor(side, p), c = { goal: 0, owngoal: 0, yellow: 0, red: 0 };
    e.forEach(function (x) { if (c[x.type] != null) c[x.type]++; });
    return c;
  }
  function scoreFor(d, side) {
    var goals = 0;
    ['home', 'away'].forEach(function (eventSide) {
      effSquad(d, eventSide).forEach(function (p) {
        var c = evCounts(eventSide, p);
        if (eventSide === side) goals += c.goal;
        if (eventSide !== side) goals += c.owngoal;
      });
    });
    return goals;
  }
  function cornerCounts(side) {
    var c = store.corners && store.corners[side];
    return { left: c && Number.isInteger(c.left) && c.left > 0 ? c.left : 0, right: c && Number.isInteger(c.right) && c.right > 0 ? c.right : 0 };
  }
  function adjustCorner(d, side, flank, delta) {
    store.corners = store.corners || {};
    store.corners[side] = store.corners[side] || { left: 0, right: 0 };
    store.corners[side][flank] = Math.max(0, (Number.isInteger(store.corners[side][flank]) ? store.corners[side][flank] : 0) + delta);
    save();
    rerenderPitch(d);
  }
  // Flatten store.events into a minute-sorted match log, resolving player names.
  function collectEvents(d) {
    var rows = [];
    var ev = store.events || {};
    Object.keys(ev).forEach(function (k) {
      var ci = k.indexOf(':');
      var side = k.slice(0, ci), ref = k.slice(ci + 1);
      if (side !== 'home' && side !== 'away') return;
      // ref is keyOf()'s encoding: "a<apiId>" | "n<number>" | "s<name>" --
      // apiId-first so a shirt-number collision can't resolve to the wrong
      // player's event log. Old events saved before this encoding existed
      // used a bare number/name with no prefix; kept as a fallback so
      // already-recorded events don't just vanish.
      var squad = effSquad(d, side);
      var pl;
      if (ref === 'c') {
        var cn = d.teams[side].coach && d.teams[side].coach.name;
        pl = { name: (has(cn) ? cn : '—') + ' (' + t('pitch.coach').toLowerCase() + ')', number: null };
      } else if (ref.charAt(0) === 't') {
        pl = { name: ref.slice(1), number: null };
      } else if (ref.charAt(0) === 'a') {
        var apiId = parseInt(ref.slice(1), 10);
        pl = squad.filter(function (x) { return x.apiId === apiId; })[0];
      } else if (ref.charAt(0) === 'n') {
        var numN = parseInt(ref.slice(1), 10);
        pl = squad.filter(function (x) { return x.number === numN; })[0];
      } else if (ref.charAt(0) === 's') {
        var nameS = ref.slice(1);
        pl = squad.filter(function (x) { return x.name === nameS; })[0];
      }
      if (!pl) {
        var legacyNum = parseInt(ref, 10);
        pl = squad.filter(function (x) {
          return (!isNaN(legacyNum) && x.number === legacyNum) || x.name === ref;
        })[0] || { name: ref, number: isNaN(legacyNum) ? null : legacyNum };
      }
      (ev[k] || []).forEach(function (e) {
        rows.push({
          minute: e.minute, type: e.type, id: e.id, side: side, player: pl,
          playerName: (pl.number != null ? pl.number + '. ' : '') + pl.name,
          teamName: d.teams[side].name
        });
      });
    });
    // in-match substitutions (changes flagged kind === 'sub')
    ['home', 'away'].forEach(function (side) {
      var pred = baseXI(d, side);
      var ov = xiChanges(d, side);
      Object.keys(ov).forEach(function (i) {
        var cur = ov[i], orig = pred[i];
        if (!cur || cur.kind !== 'sub') return;
        if (orig && sameP(cur, orig)) return;
        rows.push({
          minute: cur.minute, type: 'sub', id: 'xi:' + side + ':' + i, side: side, player: null,
          playerName: (orig && has(orig.name) ? shortName(orig.name) : '—') + ' → ' + shortName(cur.name),
          teamName: d.teams[side].name,
          onDel: (function (s, idx) { return function () { clearSub(d, s, idx); }; })(side, parseInt(i, 10))
        });
      });
    });
    rows.sort(function (a, b) {
      return (a.minute == null ? 999 : a.minute) - (b.minute == null ? 999 : b.minute);
    });
    return rows;
  }

  /* ---------- live score + events from API-Football ----------
     The supabase/live.sql tables are filled every ~30 s by the live-poll function. The page only reads them (anon key,
     every 15 s while the match is on) and shows them in their own panel, apart from the user's own log (store.events):
     nothing the API says is written into the log unless the user presses "→ în jurnal", and the match graphic keeps
     showing the user's score. Events from the API are not final when they appear (scorer or minute may change, VAR may
     remove them), so they are marked as such. Substitutions are stored but not shown yet. */
  var live = { fx: null, events: [], timer: null, wired: false };
  var liveBodyEl = null, liveChipEl = null;

  function liveFixtureId() { return curFixture && curFixture.eventId != null ? curFixture.eventId : null; }
  function liveCanRead() { return liveFixtureId() != null && window.MC_COLLAB && window.MC_COLLAB.fetchLive; }
  function liveInWindow() {
    var ko = curFixture && curFixture.kickoff ? Date.parse(curFixture.kickoff) : NaN;
    if (isNaN(ko)) return false;
    var now = Date.now();
    return now > ko - 30 * 60000 && now < ko + 4 * 3600000;
  }
  function liveShown() { return !!(live.fx || (liveCanRead() && liveInWindow())); }
  function liveAgeSec() { return live.fx && live.fx.fetched_at ? Math.max(0, Math.round((Date.now() - Date.parse(live.fx.fetched_at)) / 1000)) : null; }
  function liveSeconds(iso) { return iso ? (Date.now() - Date.parse(iso)) / 1000 : Infinity; }

  function liveClock() {
    var fx = live.fx;
    if (!fx) return '';
    var label = t('live.status.' + fx.status);
    if (label === 'live.status.' + fx.status) label = fx.status || '';
    var playing = fx.status === '1H' || fx.status === '2H' || fx.status === 'ET';
    return label + (playing && fx.elapsed != null ? ' ' + fx.elapsed + (fx.extra ? '+' + fx.extra : '') + "'" : '');
  }
  function liveManualScore(d) {
    var any = false;
    Object.keys(store.events || {}).forEach(function (k) { if ((store.events[k] || []).some(function (e) { return e.type === 'goal' || e.type === 'owngoal'; })) any = true; });
    return any ? { h: scoreFor(d, 'home'), a: scoreFor(d, 'away') } : null;
  }
  function liveChipFill(d) {
    if (!liveChipEl) return;
    liveChipEl.innerHTML = '';
    var fx = live.fx;
    liveChipEl.hidden = !fx;
    if (!fx) return;
    var man = liveManualScore(d);
    var differs = man && (man.h !== fx.home_goals || man.a !== fx.away_goals);
    liveChipEl.className = 'mgs-api' + (differs ? ' differs' : '');
    liveChipEl.appendChild(el('span', { class: 'mgs-api-tag', text: 'API' }));
    liveChipEl.appendChild(el('span', { text: liveClock() + '  ·  ' + (fx.home_goals == null ? '–' : fx.home_goals) + ' – ' + (fx.away_goals == null ? '–' : fx.away_goals) }));
    if (differs) liveChipEl.appendChild(el('span', { class: 'mgs-api-diff', text: t('live.manualScore', { h: man.h, a: man.a }) }));
  }

  function liveSide(e) {
    if (!curFixture) return null;
    if (e.team_id != null && e.team_id === curFixture.homeId) return 'home';
    if (e.team_id != null && e.team_id === curFixture.awayId) return 'away';
    return null;
  }
  function liveNormName(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  // The squad player an event belongs to: apiId first, then the exact same name.
  function liveFindPlayer(d, e) {
    var hit = null;
    ['home', 'away'].forEach(function (side) {
      if (hit) return;
      effSquad(d, side).forEach(function (p) {
        if (hit) return;
        if (e.player_id != null && p.apiId === e.player_id) hit = { side: side, p: p };
        else if (e.player_id == null && e.player_name && liveNormName(p.name) === liveNormName(e.player_name)) hit = { side: side, p: p };
      });
    });
    return hit;
  }
  function liveLogType(e) {
    if (e.type === 'Goal') return e.detail === 'Own Goal' ? 'owngoal' : e.detail === 'Missed Penalty' ? null : 'goal';
    if (e.type === 'Card') return /red|second yellow/i.test(e.detail || '') ? 'red' : 'yellow';
    return null;
  }
  function liveRow(d, e) {
    var removed = e.present === false;
    var logType = liveLogType(e);
    var icon = e.type === 'Var' ? '📺' : e.detail === 'Missed Penalty' ? '❌' : logType ? EV_ICON[logType] : '•';
    var what;
    if (e.type === 'Var') what = t('live.var') + (e.detail ? ': ' + e.detail : '');
    else if (e.detail === 'Missed Penalty') what = t('live.missedPen');
    else if (logType === 'goal') what = t('events.goal') + (e.detail === 'Penalty' ? ' (pen.)' : '');
    else if (logType) what = t('events.' + logType);
    else what = e.detail || e.type;
    var side = liveSide(e);
    // for an own goal the API gives the team that benefits; the player belongs to the other one
    if (side && e.detail === 'Own Goal') side = side === 'home' ? 'away' : 'home';
    var who = e.player_name || '';
    var tags = [];
    var needsPlayer = !who && (e.type === 'Goal' || e.type === 'Card') && e.detail !== 'Missed Penalty';
    if (removed) tags.push(el('span', { class: 'live-tag cancelled', text: t('live.cancelled') }));
    else if (needsPlayer) tags.push(el('span', { class: 'live-tag unconfirmed', text: t('live.noPlayer') }));
    else if (liveSeconds(e.first_seen_at) < 120 && (e.type === 'Goal' || logType === 'red')) tags.push(el('span', { class: 'live-tag fresh', text: t('live.fresh') }));
    if (!removed && e.edited_at && liveSeconds(e.edited_at) < 180) tags.push(el('span', { class: 'live-tag edited', text: t('live.edited') }));

    var kids = [
      el('span', { class: 'live-min', text: e.minute == null ? '—' : e.minute + (e.extra ? '+' + e.extra : '') + "'" }),
      el('span', { class: 'live-icon', text: icon }),
      el('span', { class: 'live-what', text: what + (who ? '  ' + who : '') + (e.assist_name && e.type === 'Goal' ? '  (' + t('live.assist') + ' ' + e.assist_name + ')' : '') }),
      el('span', { class: 'live-team', text: side ? d.teams[side].name : '' }),
      el('span', { class: 'live-tags' }, tags)
    ];
    // the bridge to the user's own log: only for a goal or card whose player is known and found in the squad
    if (!removed && logType && who) {
      var hit = liveFindPlayer(d, e);
      if (hit) {
        var logSide = hit.side;
        var already = eventsFor(logSide, hit.p).some(function (x) { return x.type === logType && x.minute === e.minute; });
        kids.push(already
          ? el('span', { class: 'live-inlog', text: t('live.inLog') })
          : el('button', { class: 'live-tolog', text: t('live.toLog'), onclick: function () { addEvent(logSide, hit.p, logType, e.minute); rerenderPitch(d); rerenderPanels(d); } }));
      }
    }
    return el('div', { class: 'live-row' + (removed ? ' removed' : '') + (needsPlayer && !removed ? ' unconfirmed' : '') }, kids);
  }
  function liveFill(d) {
    if (!liveBodyEl) return;
    liveBodyEl.innerHTML = '';
    var fx = live.fx;
    if (!fx) {
      liveBodyEl.appendChild(el('p', { class: 'live-empty', text: t('live.waiting') }));
      return;
    }
    var age = liveAgeSec();
    var head = el('div', { class: 'live-head' }, [
      el('strong', { class: 'live-score', text: (fx.home_goals == null ? '–' : fx.home_goals) + ' – ' + (fx.away_goals == null ? '–' : fx.away_goals) }),
      el('span', { class: 'live-clock', text: liveClock() })
    ]);
    var stale = !fx.finished && age != null && age > 120;
    if (!fx.finished) head.appendChild(el('span', { class: 'live-age' + (stale ? ' stale' : ''), text: stale ? t('live.stale', { min: Math.round(age / 60) }) : t('live.updated', { s: age == null ? '?' : age }) }));
    liveBodyEl.appendChild(head);
    var man = liveManualScore(d);
    if (man && (man.h !== fx.home_goals || man.a !== fx.away_goals)) {
      liveBodyEl.appendChild(el('p', { class: 'live-diff', text: t('live.manualScore', { h: man.h, a: man.a }) }));
    }
    var rows = live.events.filter(function (e) { return e.type === 'Goal' || e.type === 'Card' || e.type === 'Var'; });
    if (!rows.length) liveBodyEl.appendChild(el('p', { class: 'live-empty', text: t('live.empty') }));
    rows.forEach(function (e) { liveBodyEl.appendChild(liveRow(d, e)); });
    liveBodyEl.appendChild(el('p', { class: 'live-note', text: t('live.note') }));
  }
  function livePanel(d) {
    if (!liveShown()) { liveBodyEl = null; return null; }
    liveBodyEl = el('div', { class: 'live-body' });
    liveFill(d);
    return panel(t('panel.live'), liveBodyEl, { lead: true, open: true });
  }
  function liveRefresh(d) {
    if (!liveCanRead()) return;
    window.MC_COLLAB.fetchLive(liveFixtureId()).then(function (r) {
      var shownBefore = !!liveBodyEl;
      if (r && r.ok) { live.fx = r.fixture; live.events = r.events || []; }
      if (liveShown() !== shownBefore) rerenderPanels(d); else liveFill(d);
      scorersFill(d);
      liveChipFill(d);
    }).catch(function () { /* keep what is on screen */ }).then(function () { liveSchedule(d); });
  }
  function liveSchedule(d) {
    clearTimeout(live.timer);
    var following = live.fx && !live.fx.finished && liveSeconds(live.fx.fetched_at) < 900;
    if (!(liveInWindow() || following)) return;
    live.timer = setTimeout(function () { if (document.hidden) liveSchedule(d); else liveRefresh(d); }, 15000);
  }
  function liveStart(d) {
    if (!liveCanRead()) return;
    if (!live.wired) {
      live.wired = true;
      document.addEventListener('visibilitychange', function () { if (!document.hidden && (liveInWindow() || (live.fx && !live.fx.finished))) liveRefresh(d); });
    }
    liveRefresh(d);
  }

  /* ---------- streaks and today's scorers (computed in app/streaks.js) ---------- */
  var scorersEl = null, scorersBodyEl = null;
  function matchKickoff(d) { return has(d.kickoff) ? d.kickoff : (curFixture && curFixture.kickoff) || ''; }
  // goals of this match, from the user's log and from the live feed (own goals and missed penalties are nobody's)
  function goalsToday(d) {
    var byKey = {}, manual = [], fromFeed = [];
    ['home', 'away'].forEach(function (side) {
      effSquad(d, side).forEach(function (p) {
        var k = evKey(side, p);
        eventsFor(side, p).forEach(function (e) { if (e.type === 'goal') { byKey[k] = { side: side, p: p }; manual.push({ key: k, minute: e.minute }); } });
      });
    });
    var shootout = !!(live.fx && /^(P|PEN)$/.test(live.fx.status));
    live.events.forEach(function (e) {
      if (e.type !== 'Goal' || e.present === false || e.detail === 'Own Goal' || e.detail === 'Missed Penalty') return;
      if (shootout && e.minute >= 120 && e.detail === 'Penalty') return;
      var hit = liveFindPlayer(d, e);
      if (!hit) return;
      var k = evKey(hit.side, hit.p);
      byKey[k] = hit; fromFeed.push({ key: k, minute: e.minute });
    });
    return window.MC_STREAKS.todayGoals(manual, fromFeed).map(function (g) {
      return { side: byKey[g.key].side, p: byKey[g.key].p, goals: g.goals, minutes: g.minutes };
    });
  }
  function atLeast(n, open) { return open ? t('streak.atLeast', { n: n }) : n; }
  function scorerCardNode(d, g) {
    var team = d.teams[g.side];
    var c = window.MC_STREAKS.scorerCard({ player: g.p, squad: effSquad(d, g.side), recent: (team.form || {}).recent, kickoff: matchKickoff(d), statsAt: team.statsAt, today: g.goals });
    var lines = [];
    if (g.goals === 2) lines.push(t('score.brace'));
    else if (g.goals === 3) lines.push(t('score.hattrick'));
    else if (g.goals > 3) lines.push(t('score.many', { n: g.goals }));
    if (c.season != null && d.competition && has(d.competition.name)) lines.push(t('score.season', { n: c.season, comp: d.competition.name }));
    if (c.run) lines.push(t('score.run', { n: atLeast(c.run.n, c.run.open) }));
    if (c.window.goals > g.goals) lines.push(t('score.window', { g: c.window.goals, m: c.window.matches }));
    if (has(g.p.linkLine)) lines.push(g.p.linkLine);
    var mins = g.minutes.filter(function (m) { return m != null; }).map(function (m) { return m + "'"; }).join(', ');
    return el('div', { class: 'scorer-card' }, [
      el('div', { class: 'scorer-head' }, [el('strong', { text: '⚽ ' + g.p.name }), el('span', { text: team.name + (mins ? '  ·  ' + mins : '') })]),
      lines.length ? ul(lines) : el('p', { class: 'streak-upto', text: t('score.none') })
    ]);
  }
  function scorersFill(d) {
    if (!scorersEl) return;
    var list = goalsToday(d);
    scorersEl.hidden = !list.length;
    scorersBodyEl.innerHTML = '';
    list.forEach(function (g) { scorersBodyEl.appendChild(scorerCardNode(d, g)); });
  }
  // always built (hidden until somebody scores), so a live goal fills it without rebuilding the other panels
  function scorersPanel(d) {
    if (!window.MC_STREAKS) return null;
    scorersBodyEl = el('div');
    scorersEl = panel(t('panel.scorers'), scorersBodyEl, { lead: true, open: true });
    scorersFill(d);
    return scorersEl;
  }
  function streaksPanel(d) {
    if (!window.MC_STREAKS) return null;
    var ko = matchKickoff(d), any = false;
    var cols = ['home', 'away'].map(function (side) {
      var team = d.teams[side];
      var past = window.MC_STREAKS.before((team.form || {}).recent, ko);
      var kids = [el('h4', { text: team.name })];
      if (!past.length) return el('div', {}, kids.concat(el('p', { class: 'streak-upto', text: t('streak.none') })));
      var lines = window.MC_STREAKS.teamStreaks(past, side === 'home' ? 'H' : 'A').map(function (s) {
        var text = t('streak.' + s.kind, { n: atLeast(s.n, s.open) });
        if (s.venue) text = t(s.venue === 'H' ? 'streak.home' : 'streak.away', { s: text });
        return team.name + ': ' + text;
      }).concat(window.MC_STREAKS.playerStreaks(past, effSquad(d, side)).map(function (s) {
        var parts = [];
        if (s.inRow >= 2) parts.push(t('streak.playerRun', { n: atLeast(s.inRow, s.open) }));
        if (s.goals >= 3) parts.push(t('streak.playerGoals', { g: s.goals, m: s.matches }));
        return s.player.name + ': ' + parts.join('; ');
      }));
      if (lines.length) any = true;
      var last = past[0];
      var when = new Date(last.date + 'T12:00:00').toLocaleDateString(I18N.localeTag(), { day: '2-digit', month: '2-digit' });
      kids.push(el('p', { class: 'streak-upto', text: t('streak.upTo', { date: when, opp: last.opp }) }));
      var days = Math.round((Date.parse(String(ko).slice(0, 10)) - Date.parse(last.date)) / 86400000);
      if (days > 10) kids.push(el('p', { class: 'streak-old', text: t('streak.old', { days: days }) }));
      kids.push(lines.length ? ul(lines, { talk: true }) : el('p', { class: 'streak-upto', text: t('streak.none') }));
      return el('div', {}, kids);
    });
    if (!any) return null;
    return panel(t('panel.streaks'), el('div', {}, [el('div', { class: 'two-col' }, cols), el('p', { class: 'live-note', text: t('streak.note') })]), { open: true });
  }

  // Drag-to-reposition. The trailing native `click` is handled separately by the
  // caller; after a real drag we set node._dragged so that click is swallowed.
  function makeDraggable(node, shell, onDrop) {
    node.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) return;
      var rect = shell.getBoundingClientRect();
      var sx = e.clientX, sy = e.clientY, moved = false, last = null;
      try { node.setPointerCapture(e.pointerId); } catch (err) {}
      function move(ev) {
        if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 4) {
          moved = true;
          node.classList.add('dragging');
        }
        if (!moved) return;
        var left = clamp(((ev.clientX - rect.left) / rect.width) * 100, 2, 98);
        var top = clamp(((ev.clientY - rect.top) / rect.height) * 100, 3, 97);
        last = { left: left, top: top };
        node.style.left = left.toFixed(2) + '%';
        node.style.top = top.toFixed(2) + '%';
      }
      function end() {
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', end);
        node.removeEventListener('pointercancel', end);
        node.classList.remove('dragging');
        if (moved && last) {
          node._dragged = true;
          setTimeout(function () { node._dragged = false; }, 350);
          onDrop(last);
        }
      }
      node.addEventListener('pointermove', move);
      node.addEventListener('pointerup', end);
      node.addEventListener('pointercancel', end);
    });
  }

  /* ---------- render ---------- */
  var pitchEl = null;
  function rerenderPitch(data) {
    var next = pitch(data);
    if (pitchEl) pitchEl.replaceWith(next);
    pitchEl = next;
    // Orientation/swap-sides/substitutions all go through here -- the mini
    // pitch reads the same view.orientation/view.swapped/effXI() at build
    // time, so it must be rebuilt too or it silently falls out of sync with
    // the real pitch (e.g. still "horizontal" after the user switches the
    // main pitch to vertical).
    setupStickyMiniPitch(data);
  }

  // Rarely used toolbar buttons keep only their leading icon ("↺ Reset positions"
  // -> "↺"), the full text moves to the tooltip, so the whole toolbar fits one line.
  function iconOnly(btn) {
    var m = /^(\S{1,3})\s+(.+)$/.exec(btn.textContent);
    if (!m) return btn;
    btn.title = btn.title ? m[2] + ' — ' + btn.title : m[2];
    btn.setAttribute('aria-label', m[2]);
    btn.textContent = m[1];
    return btn;
  }
  // Which panels are open, by panel key (the title changes with the language). A rebuild can happen on its own at any
  // moment (shared data or entity names arriving late, another device), and must not close what is being read on air.
  var freshPanels = false;   // set when a rebuild should go back to the default open panels (booth mode switched)
  function panelKey(x) { var s = x.querySelector('summary'); return x.getAttribute('data-panel') || (s ? s.textContent : ''); }
  function panelState() {
    var state = {};
    [].forEach.call(document.querySelectorAll('details.panel'), function (x) { state[panelKey(x)] = x.open; });
    return state;
  }
  function restorePanelState(boxes, state) {
    boxes.forEach(function (b) {
      if (b) [].forEach.call(b.querySelectorAll('details.panel'), function (x) {
        var k = panelKey(x);
        if (Object.prototype.hasOwnProperty.call(state, k)) x.open = state[k];
      });
    });
  }

  function render(data) {
    var wasOpen = freshPanels ? {} : panelState();
    freshPanels = false;
    restorePastedCrew(data);
    applyManualOverlay(data);
    applyPastedCrew(data);
    applyApiLineup(data);
    applyPnum(data);
    applyPname(data);
    applyCname(data);
    applyDiscColors(data);
    btLoadCache(data);
    applyI18nOverlay(data);
    document.title = data.teams.home.name + ' – ' + data.teams.away.name + ' · Gata de meci';
    root.innerHTML = '';
    pitchEl = null;
    panelsEl = null;

    var orientBtn = el('button', {
      text: view.orientation === 'v' ? t('toolbar.viewHorizontal') : t('toolbar.viewVertical'),
      onclick: function () {
        view.orientation = view.orientation === 'v' ? 'h' : 'v';
        orientBtn.textContent = view.orientation === 'v' ? t('toolbar.viewHorizontal') : t('toolbar.viewVertical');
        saveView();
        rerenderPitch(data);
      }
    });
    var swapBtn = el('button', {
      text: t('toolbar.swapSides'),
      onclick: function () { view.swapped = !view.swapped; saveView(); rerenderPitch(data); }
    });
    var resetPosBtn = el('button', {
      text: t('toolbar.resetPositions'),
      onclick: function () {
        if (mine.lineup) { delete mine.lineup; saveMine(); rerenderPitch(data); }
      }
    });
    var namesBtn = el('button', {
      text: view.fullNames ? t('toolbar.shortNames') : t('toolbar.fullNames'),
      onclick: function () {
        view.fullNames = !view.fullNames;
        namesBtn.textContent = view.fullNames ? t('toolbar.shortNames') : t('toolbar.fullNames');
        saveView();
        rerenderPitch(data);
      }
    });
    // dots with the shirt number (default) or the player's photo with the number in a corner
    var photosBtn = el('button', { onclick: function () {
      view.photos = !view.photos;
      paintPhotosBtn();
      saveView();
      rerenderPitch(data);
    } });
    // icon only (the toolbar must stay on one line); the full label is the tooltip
    function paintPhotosBtn() {
      var label = view.photos ? t('toolbar.dots') : t('toolbar.photos');
      var m = /^(\S{1,3})\s+(.+)$/.exec(label);
      photosBtn.textContent = m ? m[1] : label;
      photosBtn.title = (m ? m[2] : label) + ' — ' + t('toolbar.photosTitle');
      photosBtn.setAttribute('aria-label', m ? m[2] : label);
    }
    paintPhotosBtn();
    var SIZE_LABELS = ['M', 'L', 'XL'];
    var fontBtn = el('button', {
      text: t('toolbar.textSize', { size: SIZE_LABELS[view.labelSize] }),
      onclick: function () {
        view.labelSize = (view.labelSize + 1) % 3;
        fontBtn.textContent = t('toolbar.textSize', { size: SIZE_LABELS[view.labelSize] });
        saveView();
        rerenderPitch(data);
      }
    });
    var resetOrderBtn = el('button', {
      text: t('toolbar.resetPanelLayout'),
      title: t('toolbar.resetPanelLayoutTitle'),
      onclick: function () {
        var ch = false;
        if (mine.panelOrder) { delete mine.panelOrder; ch = true; }
        if (mine.panelWide) { delete mine.panelWide; ch = true; }
        if (mine.panelSlot) { delete mine.panelSlot; ch = true; }
        if (ch) { saveMine(); rerenderPanels(data); }
      }
    });
    var favBtn = el('button', {
      text: (window.MC_COLLAB && window.MC_COLLAB.isFavourite(slug)) ? t('toolbar.favourite') : t('toolbar.notFavourite'),
      title: t('toolbar.favouriteTitle'),
      onclick: async function () {
        if (!window.MC_COLLAB) return;
        try {
          var wasFav = window.MC_COLLAB.isFavourite(slug);
          var yes = await window.MC_COLLAB.toggleFavourite(slug);
          favBtn.textContent = yes ? t('toolbar.favourite') : t('toolbar.notFavourite');
          if (yes && !wasFav) {
            var lang = await askFavouriteLang();
            if (lang && lang !== I18N.getLang()) { I18N.setLang(lang); render(data); return; }
          }
        } catch (e) { openCollaboration(data); }
      }
    });
    var collabBtn = el('button', {
      text: (window.MC_COLLAB && window.MC_COLLAB.status().online) ? t('toolbar.collabConnected', { name: window.MC_COLLAB.status().name || t('toolbar.collabUser') }) : t('toolbar.collabConnect'),
      title: t('toolbar.collabTitle'),
      onclick: function () { openCollaboration(data); }
    });
    var lineupsBtn = (curFixture && curFixture.eventId != null) ? el('button', {
      class: 'lineup-refresh-btn',
      text: t('toolbar.refreshLineups'),
      title: t('toolbar.refreshLineupsTitle'),
      onclick: function () { refreshLineups(data); }
    }) : null;
    if (lineupsBtn && lineupBusy) lineupsBtn.disabled = true;
    var uiLang = I18N.getLang();
    var serverTr = !!(i18nDoc && i18nDoc[uiLang] && !i18nDoc[uiLang]._machine);
    var machineTr = !!(i18nDoc && i18nDoc[uiLang] && i18nDoc[uiLang]._machine);
    var translateBtn = (uiLang !== 'ro' && !serverTr) ? el('button', {
      class: 'lineup-refresh-btn' + (machineTr ? ' is-on' : ''),
      text: machineTr ? t('tr.active') : t('tr.button'),
      title: machineTr ? t('tr.activeTitle') : t('tr.buttonTitle'),
      onclick: function () { if (machineTr) btClear(data, uiLang); else btStart(data, uiLang); }
    }) : null;
    if (translateBtn && btState.busy) translateBtn.disabled = true;
    var btStatusEl = btState.text ? el('span', { class: 'lineup-status bt-status ' + btState.kind, text: btState.text }) : null;
    var lineupStatusEl = lineupStatus ? el('span', { class: 'lineup-status ' + lineupStatus.kind, text: lineupStatus.text }) : null;
    var langSwitch = I18N.switcherEl(function () { render(data); });
    var themeToggle = window.MC_THEME.toggleEl();
    var helpBtn = el('button', { text: '❓ ' + t('help.link'), onclick: function () { window.open('help.html', '_blank', 'noopener'); } });
    var miniPitchToggleBtn = el('button', {
      class: 'mp-toggle-btn',
      text: mine.miniPitchClosed ? t('toolbar.miniPitchShow') : t('toolbar.miniPitchHide'),
      title: t('toolbar.miniPitchTitle'),
      onclick: function () {
        if (mine.miniPitchClosed) delete mine.miniPitchClosed; else mine.miniPitchClosed = true;
        saveMine();
        setupStickyMiniPitch(data);
      }
    });

    // header
    var metaWrap = el('div', { class: 'mc-meta' }, [
      data.competition.logo ? el('img', { class: 'comp-logo', src: data.competition.logo, alt: '' }) : null,
      document.createTextNode(metaLine(data))
    ]);
    if (!has(data.venue && data.venue.name)) {
      metaWrap.appendChild(el('button', { class: 'meta-add', text: t('toolbar.addVenue'), onclick: function () { openEditVenue(data); } }));
    }
    metaWrap.appendChild(freshnessLine(data));
    var head = el('div', { class: 'mc-head' }, [
      el('div', { class: 'mc-head-top' }, [
        el('a', { class: 'mc-back', href: 'index.html', text: t('toolbar.backToList') }),
        el('div', { class: 'mc-head-controls' }, [window.MC_THEME.skinEl(), themeToggle, langSwitch])
      ]),
      el('div', { class: 'mc-teams' }, [
        el('span', {}, [
          data.teams.home.logo ? el('img', { class: 'team-logo', src: data.teams.home.logo, alt: '' }) : null,
          document.createTextNode(data.teams.home.name),
          has(data.teams.home.nickname) ? el('small', { class: 'nickname', text: ' „' + data.teams.home.nickname + '"' }) : null
        ]),
        el('span', { class: 'vs', text: t('common.vs') }),
        el('span', {}, [
          data.teams.away.logo ? el('img', { class: 'team-logo', src: data.teams.away.logo, alt: '' }) : null,
          document.createTextNode(data.teams.away.name),
          has(data.teams.away.nickname) ? el('small', { class: 'nickname', text: ' „' + data.teams.away.nickname + '"' }) : null
        ])
      ]),
      metaWrap,
      (data._skeleton || data._partial) ? skeletonBanner(data) : null,
      el('div', { class: 'mc-toolbar' }, [
        el('button', { text: t('toolbar.cards'), title: t('toolbar.cardsTitle'), onclick: function () { try { localStorage.setItem('mc:view', 'cards'); } catch (e) {} location.href = 'cards.html?m=' + encodeURIComponent(slug); } }),
        summariesBtn(),
        tacticsBtn(data),
        lineupsBtn,
        lineupStatusEl,
        translateBtn,
        btStatusEl,
        iconOnly(swapBtn),
        orientBtn,
        namesBtn,
        photosBtn,
        fontBtn,
        favBtn,
        iconOnly(el('button', { text: '🖨 ' + t('print.button'), title: t('print.title'), onclick: function () { window.print(); } })),
        iconOnly(el('button', { text: '⚖ ' + t('cmp.button'), title: t('cmp.title'), onclick: function () { openCompare(data); } })),
        delegationBtn(data),
        iconOnly(el('button', { text: '🔎 ' + t('qs.button'), title: 'Ctrl+K', onclick: function () { openQuickSearch(data); } })),
        iconOnly(el('button', { text: (mine.booth ? '☑ ' : '☐ ') + t('booth.button'), title: t('booth.title'), onclick: function () { mine.booth = !mine.booth; if (!mine.booth) delete mine.booth; saveMine(); freshPanels = true; render(data); } })),
        collabBtn,
        iconOnly(resetPosBtn),
        iconOnly(resetOrderBtn),
        miniPitchToggleBtn,
        iconOnly(helpBtn),
        iconOnly(el('button', { text: t('toolbar.exportNotes'), onclick: function () { exportNotes(data); } })),
        iconOnly(el('button', { text: t('toolbar.expandCollapse'), onclick: toggleAll })),
        iconOnly(el('button', { text: t('toolbar.deleteAllNotes'), onclick: function () {
          if (confirm(t('toolbar.confirmDeleteAllNotes'))) { delete mine.notes; saveMine(); render(data); }
        } }))
      ])
    ]);
    bindPrint();
    document.body.classList.toggle('booth', !!mine.booth);
    _qsData = data;
    bindQuickSearch();
    root.appendChild(head);
    var rb = refreshBanner(data);
    if (rb) root.appendChild(rb);

    pitchEl = pitch(data);
    var asideH = teamAside(data, 'home');
    var asideA = teamAside(data, 'away');
    panelsEl = panels(data);
    var pitchCol = el('div', { class: 'pitch-col' }, [pitchEl, underEl]);
    root.appendChild(el('div', { class: 'pitch-row' + ((asideH || asideA) ? ' has-aside' : '') }, [asideH, pitchCol, asideA]));
    root.appendChild(panelsEl);
    restorePanelState([panelsEl, underEl], wasOpen);

    setupStickyMiniPitch(data);
  }

// Two players side by side: season stats from squad[].stats (API-Football, the league of this match), the better
  // value of each row highlighted. "Per 90" rows only from 270 minutes up. Nothing is invented: a missing value stays empty.
  function openCompare(d) {
    var all = [];
    ['home', 'away'].forEach(function (side) {
      (d.teams[side].squad || []).forEach(function (p) {
        if (has(p.name)) all.push({ side: side, p: p, label: p.name + ' · ' + (d.teams[side].shortName || d.teams[side].name) });
      });
    });
    if (all.length < 2) return;
    function top(side) {
      var xs = all.filter(function (x) { return x.side === side; });
      xs.sort(function (a, b) { return ((b.p.stats && b.p.stats.minutes) || 0) - ((a.p.stats && a.p.stats.minutes) || 0); });
      return xs[0] || all[0];
    }
    var pickA = top('home'), pickB = top('away');
    if (pickA === pickB) pickB = all[1];
    var num = function (v) { return has(v) && isFinite(Number(v)) ? Number(v) : null; };
    var p90 = function (s, k) { var m = num(s.minutes), v = num(s[k]); return m != null && m >= 270 && v != null ? Math.round(v / m * 90 * 100) / 100 : null; };
    var ratio = function (a, b) { return num(b) != null ? (num(a) != null ? num(a) + '/' : '') + num(b) : null; };
    // [label key, value fn, numeric sort value fn, higher is better]
    var rows = [
      ['th.apps', function (x) { return num(x.s.apps); }, 1],
      ['th.min', function (x) { return num(x.s.minutes); }, 1],
      ['th.goals', function (x) { return num(x.s.goals); }, 1],
      ['cmp.goals90', function (x) { return p90(x.s, 'goals'); }, 1],
      ['th.assists', function (x) { return num(x.s.assists); }, 1],
      ['cmp.assists90', function (x) { return p90(x.s, 'assists'); }, 1],
      ['th.rating', function (x) { return num(x.s.rating); }, 1],
      ['th.shots', function (x) { return num(x.s.shotsTotal); }, 1, function (x) { return ratio(x.s.shotsOn, x.s.shotsTotal); }],
      ['th.keyPasses', function (x) { return num(x.s.passesKey); }, 1],
      ['th.tackles', function (x) { return num(x.s.tacklesTotal); }, 1],
      ['th.duelsWon', function (x) { return num(x.s.duelsWon); }, 1, function (x) { return ratio(x.s.duelsWon, x.s.duelsTotal); }],
      ['th.dribbles', function (x) { return num(x.s.dribblesSuccess); }, 1, function (x) { return ratio(x.s.dribblesSuccess, x.s.dribblesAttempts); }],
      ['th.fouls', function (x) { return num(x.s.foulsCommitted); }, 0],
      ['cmp.yellow', function (x) { return num(x.s.yellow); }, 0],
      ['cmp.red', function (x) { return num(x.s.red); }, 0],
      ['cmp.age', function (x) { return num(x.p.age); }, null],
      ['cmp.height', function (x) { return num(x.p.height); }, null]
    ];
    var holder = el('div');
    function selectFor(cur, onchange) {
      var sel = el('select', { class: 'cmp-sel' });
      all.forEach(function (x, i) { var o = el('option', { value: String(i), text: x.label }); if (x === cur) o.selected = true; sel.appendChild(o); });
      sel.addEventListener('change', function () { onchange(all[Number(sel.value)]); draw(); });
      return sel;
    }
    function draw() {
      holder.innerHTML = '';
      var head = el('div', { class: 'cmp-head' }, [
        selectFor(pickA, function (x) { pickA = x; }),
        el('span', { class: 'cmp-vs', text: t('common.vs') }),
        selectFor(pickB, function (x) { pickB = x; })
      ]);
      var tb = el('table', { class: 'mc cmp' });
      [pickA, pickB].forEach(function () {});
      var A = { p: pickA.p, s: pickA.p.stats || {} }, B = { p: pickB.p, s: pickB.p.stats || {} };
      rows.forEach(function (r) {
        var va = r[1](A), vb = r[1](B);
        if (va == null && vb == null) return;
        var ta = r[3] ? r[3](A) : va, tbv = r[3] ? r[3](B) : vb;
        var better = (r[2] == null || va == null || vb == null || va === vb) ? 0 : ((va > vb) === (r[2] === 1) ? 1 : 2);
        tb.appendChild(el('tr', {}, [
          el('td', { class: 'cmp-a' + (better === 1 ? ' win' : ''), text: ta == null ? '' : String(ta) }),
          el('td', { class: 'cmp-k', text: t(r[0]) }),
          el('td', { class: 'cmp-b' + (better === 2 ? ' win' : ''), text: tbv == null ? '' : String(tbv) })
        ]));
      });
      if (!tb.children.length) tb.appendChild(el('tr', {}, [el('td', { colspan: 3, text: t('cmp.nodata') })]));
      holder.appendChild(head);
      holder.appendChild(el('div', { class: 'standings-wrap' }, [tb]));
      holder.appendChild(el('p', { class: 'season-note', text: t('cmp.note') }));
    }
    modal(function (close) {
      return el('div', { class: 'modal-head' }, [el('div', {}, [el('h3', { text: t('cmp.title') })]), el('button', { class: 'modal-close', text: '✕', onclick: close })]);
    }, (function () { var o = {}; o[t('cmp.button')] = function () { draw(); return holder; }; return o; })());
  }

// Printing / "save as PDF": a closed <details> prints as just its title, so every panel is opened for the
  // print and put back afterwards; the print stylesheet in match.css hides the controls.
  var _printBound = false, _openBefore = null;
  function bindPrint() {
    if (_printBound) return;
    _printBound = true;
    window.addEventListener('beforeprint', function () {
      _openBefore = [].map.call(document.querySelectorAll('details.panel'), function (x) { var was = x.open; x.open = true; return was; });
    });
    window.addEventListener('afterprint', function () {
      var ds = document.querySelectorAll('details.panel');
      if (_openBefore) [].forEach.call(ds, function (x, i) { x.open = !!_openBefore[i]; });
      _openBefore = null;
    });
  }

// The player's part in his team's last matches, read from the form guide already in the pack
  // (teams.<side>.form.recent[]: starting XI and goals / cards / substitutions of each match, API-Football).
  // Started / came on / not used, minutes (a substitution or a red card ends them; 90 otherwise, extra time not
  // counted, so "~"), goals and cards. A match whose lineup is missing is left out. Names are matched on
  // surname + first initial, and a name that fits two players of the squad is skipped, not guessed.
  function recentForm(d, side, p) {
    var tm = d.teams[side], guide = (tm.form && tm.form.recent) || [];
    if (!guide.length || !has(p.name)) return null;
    function toks(n) { return qsNorm(n).replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter(Boolean); }
    var mine = toks(p.name);
    function same(n) {
      if (!has(n)) return false;
      var x = toks(n);
      if (!x.length || !mine.length) return false;
      return x[x.length - 1] === mine[mine.length - 1] && x[0][0] === mine[0][0];
    }
    var twin = (tm.squad || []).some(function (q) { return q !== p && has(q.name) && toks(q.name).length && toks(q.name)[toks(q.name).length - 1] === mine[mine.length - 1] && toks(q.name)[0][0] === mine[0][0]; });
    if (twin) return null;
    var rows = [];
    guide.forEach(function (r) {
      var xi = r.lineups && r.lineups.us;
      if (!xi || !xi.length) return;
      var started = xi.some(function (x) { return same(x.name); });
      var on = null, off = null, red = null, goals = 0, yellow = 0;
      (r.events || []).forEach(function (e) {
        if (e.side !== 'us') return;
        if (e.type === 'sub') { if (same(e.playerIn)) on = e.minute; if (same(e.playerOut)) off = e.minute; }
        else if (same(e.player)) {
          if (e.type === 'goal') goals++;
          else if (e.type === 'yellow') yellow++;
          else if (e.type === 'red') red = e.minute;
        }
      });
      var played = started || on != null;
      var mins = 0;
      if (played) {
        var from = started ? 0 : (Number(on) || 0), to = 90;
        if (off != null) to = Math.min(to, Number(off) || 90);
        if (red != null) to = Math.min(to, Number(red) || 90);
        mins = Math.max(0, to - from);
      }
      rows.push({ r: r, role: started ? 'T' : (on != null ? 'R' : '—'), mins: mins, goals: goals, yellow: yellow, red: red != null });
    });
    if (!rows.length || !rows.some(function (x) { return x.role !== '—'; })) return null;
    var tb = el('table', { class: 'mc playerstats' }, [el('tr', {}, [t('rf.date'), t('rf.opp'), t('rf.res'), t('rf.role'), t('th.min'), t('th.goals'), '🟨', '🟥'].map(function (h) { return el('th', { text: h }); }))]);
    rows.forEach(function (x) {
      tb.appendChild(el('tr', {}, [
        el('td', { text: String(x.r.date || '').slice(5) }),
        el('td', { class: 'pst-name', text: (x.r.homeAway === 'A' ? '@ ' : '') + (x.r.opp || '') }),
        el('td', { text: (x.r.score || '') + (x.r.result ? ' ' + x.r.result : '') }),
        el('td', { text: x.role }),
        el('td', { text: x.mins ? '~' + x.mins : '' }),
        el('td', { text: x.goals ? String(x.goals) : '' }),
        el('td', { text: x.yellow ? String(x.yellow) : '' }),
        el('td', { text: x.red ? '1' : '' })
      ]));
    });
    var tot = rows.reduce(function (a, x) { return { m: a.m + x.mins, g: a.g + x.goals, st: a.st + (x.role === 'T' ? 1 : 0), pl: a.pl + (x.role !== '—' ? 1 : 0) }; }, { m: 0, g: 0, st: 0, pl: 0 });
    return el('div', { class: 'recent-form' }, [
      el('h4', { text: t('rf.title', { n: rows.length }) }),
      el('p', { class: 'season-note', text: t('rf.summary', { pl: tot.pl, n: rows.length, st: tot.st, m: tot.m, g: tot.g }) }),
      el('div', { class: 'standings-wrap' }, [tb]),
      el('p', { class: 'season-note', text: t('rf.note') })
    ]);
  }

// "Refresh the delegation": Superliga / Liga 2 only. Asks the database to start the delegations job for this match
  // (supabase/delegations.sql -> .github/workflows/fetch-delegations.yml), then looks at the published pack every 20 s
  // for up to 6 minutes and shows the referee and crew as soon as they arrive.
  var RO_DELEGATION_COMPS = { 'Superliga': 1, 'Liga 2': 1 };
  function delegationBtn(d) {
    if (!d.competition || !RO_DELEGATION_COMPS[d.competition.name] || !window.MC_COLLAB || !window.MC_COLLAB.requestDelegations) return null;
    var ko = d.kickoff ? new Date(d.kickoff).getTime() : NaN;
    if (!isNaN(ko) && ko < Date.now() - 3 * 3600000) return null;   // played already
    var status = el('span', { class: 'deleg-status' });
    var btn = el('button', { text: '↻ ' + t('deleg.button'), title: t('deleg.title') });
    var running = false;
    function say(key, extra) { status.textContent = t(key, extra || {}); }
    btn.addEventListener('click', function () {
      if (running) return;
      running = true; btn.disabled = true; say('deleg.asking');
      window.MC_COLLAB.requestDelegations(slug).then(function (r) {
        if (!r || !r.ok) { running = false; btn.disabled = false; say('deleg.err.' + ((r && r.reason) || 'error')); return; }
        say('deleg.waiting');
        var tries = 0, before = JSON.stringify([d.referee && d.referee.name, d.referee && d.referee.crew]);
        var timer = setInterval(function () {
          tries++;
          fetch('data/matches/' + encodeURIComponent(slug) + '.json?_=' + Date.now(), { cache: 'no-store' })
            .then(function (x) { return x.ok ? x.json() : null; })
            .then(function (doc) {
              if (!doc || !doc.referee) return;
              if (JSON.stringify([doc.referee.name, doc.referee.crew]) !== before) {
                clearInterval(timer);
                decodeEntitiesDeep(doc);
                d.referee = doc.referee;
                if (doc.sources) d.sources = doc.sources;
                running = false;
                render(d);
              }
            }).catch(function () {});
          if (tries >= 18) { clearInterval(timer); running = false; btn.disabled = false; say('deleg.none'); }
        }, 20000);
      });
    });
    return el('span', { class: 'deleg' }, [iconOnly(btn), status]);
  }

// Ctrl+K / "/" : jump to a player, coach, referee, panel or another match by typing a few letters.
  var _qsData = null, _qsBound = false;
  // accent-insensitive, and also folds the letters that have no decomposition (Turkish dotless \u0131, \u0142, \u00f8, \u0111, \u00df ...)
  var QS_FOLD = { '\u0131': 'i', '\u0142': 'l', '\u00f8': 'o', '\u0111': 'd', '\u00f0': 'd', '\u00df': 'ss', '\u00e6': 'ae', '\u0153': 'oe', '\u00fe': 'th' };
  function qsNorm(x) {
    return String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\u0131\u0142\u00f8\u0111\u00f0\u00df\u00e6\u0153\u00fe]/g, function (c) { return QS_FOLD[c]; });
  }
  function bindQuickSearch() {
    if (_qsBound) return;
    _qsBound = true;
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable);
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/')) {
        if (!_qsData || document.querySelector('.qs-back')) return;
        e.preventDefault();
        openQuickSearch(_qsData);
      }
    });
  }
  function openQuickSearch(d) {
    if (document.querySelector('.qs-back')) return;
    var items = [];
    ['home', 'away'].forEach(function (side) {
      var tm = d.teams[side];
      (tm.squad || []).forEach(function (p) {
        if (!has(p.name)) return;
        items.push({ kind: 'player', label: (p.number != null ? p.number + '. ' : '') + p.name, sub: (tm.shortName || tm.name) + (has(p.pos) ? ' · ' + p.pos : ''), key: qsNorm(p.name), go: function () { openPlayer(d, side, p); } });
      });
      if (tm.coach && has(tm.coach.name)) items.push({ kind: 'coach', label: tm.coach.name, sub: t('pitch.coach') + ' · ' + (tm.shortName || tm.name), key: qsNorm(tm.coach.name), go: function () { openCoach(d, side); } });
    });
    if (d.referee && has(d.referee.name)) items.push({ kind: 'referee', label: d.referee.name, sub: t('pitch.referee'), key: qsNorm(d.referee.name), go: function () { openRef(d); } });
    [].forEach.call(document.querySelectorAll('details.panel > summary'), function (sm) {
      var title = sm.textContent.replace(/[⠿⤢⤡]/g, '').trim();
      if (title) items.push({ kind: 'panel', label: title, sub: t('qs.panel'), key: qsNorm(title), go: function () { var dt = sm.parentElement; dt.open = true; dt.scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
    });
    (allFixtures || []).forEach(function (f) {
      if (!f.slug || f.slug === slug) return;
      items.push({ kind: 'match', label: f.home + ' – ' + f.away, sub: (f.comp || '') + ' · ' + (f.date || ''), key: qsNorm(f.home + ' ' + f.away + ' ' + f.comp), go: function () { location.href = 'match.html?m=' + encodeURIComponent(f.slug); } });
    });
    var ICON = { player: '👤', coach: '🧢', referee: '🧑‍⚖️', panel: '▤', match: '⚽' };
    var input = el('input', { type: 'search', class: 'qs-input', placeholder: t('qs.placeholder'), autocomplete: 'off', spellcheck: 'false' });
    var list = el('ul', { class: 'qs-list' });
    var back = el('div', { class: 'qs-back', onclick: function (e) { if (e.target === back) close(); } }, [el('div', { class: 'qs-box' }, [input, list])]);
    var shown = [], sel = 0;
    function close() { back.remove(); }
    function draw() {
      var q = qsNorm(input.value).replace(/\./g, ' ').trim().split(/\s+/).filter(Boolean);
      shown = items.filter(function (it) { return q.every(function (w) { return it.key.indexOf(w) >= 0; }); });
      shown.sort(function (a, b) {
        var sa = q.length && a.key.indexOf(q[0]) === 0 ? 0 : 1, sb = q.length && b.key.indexOf(q[0]) === 0 ? 0 : 1;
        return sa - sb;
      });
      if (!q.length) shown = items.filter(function (it) { return it.kind !== 'match'; });
      shown = shown.slice(0, 12);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.innerHTML = '';
      if (!shown.length) list.appendChild(el('li', { class: 'qs-none', text: t('qs.none') }));
      shown.forEach(function (it, i) {
        list.appendChild(el('li', { class: i === sel ? 'sel' : null, onclick: function () { pick(it); } }, [
          el('span', { class: 'qs-ico', text: ICON[it.kind] || '' }), el('span', { class: 'qs-lab', text: it.label }), el('small', { text: it.sub })
        ]));
      });
    }
    function pick(it) { close(); it.go(); }
    input.addEventListener('input', function () { sel = 0; draw(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
      else if (e.key === 'Enter' && shown[sel]) { e.preventDefault(); pick(shown[sel]); }
    });
    document.body.appendChild(back);
    draw();
    input.focus();
  }

// How old each kind of data is, as small coloured chips under the match line: when the pack was written, when
  // the daily API pass (squads, form, standings) last ran well (data/health.json), and the pre-kick-off check.
  // Green under 24 h, amber under 72 h, red older. The pack's own age is shown plain: an editorial pack built
  // days ahead is normal.
  function agoText(iso) {
    var ms = Date.now() - new Date(iso).getTime();
    if (isNaN(ms)) return null;
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 90) return t('fresh.min', { n: Math.max(1, m) });
    var h = Math.round(m / 60);
    if (h < 36) return t('fresh.h', { n: h });
    return t('fresh.d', { n: Math.round(h / 24) });
  }
  function freshChip(label, iso, colour) {
    var txt = iso ? agoText(iso) : null;
    if (!txt) return null;
    var h = (Date.now() - new Date(iso).getTime()) / 3600000;
    var cls = colour ? (h < 24 ? 'ok' : h < 72 ? 'warn' : 'old') : '';
    return el('span', { class: 'fresh-chip ' + cls, title: new Date(iso).toLocaleString(), text: label + ' ' + txt });
  }
  function freshnessLine(d) {
    var box = el('div', { class: 'mc-fresh' });
    var gen = freshChip(t('fresh.pack'), d.generatedAt, false);
    if (gen) box.appendChild(gen);
    var chk = d.refresh && d.refresh.at ? freshChip(t('fresh.check'), d.refresh.at, true) : null;
    if (chk) box.appendChild(chk);
    fetch('data/health.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (h) {
      if (!h) return;
      var w = (h.workflows || []).filter(function (x) { return x.name === 'Prefetch Preview Data'; })[0];
      var c = w && freshChip(t('fresh.api'), w.lastSuccessAt, true);
      if (c) box.insertBefore(c, chk || null);
    }).catch(function () {});
    return box;
  }

  // "Updated 15:40 - 3 changes": what scripts/prematch-refresh.mjs found on its last pre-kick-off check
  // (referee announced, new injuries, new headlines). Headlines are raw feed titles, flagged as unverified.
  function refreshBanner(d) {
    var r = d.refresh;
    if (!r || !r.at) return null;
    var when = new Date(r.at);
    if (isNaN(when)) return null;
    function clock(dt) {
      var hm = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return new Date().toDateString() === dt.toDateString() ? hm : dt.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + hm;
    }
    var list = (r.changes || []).slice().reverse();
    var summary = t('refresh.updated', { time: clock(when) }) + ' · ' + (list.length ? t('refresh.changes', { n: list.length }) : t('refresh.none'));
    var box = el('details', { class: 'refresh-banner' + (list.length ? ' has-changes' : '') }, [el('summary', { text: summary })]);
    if (!list.length) return box;
    var ul = el('ul');
    list.forEach(function (c) {
      var side = c.side && d.teams[c.side] ? (d.teams[c.side].shortName || d.teams[c.side].name) + ': ' : '';
      var tag = (c.kind === 'news' || c.kind === 'referee-hint') ? ' (' + t('refresh.news') + (c.source ? ', ' + c.source : '') + (c.published ? ', ' + c.published : '') + ')' : '';
      var icon = (c.kind === 'referee' || c.kind === 'referee-stats' || c.kind === 'referee-hint') ? '🧑‍⚖️ ' : c.kind === 'news' ? '📰 ' : '🩹 ';
      var li = el('li', {}, [document.createTextNode(icon + side)]);
      li.appendChild(c.url ? el('a', { href: c.url, target: '_blank', rel: 'noopener', text: c.text }) : document.createTextNode(c.text));
      li.appendChild(document.createTextNode(tag));
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  // A miniature, read-only tactical layout (just coloured dots + short
  // names, no photos/age/stats/drag/click-to-open) that stays fixed on
  // screen once the real pitch scrolls out of view, so the commentator
  // keeps sight of the actual lineup shape while reading panels further
  // down -- not just the score. Reuses the same layout()/place()/effXI()
  // formation math as the real pitch so the dots land in the same tactical
  // shape, just at a fraction of the size. Capped at 35% of the page width.
  function buildMiniPitch(d) {
    var vert = view.orientation === 'v';
    var nearKey = view.swapped ? 'away' : 'home';
    var shell = el('div', { class: 'mp-shell' + (vert ? ' vertical' : '') });
    ['home', 'away'].forEach(function (side) {
      var isNear = side === nearKey;
      var xi = effXI(d, side);
      var pts = slotPoints(xi, effFormation(d, side));
      xi.forEach(function (slot, i) {
        if (!has(slot.name)) return;
        var pos = place(pts[i] || { d: 0.03, w: 0.05 + i * 0.08 }, isNear);
        shell.appendChild(el('div', {
          class: 'mp-node ' + side,
          style: 'left:' + pos.left.toFixed(2) + '%;top:' + pos.top.toFixed(2) + '%'
        }, [el('span', { text: shortName(slot.name) })]));
      });
    });
    return shell;
  }

  // Drag the box itself (via its header) to reposition on screen, in fixed
  // viewport pixels. Persisted to mine.miniPitchPos so it stays put across
  // re-renders; overrides the default CSS top-right corner once set.
  function makeBoxDraggable(box, header) {
    header.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) return;
      // The close button lives in this header: capturing the pointer here would redirect its
      // click to the header and the button would never fire.
      if (e.target && e.target.closest && e.target.closest('.mp-close')) return;
      var startX = e.clientX, startY = e.clientY, moved = false;
      var startRect = box.getBoundingClientRect();
      try { header.setPointerCapture(e.pointerId); } catch (err) {}
      function move(ev) {
        if (!moved && Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) > 4) moved = true;
        if (!moved) return;
        var top = clamp(startRect.top + (ev.clientY - startY), 0, window.innerHeight - 40);
        var left = clamp(startRect.left + (ev.clientX - startX), 0, window.innerWidth - 40);
        box.style.top = top + 'px';
        box.style.left = left + 'px';
        box.style.right = 'auto';
      }
      function end() {
        header.removeEventListener('pointermove', move);
        header.removeEventListener('pointerup', end);
        header.removeEventListener('pointercancel', end);
        if (moved) {
          box._dragged = true;
          setTimeout(function () { box._dragged = false; }, 350);
          mine.miniPitchPos = { top: parseFloat(box.style.top), left: parseFloat(box.style.left) };
          saveMine();
        }
      }
      header.addEventListener('pointermove', move);
      header.addEventListener('pointerup', end);
      header.addEventListener('pointercancel', end);
    });
  }

  // Drag the left-edge grip to enlarge/shrink the mini pitch. The box is
  // normally anchored to the viewport's right edge (CSS `right:8px`, no
  // `left`) or, once repositioned via makeBoxDraggable, to an explicit
  // `left`/`top` pixel pair -- either way, growing the box from its LEFT
  // edge means the right edge must stay visually put, so this always works
  // from the box's live getBoundingClientRect() rather than trusting
  // whichever anchor happens to be authoritative right now.
  function makeBoxResizable(box, handle) {
    var MIN_W = 180, MAX_W = Math.round(window.innerWidth * 0.9);
    handle.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      var startX = e.clientX;
      var rect = box.getBoundingClientRect();
      var right = rect.right;
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      handle.classList.add('active');
      function move(ev) {
        var w = clamp(rect.width + (startX - ev.clientX), MIN_W, MAX_W);
        box.style.width = w + 'px';
        box.style.left = (right - w) + 'px';
        box.style.top = rect.top + 'px';
        box.style.right = 'auto';
      }
      function end() {
        handle.classList.remove('active');
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', end);
        handle.removeEventListener('pointercancel', end);
        mine.miniPitchPos = { top: parseFloat(box.style.top), left: parseFloat(box.style.left) };
        saveMine();
      }
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    });
  }

  // IntersectionObserver on the pitch row itself -- no manual scroll-
  // position math, and it naturally re-shows once scrolled back up to the
  // pitch. Torn down and rebuilt on every full render() (language/theme
  // switch, orientation, etc. all rebuild `root` from scratch, which would
  // otherwise leave a stale observer watching a detached node).
  var miniPitchObserver = null;
  function setupStickyMiniPitch(d) {
    if (miniPitchObserver) { miniPitchObserver.disconnect(); miniPitchObserver = null; }
    var old = document.querySelector('.mc-mini-pitch');
    if (old) old.remove();
    updateMiniPitchToggleLabel();
    if (mine.miniPitchClosed) return;
    var pitchRow = document.querySelector('.pitch-row .pitch-wrap');
    if (!pitchRow || typeof IntersectionObserver === 'undefined') return;

    var closeBtn = el('span', { class: 'mp-close', title: t('pitch.miniPitchClose'), text: '×' });
    closeBtn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    closeBtn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      mine.miniPitchClosed = true;
      saveMine();
      setupStickyMiniPitch(d);
    });
    var header = el('div', { class: 'mp-header' }, [
      el('span', { class: 'mp-team home', text: d.teams.home.shortName || shortName(d.teams.home.name) }),
      el('strong', { class: 'mp-score', text: scoreFor(d, 'home') + '–' + scoreFor(d, 'away') }),
      el('span', { class: 'mp-team away', text: d.teams.away.shortName || shortName(d.teams.away.name) }),
      closeBtn
    ]);
    var shell = buildMiniPitch(d);
    shell.title = t('pitch.scrollToTop');
    shell.addEventListener('click', function () {
      pitchRow.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    var resizeHandle = el('div', { class: 'mp-resize', title: t('pitch.miniPitchResize') });
    var box = el('div', { class: 'mc-mini-pitch' }, [header, shell, resizeHandle]);
    // A saved position can come from another screen size (it used to be synced
    // between users); one that would put the box outside this window is ignored.
    var mp = mine.miniPitchPos;
    if (mp && isFinite(mp.top) && isFinite(mp.left) && mp.top >= 0 && mp.left >= 0 &&
        mp.top < window.innerHeight - 60 && mp.left < window.innerWidth - 80) {
      box.style.top = mp.top + 'px';
      box.style.left = mp.left + 'px';
      box.style.right = 'auto';
    }
    if (mine.miniPitchWidth) box.style.width = mine.miniPitchWidth + 'px';
    document.body.appendChild(box);
    makeBoxDraggable(box, header);
    makeBoxResizable(box, resizeHandle);

    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(function () {
        // getBoundingClientRect(), not the observer entry's contentRect --
        // contentRect is always content-box regardless of box-sizing, but
        // box.style.width below sets the border-box size (global
        // box-sizing:border-box), so using contentRect here would shrink
        // the stored value by the padding+border on every reload.
        var w = Math.round(box.getBoundingClientRect().width);
        if (w && w !== mine.miniPitchWidth) { mine.miniPitchWidth = w; saveMine(); }
      });
      ro.observe(box);
    }

    miniPitchObserver = new IntersectionObserver(function (entries) {
      box.classList.toggle('show', !entries[0].isIntersecting);
    }, { threshold: 0 });
    miniPitchObserver.observe(pitchRow);
  }

  // Toolbar toggle to bring the mini pitch back after closing it (the box
  // itself only offers a close button, not a re-open one).
  function updateMiniPitchToggleLabel() {
    var btn = document.querySelector('.mp-toggle-btn');
    if (btn) btn.textContent = mine.miniPitchClosed ? t('toolbar.miniPitchShow') : t('toolbar.miniPitchHide');
  }

  function openCollaboration(data) {
    modal(function (close) {
      return el('div', { class: 'modal-head' }, [
        el('div', { class: 'avatar', text: '👥' }),
        el('div', {}, [el('h3', { text: t('collab.title') }), el('div', { class: 'sub', text: t('collab.subtitle') })]),
        el('button', { class: 'modal-close', text: '×', onclick: close })
      ]);
    }, {
      [t('collab.tabProfile')]: function () {
        var s = window.MC_COLLAB ? window.MC_COLLAB.status() : { configured: false };
        var field = el('input', { class: 'field', value: s.name || '', placeholder: t('collab.namePlaceholder') });
        var msg = el('div', { class: 'ev-empty', text: s.configured ? (s.online ? t('collab.online') : t('collab.offlinePrompt')) : t('collab.localOnly') });
        var saveName = el('button', { class: 'pick', text: t('collab.saveName'), onclick: async function () {
          if (!window.MC_COLLAB) return;
          await window.MC_COLLAB.setName(field.value); msg.textContent = t('collab.nameSaved', { name: window.MC_COLLAB.status().name || t('collab.defaultUser') });
        } });
        var email = el('input', { class: 'field', type: 'email', placeholder: t('collab.emailPlaceholder') });
        var sendLink = el('button', { class: 'pick', text: t('collab.sendMagicLink'), onclick: async function () {
          sendLink.disabled = true;
          try { var to = await window.MC_COLLAB.sendMagicLink(email.value); msg.textContent = t('collab.magicLinkSent', { email: to }); } catch (e) { msg.textContent = e.message || t('collab.magicLinkFailed'); }
          window.MC_COLLAB.lockLinkButton(sendLink);
        } });
        if (window.MC_COLLAB) window.MC_COLLAB.lockLinkButton(sendLink);
        var logout = el('button', { class: 'pick', text: t('collab.signOut'), onclick: async function () { await window.MC_COLLAB.signOut(); close(); render(data); } });
        var auth = s.configured && !s.online
          ? el('div', {}, [el('p', { text: t('collab.authIntro') }), email, el('div', { class: 'ev-btns' }, [sendLink])])
          : (s.online ? el('div', { class: 'ev-btns' }, [logout]) : null);
        return el('div', {}, [el('p', { text: t('collab.profileHint') }), field, el('div', { class: 'ev-btns' }, [saveName]), auth, msg]);
      },
      [t('collab.tabActivity')]: function () {
        var wrap = el('div', {}, [el('div', { class: 'ev-empty', text: t('collab.activityLoading') }) ]);
        if (!window.MC_COLLAB || !window.MC_COLLAB.configured()) { wrap.firstChild.textContent = t('collab.activityUnavailable'); return wrap; }
        window.MC_COLLAB.changes(slug).then(function (items) {
          wrap.innerHTML = '';
          if (!items.length) { wrap.appendChild(el('div', { class: 'ev-empty', text: t('collab.activityEmpty') })); return; }
          items.forEach(function (item) { wrap.appendChild(el('div', { class: 'ev-row' }, [el('span', { text: item.display_name + ' — ' + item.summary }), el('time', { text: new Date(item.changed_at).toLocaleString(I18N.localeTag(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) })])); });
        });
        return wrap;
      }
    });
  }

  function skeletonBanner(d) {
    var haveSquads = (d.teams.home.squad || []).length && (d.teams.away.squad || []).length;
    var lead = d._partial
      ? t('skeleton.partialLead')
      : t('skeleton.noneLead') +
        (haveSquads ? t('skeleton.squadsLoaded') : ' ') +
        t('skeleton.fillRest');
    var tail = haveSquads
      ? t('skeleton.tailWithSquads')
      : t('skeleton.tailNoSquads');
    return el('div', { class: 'skeleton-banner' }, [
      el('span', { text: lead + tail })
    ]);
  }

  function metaLine(d) {
    var bits = [];
    if (has(d.competition.name)) bits.push(d.competition.name);
    if (has(d.competition.round)) bits.push(d.competition.round);
    if (has(d.kickoff)) {
      var dt = new Date(d.kickoff);
      bits.push(isNaN(dt) ? d.kickoff : dt.toLocaleString(I18N.localeTag(), { weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' }));
    }
    if (has(d.venue && d.venue.name)) bits.push(d.venue.name + (has(d.venue.city) ? ', ' + d.venue.city : ''));
    if (has(d.broadcast)) bits.push('📺 ' + d.broadcast);
    return bits.join('  ·  ');
  }

  function pitch(d) {
    var vert = view.orientation === 'v';
    var nearKey = view.swapped ? 'away' : 'home';
    var shell = el('div', { class: 'pitch-shell' + (vert ? ' vertical' : '') + (view.fullNames ? ' full-names' : '') + (view.labelSize === 1 ? ' lbl-1' : view.labelSize === 2 ? ' lbl-2' : '') }, [
      el('div', { class: 'pitch-lines' }),
      el('div', { class: 'pitch-box a' }),
      el('div', { class: 'pitch-box b' })
    ]);

    ['home', 'away'].forEach(function (side) {
      var tm = d.teams[side];
      var isNear = side === nearKey;
      var xi = effXI(d, side);
      var pts = slotPoints(xi, effFormation(d, side));
      var squad = effSquad(d, side);
      xi.forEach(function (slot, i) {
        var isEmpty = !has(slot.name);
        var full = isEmpty ? null : playerByNameOrNum(squad, slot);
        var pkey = slot.number != null ? String(slot.number) : slot.name;
        // a slot written without a number was keyed by name: keep a position dragged under that key
        var override = pkey && mine.lineup && mine.lineup[side] && (mine.lineup[side][pkey] || (slot.name && mine.lineup[side][slot.name]));
        var pos = place(override || pts[i] || { d: 0.03, w: 0.05 + i * 0.08 }, isNear);
        var stat = full && full.status;
        var usePhoto = !!(view.photos && !isEmpty && full && full.photo);
        var cap = !isEmpty && isCaptain(side, full || slot);
        var ec = full ? evCounts(side, full) : { goal: 0, owngoal: 0, yellow: 0, red: 0 };
        var badges = null;
        if (ec.goal || ec.owngoal || ec.yellow || ec.red) {
          badges = el('div', { class: 'node-badges' }, [
            ec.goal ? el('span', { class: 'nb goal', text: '⚽' + (ec.goal > 1 ? '×' + ec.goal : '') }) : null,
            ec.owngoal ? el('span', { class: 'nb og', text: 'AG' + (ec.owngoal > 1 ? '×' + ec.owngoal : '') }) : null,
            ec.yellow ? el('span', { class: 'nb yc', text: ec.yellow > 1 ? String(ec.yellow) : '' }) : null,
            ec.red ? el('span', { class: 'nb rc' }) : null
          ]);
        }
        var node = el('div', {
          class: 'node ' + side + (isEmpty ? ' empty' : (stat && stat !== 'available' ? ' status-' + stat : '')) + (override ? ' moved' : '') + (ec.red ? ' sent-off' : '') + (cap ? ' is-captain' : ''),
          style: 'left:' + pos.left.toFixed(2) + '%;top:' + pos.top.toFixed(2) + '%',
          title: isEmpty ? t('pitch.addPlayerHere') : t('pitch.dragOrClick'),
          onclick: function () {
            if (node._dragged) { node._dragged = false; return; }
            if (isEmpty) openAddPlayer(d, side, i);
            else if (full) openPlayer(d, side, full);
          }
        }, [
          el('div', { class: 'disc' + (usePhoto ? ' has-photo' : '') }, [
            usePhoto ? el('img', { class: 'disc-photo', src: full.photo, alt: '', loading: 'lazy', onerror: function () {
              // broken/missing photo: fall back to the plain numbered dot
              var dsc = this.parentNode;
              if (dsc) {
                dsc.classList.remove('has-photo');
                var nc = dsc.querySelector('.num-corner');
                if (nc) nc.classList.remove('num-corner');
              }
              this.remove();
            } }) : null,
            el('span', { class: usePhoto ? 'num-corner' : '', text: isEmpty ? '+' : (slot.number != null ? String(slot.number) : (full && full.number != null ? String(full.number) : (slot.pos || ''))) }),
            cap ? el('span', { class: 'cap-mark', text: 'C' }) : null,
            (!isEmpty && stat && stat !== 'available') ? el('span', { class: 'status-mark ' + stat, title: statusLabel(stat), text: stat === 'doubt' ? '!' : stat === 'out' ? '✚' : '✕' }) : null
          ]),
          badges,
          el('div', { class: 'lbl', text: isEmpty ? t('pitch.emptySlot') : (view.fullNames ? (slot.name || '') : shortName(slot.name)) }),
          (!isEmpty && full && playerSubLabel(d, full))
            ? el('div', { class: 'lbl-sub', text: playerSubLabel(d, full) })
            : null,
          (!isEmpty && onLoan(full)) ? el('div', { class: 'lbl-loan', text: loanShort(full), title: loanText(full) }) : null,
          (!isEmpty && full && statLine(full))
            ? el('div', { class: 'lbl-stat', text: statLine(full) })
            : null
        ]);
        makeDraggable(node, shell, function (p) {
          mine.lineup = mine.lineup || {};
          mine.lineup[side] = mine.lineup[side] || {};
          mine.lineup[side][pkey] = unplace(p.left, p.top, isNear);
          saveMine();
          node.classList.add('moved');
        });
        shell.appendChild(node);
      });
      // coach mini-card — near team's coach sits at the near end, far team's at the far end
      var coachCorner = vert ? (isNear ? 'bl' : 'tr') : (isNear ? 'tl' : 'tr');
      if (tm.coach && has(tm.coach.name)) {
        shell.appendChild(el('div', { class: 'card-slot ' + coachCorner }, [
          el('div', { class: 'mini-card', onclick: function () { openCoach(d, side); } }, [
            el('div', { class: 'mc-role', text: t('pitch.coach') }),
            el('div', { class: 'mc-name', text: tm.coach.name }),
            el('div', { class: 'mc-line', text: [has(tm.coach.country) ? tm.coach.country : null, has(tm.coach.age) ? t('player.ageValue', { n: tm.coach.age }) : null, effFormation(d, side)].filter(Boolean).join(' · ') }),
            staffMarks(d, side)
          ])
        ]));
      } else {
        shell.appendChild(el('div', { class: 'card-slot ' + coachCorner }, [
          el('div', { class: 'mini-card add-card', onclick: function () { openEditCoach(d, side); } }, [
            el('div', { class: 'mc-name', text: t('pitch.addCoach') })
          ])
        ]));
      }
    });

    // referee — on the halfway line
    if (d.referee && has(d.referee.name)) {
      shell.appendChild(el('div', { class: 'card-slot ref ' + (vert ? 'cr' : 'bc') }, [
        el('div', { class: 'mini-card', onclick: function () { openRef(d); } }, [
          el('div', { class: 'mc-role', text: t('pitch.referee') }),
          el('div', { class: 'mc-name', text: d.referee.name }),
          el('div', { class: 'mc-line', text: [has(d.referee.country) ? d.referee.country : null, has(d.referee.ycPerMatch) ? t('pitch.ycPerMatch', { n: d.referee.ycPerMatch }) : null].filter(Boolean).join(' · ') })
        ])
      ]));
    } else {
      shell.appendChild(el('div', { class: 'card-slot ref ' + (vert ? 'cr' : 'bc') }, [
        el('div', { class: 'mini-card add-card', onclick: function () { openEditReferee(d); } }, [
          el('div', { class: 'mc-name', text: t('pitch.addReferee') })
        ])
      ]));
    }

    return el('div', { class: 'pitch-wrap' }, [matchGraphic(d), shell, benchStrip(d), subsStrip(d)]);
  }

  // A non-null confirmedXI means API-Football itself reported the official
  // lineup at build time (the research skill then copies it into
  // predictedXI, since that's what the pitch always renders) -- this badge
  // is the only place that fact stays visible instead of silently blending
  // into an ordinary predicted XI.
  function apiConfirmedBadge(d, side) {
    var tm = d.teams[side];
    if (!tm.confirmedXI) return null;
    var at = tm._apiAt ? timeLabel(tm._apiAt) : '';
    return el('span', {
      class: 'api-confirmed-tag',
      title: at ? t(tm._apiSource === 'espn' ? 'pitch.espnConfirmedTitleAt' : 'pitch.apiConfirmedTitleAt', { time: at }) : t('pitch.apiConfirmedTitle'),
      text: t(tm._apiSource === 'espn' ? 'pitch.espnConfirmedTag' : 'pitch.apiConfirmedTag') + (at ? ' · ' + at : '')
    });
  }
  function matchGraphic(d) {
    var score = el('div', { class: 'match-graphic-score' }, [
      el('span', { class: 'mgs-side home' }, [
        el('span', { class: 'mgs-team home', text: d.teams.home.name }),
        apiConfirmedBadge(d, 'home'),
        formationSelect(d, 'home'),
        discSwatch(d, 'home')
      ]),
      el('strong', { class: 'mgs-result', text: scoreFor(d, 'home') + ' – ' + scoreFor(d, 'away') }),
      el('span', { class: 'mgs-side away' }, [
        discSwatch(d, 'away'),
        formationSelect(d, 'away'),
        apiConfirmedBadge(d, 'away'),
        el('span', { class: 'mgs-team away', text: d.teams.away.name })
      ])
    ]);
    var cornersHeading = el('div', { class: 'corner-counter-h', text: t('pitch.cornersHeading') });
    var corners = el('div', { class: 'corner-counter' });
    ['home', 'away'].forEach(function (side) {
      var c = cornerCounts(side), team = d.teams[side];
      var row = el('div', { class: 'corner-team ' + side }, [
        el('strong', { text: team.shortName || team.name }),
        el('span', { class: 'corner-total', text: t('pitch.cornerTotal', { n: c.left + c.right }) })
      ]);
      ['left', 'right'].forEach(function (flank) {
        var flankLabel = flank === 'left' ? t('pitch.left') : t('pitch.right');
        row.appendChild(el('span', { class: 'corner-cell' }, [
          el('span', { class: 'corner-label', text: flankLabel }),
          el('button', { class: 'corner-btn', title: t('pitch.cornerMinus', { side: flankLabel }), text: '−', onclick: function () { adjustCorner(d, side, flank, -1); } }),
          el('b', { text: String(c[flank]) }),
          el('button', { class: 'corner-btn', title: t('pitch.cornerPlus', { side: flankLabel }), text: '+', onclick: function () { adjustCorner(d, side, flank, 1); } })
        ]));
      });
      corners.appendChild(row);
    });
    liveChipEl = el('div', { class: 'mgs-api', hidden: '' });
    liveChipFill(d);
    return el('div', { class: 'match-graphic' }, [score, liveChipEl, cornersHeading, corners]);
  }

  // The substitutes' bench, drawn on the touchline below the pitch — one row per
  // team. Chips open the player card (Schimbă tab to send them on). "＋/✎" picks
  // which squad players sit on the bench; "↺" returns to the full implicit bench.
  function benchStrip(d) {
    var wrap = el('div', { class: 'bench-strip' });
    ['home', 'away'].forEach(function (side) {
      var players = benchList(d, side);
      var explicit = !!(mine.bench && mine.bench[side] && mine.bench[side].length);
      var confirmed = isLineupConfirmed(side);
      var squad = effSquad(d, side);
      var row = el('div', { class: 'bench-team ' + side }, [
        el('span', { class: 'bench-label', text: t('pitch.benchLabel', { team: d.teams[side].shortName || d.teams[side].name }) }),
        el('button', { class: 'bench-add', title: t('pitch.pickBench'), text: explicit ? '✎' : '＋', onclick: function () { openBenchPicker(d, side); } })
      ]);
      if (explicit) {
        row.appendChild(el('button', { class: 'bench-add', title: t('pitch.allBench'), text: '↺', onclick: function () { setBench(d, side, null); } }));
      }
      row.appendChild(el('button', {
        class: 'bench-add' + (confirmed ? ' is-on' : ''),
        title: confirmed ? t('pitch.undoConfirmLineup') : t('pitch.confirmLineup'),
        text: confirmed ? '✓' : '☐',
        onclick: function () { setLineupConfirmed(d, side, !confirmed); }
      }));
      if (confirmed) row.appendChild(el('span', { class: 'confirmed-tag', text: t('pitch.lineupConfirmedTag') }));
      if (d.teams[side].confirmedXI && d.teams[side].substitutes && d.teams[side].substitutes.length) {
        row.appendChild(el('span', { class: 'api-confirmed-tag', title: t('pitch.apiBenchTitle'), text: t('pitch.apiBenchTag') }));
      }
      if (!players.length) {
        row.appendChild(el('span', { class: 'bench-empty', text: explicit ? t('pitch.benchNone') : '—' }));
      }
      players.forEach(function (p) {
        var full = playerByNameOrNum(squad, p);
        var st = full && full.status;
        row.appendChild(el('button', {
          class: 'bench-chip' + (st && st !== 'available' ? ' status-' + st : '') + (isCaptain(side, p) ? ' is-captain' : ''),
          title: t('pitch.nodeTitle', { name: p.name, tags: (isCaptain(side, p) ? t('pitch.captainTag') : '') + (st && st !== 'available' ? ' · ' + statusLabel(st) : '') }),
          onclick: function () { openPlayer(d, side, full); }
        }, [
          el('span', { class: 'bench-num', text: p.number != null ? String(p.number) : '' }),
          el('span', { class: 'bench-nm', text: shortName(p.name) })
        ]));
      });
      wrap.appendChild(row);
    });
    return wrap;
  }

  // Asked once, right after this match is added to favourites -- the first
  // moment a user actively signals "I'm going to read this one", so it's the
  // natural place to also ask which language they want to read it in. The
  // answer just drives the same site-wide language switch as the RO/EN/DE/IT
  // switcher already in the toolbar (I18N.setLang); it doesn't touch the
  // translation pipeline, which already produces EN/DE/IT for every ready
  // match on its own daily schedule regardless of what's picked here.
  function askFavouriteLang() {
    return new Promise(function (resolve) {
      var done = false;
      function finish(code) { if (done) return; done = true; back.remove(); document.removeEventListener('keydown', onKey); resolve(code); }
      var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) finish(null); } });
      function onKey(e) { if (e.key === 'Escape') finish(null); }
      document.addEventListener('keydown', onKey);
      var pills = el('div', { class: 'notes-row' }, I18N.LANGS.map(function (code) {
        return el('button', { class: 'pick', title: I18N.LANG_NAMES[code], text: code.toUpperCase(), onclick: function () { finish(code); } });
      }));
      back.appendChild(el('div', { class: 'modal', style: 'max-width:340px' }, [
        el('div', { class: 'modal-body' }, [
          el('p', { class: 'sub-note', text: t('toolbar.favLangPrompt') }),
          pills,
          el('button', { class: 'bench-add', text: t('toolbar.favLangSkip'), onclick: function () { finish(null); } })
        ])
      ]));
      document.body.appendChild(back);
    });
  }

  function openBenchPicker(d, side) {
    var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    var xiKeys = effXI(d, side).map(keyOf);
    var cur = (mine.bench && mine.bench[side]) || null;
    var chosen = {};
    var cand;
    var list = el('div', { class: 'bench-pick-list' });
    function redraw() {
      cand = effSquad(d, side).filter(function (p) { return xiKeys.indexOf(keyOf(p)) < 0; });
      (cur || cand.map(keyOf)).forEach(function (k) { if (!(k in chosen)) chosen[k] = true; });
      list.innerHTML = '';
      groupPick(cand).forEach(function (grp) {
        list.appendChild(el('h4', { text: grp.label }));
        grp.items.forEach(function (p) {
          var k = keyOf(p);
          if (!(k in chosen)) chosen[k] = true;
          var b = el('button', {
            class: 'bench-pick' + (chosen[k] ? ' on' : ''),
            text: (p.number != null ? '#' + p.number + '  ' : '') + p.name + (p.status && p.status !== 'available' ? '  ·  ' + statusLabel(p.status) : ''),
            onclick: function () { chosen[k] = !chosen[k]; b.classList.toggle('on', !!chosen[k]); }
          });
          list.appendChild(b);
        });
      });
      if (!cand.length) list.appendChild(el('p', { class: 'sub-note', text: t('bench.none') }));
    }
    redraw();

    var manual = manualAddForm(side, t('benchPicker.addToBench'), function () { redraw(); });

    back.appendChild(el('div', { class: 'modal', style: 'max-width:400px' }, [
      el('div', { class: 'modal-head' }, [
        el('h3', { text: t('bench.title', { team: d.teams[side].name }) }),
        el('button', { class: 'modal-close', text: '✕', onclick: close })
      ]),
      el('div', { class: 'modal-body' }, [
        el('p', { class: 'sub-note', text: t('bench.hint') }),
        el('div', { class: 'notes-row' }, [
          el('button', { class: 'pick', text: t('benchPicker.deselectAll'), onclick: function () {
            cand.forEach(function (p) { chosen[keyOf(p)] = false; });
            redraw();
          } })
        ]),
        list,
        manual.el,
        el('div', { class: 'notes-row' }, [
          el('button', { class: 'pick', text: t('common.save'), onclick: function () {
            var keys = Object.keys(chosen).filter(function (k) { return chosen[k]; });
            setBench(d, side, keys.length === cand.length ? null : keys);
            close();
          } })
        ])
      ])
    ]));
    document.body.appendChild(back);
  }

  // Below the pitch: one line per team listing the manual swaps, each removable.
  // Under the pitch, per team: the lineup corrections and in-match substitutions
  // AND the goals / own goals / cards entered for the match, in minute order.
  // Every chip has a ✕ that removes that one entry.
  function subsStrip(d) {
    var strip = el('div', { class: 'subs-strip' });
    var evRows = collectEvents(d).filter(function (r) { return r.type !== 'sub'; });
    ['home', 'away'].forEach(function (side) {
      var pred = baseXI(d, side);
      var ov = xiChanges(d, side);
      var items = [];
      pred.forEach(function (orig, i) {
        var cur = ov[i];
        if (!(cur && !sameP(cur, orig))) return;
        var kind = (cur.kind === 'sub') ? 'sub' : 'xi';
        var mm = cur.minute;
        items.push({ minute: (kind === 'sub' && mm != null) ? mm : -1, node: el('span', { class: 'sub-chip ' + kind }, [
          el('span', { class: 'sub-kind', text: kind === 'sub' ? t('sub.badgeMatch') : t('sub.badgeLineup') }),
          (kind === 'sub' && mm != null) ? el('span', { class: 'sub-min-badge', text: mm + "'" }) : null,
          el('span', { text: shortName(orig.name) + '  ' + (kind === 'sub' ? '↦' : '⇄') + '  ' + shortName(cur.name) }),
          el('button', { text: '✕', title: t('sub.cancel'), onclick: function () { clearSub(d, side, i); } })
        ]) });
      });
      evRows.filter(function (r) { return r.side === side; }).forEach(function (r) {
        var meta = evMeta(r.type);
        if (!meta) return;
        items.push({ minute: r.minute == null ? 999 : r.minute, node: el('span', { class: 'sub-chip ev ' + r.type, title: meta.label }, [
          r.minute != null ? el('span', { class: 'sub-min-badge', text: r.minute + "'" }) : null,
          el('span', { text: meta.icon + (r.type === 'owngoal' ? ' ' + t('panel.ownGoalSuffix').trim() : '') + '  ' + shortName(r.player.name) }),
          el('button', { text: '✕', title: t('common.delete'), onclick: function () { delEvent(r.side, r.player, r.id); rerenderPitch(d); rerenderPanels(d); } })
        ]) });
      });
      if (!items.length) return;
      items.sort(function (x, y) { return x.minute - y.minute; });
      var row = el('div', { class: 'subs-team' }, [el('span', { class: 'subs-label', text: d.teams[side].name })]);
      items.forEach(function (it) { row.appendChild(it.node); });
      strip.appendChild(row);
    });
    return strip;
  }

  // form-guide helpers: "2026-08-29" -> "29.08"; strip the country prefix and
  // collapse friendlies for the competition label
  function fgDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
    return m ? m[3] + '.' + m[2] : (has(s) ? s : '');
  }
  function fgComp(c) {
    if (!has(c)) return '';
    if (/friendl|amical/i.test(c)) return t('panel.friendly');
    return String(c).replace(/^(France|England|Spain|Italy|Germany|Romania|Europe|Elite Club)\s+/i, '');
  }
  // full league table; the two teams in this fixture are highlighted
  function standingsTable(d) {
    var s = d.standings || {};
    var rows = s.rows || [];
    if (!rows.length) return el('div', { text: t('common.na') });
    var mine = {};
    [d.teams.home, d.teams.away].forEach(function (t) { mine[teamKey(t.name)] = true; });
    var head = el('tr', {}, [t('standings.rank'), t('standings.team'), t('standings.played'), t('standings.win'), t('standings.draw'), t('standings.loss'), t('standings.goals'), t('standings.gd'), t('standings.points')].map(function (h) {
      return el('th', { text: h });
    }));
    var tb = el('table', { class: 'mc standings' }, [head]);
    rows.forEach(function (r) {
      var gd = r.gd == null ? '' : (r.gd > 0 ? '+' + r.gd : '' + r.gd);
      tb.appendChild(el('tr', { class: mine[teamKey(r.team)] ? 'is-mine' : null }, [
        el('td', { text: r.rank == null ? '' : r.rank }),
        el('td', { class: 'st-team', text: has(r.team) ? r.team : '—' }),
        el('td', { text: r.played == null ? '' : r.played }),
        el('td', { text: r.win == null ? '' : r.win }),
        el('td', { text: r.draw == null ? '' : r.draw }),
        el('td', { text: r.loss == null ? '' : r.loss }),
        el('td', { text: (r.gf == null ? '' : r.gf) + ':' + (r.ga == null ? '' : r.ga) }),
        el('td', { text: gd }),
        el('td', { class: 'st-pts', text: r.points == null ? '' : r.points })
      ]));
    });
    return el('div', { class: 'standings-wrap' }, [tb]);
  }
  function shortName(name) {
    if (chosenNames[name]) return name;
    var parts = String(name || '').split(/\s+/).filter(Boolean);
    if (parts.length < 2) return name || '';
    // drop a trailing generational suffix (Jr., Sr., II, III)
    if (/^(jr|sr|ii|iii|iv)\.?$/i.test(parts[parts.length - 1])) parts.pop();
    var last = parts[parts.length - 1];
    return parts.length > 1 ? parts[0].charAt(0) + '. ' + last : last;
  }
  // A jersey number is not always unique within a squad (API-Football has
  // shown two different players sharing a number, e.g. a fringe/injured
  // reserve and the actual first-team player) -- matching on number alone
  // then picking the first hit can silently show the WRONG player's card
  // for a real predicted starter. apiId is the one truly unique identity
  // key both predictedXI/confirmedXI slots and squad entries carry when
  // known, so it takes priority; number/name stay as the fallback for
  // manually-added players and slots without an apiId.
  function playerByNameOrNum(squad, slot) {
    squad = squad || [];
    if (slot.apiId != null) {
      var byApiId = squad.filter(function (p) { return p.apiId != null && p.apiId === slot.apiId; })[0];
      if (byApiId) return byApiId;
    }
    // Exact name before number: when two squad members share a shirt number
    // (a real, recurring case -- a transferred-out player's number not yet
    // freed up) an OR'd number-or-name filter can return either one, since
    // the number match alone doesn't distinguish them. A name match does.
    var byName = slot.name != null ? squad.filter(function (p) { return p.name === slot.name; })[0] : null;
    if (byName) return byName;
    return squad.filter(function (p) {
      return slot.number != null && p.number === slot.number;
    })[0] || { name: slot.name, number: slot.number, pos: slot.pos, role: 'MID' };
  }

  /* ---------- panels ---------- */
  function panel(title, bodyNode, opts) {
    opts = opts || {};
    var d = el('details', { class: 'panel' + (opts.lead ? ' lead' : ''), open: opts.open ? '' : null }, [
      el('summary', { text: title }),
      el('div', { class: 'body' }, [bodyNode])
    ]);
    return d;
  }
  function toggleAll() {
    var ds = document.querySelectorAll('details.panel');
    var anyClosed = [].some.call(ds, function (x) { return !x.open; });
    [].forEach.call(ds, function (x) { x.open = anyClosed; });
  }

  // "[3]" at the end of a point is a pointer to sources[2] (1-based; see the match-data-json skill): shown as a small
  // clickable superscript. A number that is not in sources[] stays as plain text.
  function citeFragment(text) {
    var frag = document.createDocumentFragment();
    var src = (_qsData && _qsData.sources) || [];
    var re = /\[(\d{1,2})\]/g, last = 0, m;
    while ((m = re.exec(text))) {
      var s0 = src[Number(m[1]) - 1];
      if (!s0 || !s0.url) continue;
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      frag.appendChild(el('sup', { class: 'cite' }, [el('a', { href: s0.url, target: '_blank', rel: 'noopener', title: s0.name + (s0.accessed ? ' · ' + s0.accessed : ''), text: '[' + m[1] + ']' })]));
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }
  function ul(items, opts) {
    var talk = !!(opts && opts.talk);
    return el('ul', {}, (items || []).filter(has).map(function (text) {
      if (!talk) { var li0 = el('li'); li0.appendChild(citeFragment(text)); return li0; }
      var li = el('li', { class: talkState(text) === 2 ? 'said' : null, 'data-talk': talkKey(text) }, [talkMark(text)]);
      li.appendChild(citeFragment(text));
      return li;
    }));
  }

  // "De spus": the commentator's own checklist of points to say. Each bullet of the story / team info / club
  // facts / venue lists carries a mark that cycles  ☆ (nothing)  ->  ★ (to say)  ->  ✓ (said)  ->  ☆. Marked
  // points are copied, with their text, into the "De spus" panel (mine.talk, private to the user and synced to their devices, never shared), so they
  // survive a regenerated pack, and said ones are struck through everywhere the same text appears.
  var TALK_ICON = ['☆', '★', '✓'];
  function talkKey(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function talkState(text) {
    var e = mine.talk && mine.talk[talkKey(text)];
    return e ? e.s : 0;
  }
  // the extra class of a line that carries a mark: "starred" while it is still to be said, "said" afterwards
  function talkClass(text) { var s = talkState(text); return s === 2 ? ' said' : s === 1 ? ' starred' : ''; }
  // a deleted line takes its mark with it (true when there was one: the caller saves)
  function talkForget(text) {
    var k = talkKey(text);
    if (!mine.talk || !mine.talk[k]) return false;
    delete mine.talk[k];
    if (!Object.keys(mine.talk).length) delete mine.talk;
    return true;
  }
  function talkMark(text) {
    var b = el('button', { class: 'talk-mark s' + talkState(text), type: 'button', 'data-talk': talkKey(text), title: t('talk.mark'), text: TALK_ICON[talkState(text)] });
    b.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var next = (talkState(text) + 1) % 3;
      mine.talk = mine.talk || {};
      if (next) mine.talk[talkKey(text)] = { t: text, s: next }; else delete mine.talk[talkKey(text)];
      if (!Object.keys(mine.talk).length) delete mine.talk;
      saveMine();
      talkSync();
    });
    return b;
  }
  // bring every mark on the page, and the "De spus" list, in line with mine.talk
  function talkSync() {
    [].forEach.call(document.querySelectorAll('button.talk-mark'), function (b) {
      var e = mine.talk && mine.talk[b.getAttribute('data-talk')];
      var s = e ? e.s : 0;
      b.className = 'talk-mark s' + s;
      b.textContent = TALK_ICON[s];
    });
    [].forEach.call(document.querySelectorAll('li[data-talk], .note[data-talk], .px-row[data-talk]'), function (li) {
      var e = mine.talk && mine.talk[li.getAttribute('data-talk')];
      li.classList.toggle('said', !!(e && e.s === 2));
      if (li.tagName !== 'LI') li.classList.toggle('starred', !!(e && e.s === 1));
    });
    var box = document.getElementById('talk-list');
    if (box) talkFill(box);
  }
  function talkFill(box) {
    box.innerHTML = '';
    var all = Object.keys(mine.talk || {}).map(function (k) { return { k: k, t: mine.talk[k].t, s: mine.talk[k].s }; });
    if (!all.length) { box.appendChild(el('p', { class: 'talk-empty', text: t('talk.empty') })); return; }
    var list = el('ul', { class: 'talk-list' });
    all.sort(function (a, b) { return a.s - b.s; }).forEach(function (x) {
      var li = el('li', { class: x.s === 2 ? 'said' : null }, [talkMark(x.t), document.createTextNode(x.t)]);
      list.appendChild(li);
    });
    box.appendChild(list);
    if (all.some(function (x) { return x.s === 2; })) {
      box.appendChild(el('button', { class: 'pick', type: 'button', text: t('talk.clearSaid'), onclick: function () {
        Object.keys(mine.talk || {}).forEach(function (k) { if (mine.talk[k].s === 2) delete mine.talk[k]; });
        if (!Object.keys(mine.talk).length) delete mine.talk;
        saveMine();
        talkSync();
      } }));
    }
  }
  function talkPanelBody() {
    var box = el('div', { id: 'talk-list' });
    talkFill(box);
    return box;
  }

  // Per-team "Informații echipă" — the old FIRE bars, moved to a column on that
  // team's flank of the pitch (see render()). null when the team has no stories.
  function teamAside(d, side) {
    var tm = d.teams[side];
    var box = el('div', { class: 'team-aside ' + side }, [
      el('div', { class: 'team-aside-title', text: t('aside.teamInfo', { team: tm.shortName || tm.name }) })
    ]);
    (tm.stories || []).forEach(function (s) {
      box.appendChild(el('div', { class: 'story-bar' }, [el('h4', { text: s.title }), ul(s.bullets, { talk: true })]));
    });
    box.appendChild(el('div', { class: 'ta-add-h', text: t('aside.yourNotes') }));
    box.appendChild(extrasBox('teaminfo:' + side, t('aside.addInfo', { team: tm.name })));
    return box;
  }

  /* ---------- context panel: what is at stake, rest, XI comparison, who stands out ----------
     Everything is computed from data already in the pack (standings, form, squad stats): no extra
     fetch, no model. */
  function normTeam(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function standingsIndex(d, tm) {
    var rows = (d.standings && d.standings.rows) || [];
    var n = normTeam(tm.name), i;
    for (i = 0; i < rows.length; i++) if (normTeam(rows[i].team) === n) return i;
    for (i = 0; i < rows.length; i++) {
      var r = normTeam(rows[i].team);
      if (r && n && (r.indexOf(n) >= 0 || n.indexOf(r) >= 0)) return i;
    }
    return -1;
  }
  function dayNum(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null;
  }
  function ddmmyyyy(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? m[3] + '.' + m[2] + '.' + m[1] : String(iso || '');
  }
  function ctxLine(label, value) {
    return el('p', { class: 'ctx-line', html: '<b>' + esc(label) + '</b> ' + esc(value) });
  }

  // new table position of both teams for each of the three results
  function scenarioTable(d) {
    var rows = (d.standings && d.standings.rows) || [];
    var hi = standingsIndex(d, d.teams.home), ai = standingsIndex(d, d.teams.away);
    if (hi < 0 || ai < 0 || hi === ai) return null;
    var hn = d.teams.home.shortName || d.teams.home.name, an = d.teams.away.shortName || d.teams.away.name;
    function place(hd, ad) {
      var list = rows.map(function (r, i) {
        return { i: i, points: (r.points || 0) + (i === hi ? hd : 0) + (i === ai ? ad : 0), gd: r.gd || 0, gf: r.gf || 0, rank: r.rank || i + 1 };
      });
      list.sort(function (a, b) { return (b.points - a.points) || (b.gd - a.gd) || (b.gf - a.gf) || (a.rank - b.rank); });
      function info(idx) {
        var pos = 0, k;
        for (k = 0; k < list.length; k++) if (list[k].i === idx) pos = k + 1;
        var pts = list[pos - 1].points;
        var tie = list.some(function (o) { return o.i !== idx && o.points === pts; });
        return { pts: pts, rank: pos, tie: tie };
      }
      return { home: info(hi), away: info(ai) };
    }
    var cur = { home: { pts: rows[hi].points || 0, rank: rows[hi].rank || hi + 1 }, away: { pts: rows[ai].points || 0, rank: rows[ai].rank || ai + 1 } };
    var cases = [
      [t('ctx.homeWin', { team: hn }), place(3, 0)],
      [t('ctx.draw'), place(1, 1)],
      [t('ctx.awayWin', { team: an }), place(0, 3)]
    ];
    function cell(x, now) {
      var delta = now.rank - x.rank;
      var arrow = delta > 0 ? ' ▲' + delta : (delta < 0 ? ' ▼' + (-delta) : ' =');
      return x.pts + ' ' + t('ctx.pts') + ' · ' + t('ctx.rank', { n: (x.tie ? '~' : '') + x.rank }) + arrow;
    }
    var tb = el('table', { class: 'mc ctx-scen' }, [
      el('tr', {}, [
        el('th', { text: t('ctx.result') }),
        el('th', { text: hn + ' (' + cur.home.pts + ' ' + t('ctx.pts') + ' · ' + t('ctx.rank', { n: cur.home.rank }) + ')' }),
        el('th', { text: an + ' (' + cur.away.pts + ' ' + t('ctx.pts') + ' · ' + t('ctx.rank', { n: cur.away.rank }) + ')' })
      ])
    ]);
    cases.forEach(function (c) {
      tb.appendChild(el('tr', {}, [el('td', { text: c[0] }), el('td', { text: cell(c[1].home, cur.home) }), el('td', { text: cell(c[1].away, cur.away) })]));
    });
    return el('div', {}, [
      el('h4', { text: t('ctx.scenarios') }),
      el('div', { class: 'standings-wrap' }, [tb]),
      el('p', { class: 'ctx-note', text: t('ctx.tieNote') })
    ]);
  }

  function topStat(squad, key, n) {
    return squad.filter(function (p) { return p.stats && p.stats[key] > 0 && p.stats.apps > 0; })
      .sort(function (a, b) { return b.stats[key] - a.stats[key]; }).slice(0, n)
      .map(function (p) { return p.name + ' ' + p.stats[key]; }).join(', ');
  }

  function teamContext(d, tm, side) {
    var wrap = el('div', { class: 'ctx-team' });
    var matchDay = dayNum(d.kickoff);
    var form = tm.form || {};

    // rest and congestion
    if (matchDay != null) {
      var past = (form.recent || []).filter(function (r) { var n = dayNum(r.date); return n != null && n < matchDay; })
        .sort(function (a, b) { return dayNum(b.date) - dayNum(a.date); });
      if (past.length) {
        var gap = matchDay - dayNum(past[0].date);
        wrap.appendChild(ctxLine(t('ctx.rest'), t('ctx.restDays', { n: gap, comp: has(past[0].comp) ? past[0].comp : '—', date: ddmmyyyy(past[0].date) }) +
          ' · ' + t('ctx.last14', { n: past.filter(function (r) { return matchDay - dayNum(r.date) <= 14; }).length })));
      }
      var nxt = (form.next || []).filter(function (r) { var n = dayNum(r.date); return n != null && n > matchDay; })
        .sort(function (a, b) { return dayNum(a.date) - dayNum(b.date); })[0];
      if (nxt) {
        wrap.appendChild(ctxLine('', t('ctx.next', { comp: has(nxt.comp) ? nxt.comp : '—', opp: nxt.opp || '—',
          ha: nxt.homeAway === 'H' ? t('common.home') : (nxt.homeAway === 'A' ? t('common.away') : '—'), date: ddmmyyyy(nxt.date) })));
      }
    }

    // points gaps
    var rows = (d.standings && d.standings.rows) || [];
    var si = standingsIndex(d, tm);
    if (si >= 0) {
      var me = rows[si], byRank = rows.slice().sort(function (a, b) { return (a.rank || 0) - (b.rank || 0); });
      var gaps = [];
      if (byRank[0] && byRank[0] !== me) gaps.push(t('ctx.gapLeader', { n: byRank[0].points - me.points }));
      else if (byRank[0] === me) gaps.push(t('ctx.isLeader'));
      var above = rows.filter(function (r) { return r.rank === me.rank - 1; })[0];
      var below = rows.filter(function (r) { return r.rank === me.rank + 1; })[0];
      if (above && above !== byRank[0]) gaps.push(above.points === me.points ? t('ctx.gapLevel', { rank: above.rank, team: above.team }) : t('ctx.gapAbove', { n: above.points - me.points, rank: above.rank, team: above.team }));
      if (below) gaps.push(below.points === me.points ? t('ctx.gapLevel', { rank: below.rank, team: below.team }) : t('ctx.gapBelow', { n: me.points - below.points, rank: below.rank, team: below.team }));
      if (gaps.length) wrap.appendChild(ctxLine('', gaps.join(' · ')));
    }

    // XI comparison
    var squad = tm.squad || [];
    var xi = baseXI(d, side).map(function (slot) {
      for (var i = 0; i < squad.length; i++) if (slot.apiId != null && squad[i].apiId === slot.apiId) return squad[i];
      return null;
    }).filter(Boolean);
    if (xi.length >= 8) {
      var ages = xi.filter(function (p) { return has(p.age); });
      var hts = xi.filter(function (p) { return has(p.height); });
      var nats = {};
      xi.forEach(function (p) { if (has(natOf(p))) nats[natOf(p)] = 1; });
      var bits = [];
      if (ages.length) bits.push(t('ctx.avgAge') + ' ' + (ages.reduce(function (s, p) { return s + p.age; }, 0) / ages.length).toFixed(1));
      if (hts.length) bits.push(t('ctx.avgHeight') + ' ' + Math.round(hts.reduce(function (s, p) { return s + p.height; }, 0) / hts.length) + ' cm');
      if (Object.keys(nats).length) bits.push(t('ctx.nations') + ' ' + Object.keys(nats).length);
      wrap.appendChild(ctxLine(t('ctx.xi'), bits.join(' · ')));
      if (ages.length > 1) {
        var sorted = ages.slice().sort(function (a, b) { return a.age - b.age; });
        wrap.appendChild(ctxLine('', t('ctx.youngest') + ': ' + sorted[0].name + ' (' + sorted[0].age + ') · ' + t('ctx.oldest') + ': ' + sorted[sorted.length - 1].name + ' (' + sorted[sorted.length - 1].age + ')'));
      }
    }

    // who stands out in the squad stats
    var lead = [
      ['ctx.fouls', topStat(squad, 'foulsCommitted', 3)],
      ['ctx.fouled', topStat(squad, 'foulsDrawn', 3)],
      ['ctx.shotsOn', topStat(squad, 'shotsOn', 3)],
      ['ctx.keyPasses', topStat(squad, 'passesKey', 3)],
      ['ctx.cards', topStat(squad, 'yellow', 3)]
    ];
    var pens = squad.filter(function (p) { return p.stats && ((p.stats.penaltyScored || 0) + (p.stats.penaltyMissed || 0)) > 0; })
      .sort(function (a, b) { return ((b.stats.penaltyScored || 0) + (b.stats.penaltyMissed || 0)) - ((a.stats.penaltyScored || 0) + (a.stats.penaltyMissed || 0)); })
      .map(function (p) { var sc = p.stats.penaltyScored || 0; return p.name + ' (' + sc + '/' + (sc + (p.stats.penaltyMissed || 0)) + ')'; }).join(', ');
    lead.push(['ctx.pens', pens]);
    var any = lead.filter(function (l) { return l[1]; });
    if (any.length) {
      wrap.appendChild(el('h4', { class: 'stat-h', text: t('ctx.leaders') }));
      any.forEach(function (l) { wrap.appendChild(ctxLine(t(l[0]), l[1])); });
    }
    return wrap;
  }

  function contextPanelBody(d) {
    var scen = scenarioTable(d);
    var body = el('div', {});
    if (scen) body.appendChild(scen);
    body.appendChild(twoCol(d, function (tm, side) { return teamContext(d, tm, side); }));
    return body;
  }

  function injuryLabel(type) {
    var s = String(type || '').toLowerCase();
    var map = [['acl', 'injury.acl'], ['cruciate', 'injury.acl'], ['broken', 'injury.fracture'], ['fracture', 'injury.fracture'],
      ['hamstring', 'injury.hamstring'], ['knee', 'injury.knee'], ['ankle', 'injury.ankle'], ['calf', 'injury.calf'],
      ['thigh', 'injury.thigh'], ['groin', 'injury.groin'], ['abdominal', 'injury.abdominal'], ['muscle', 'injury.muscle'], ['back', 'injury.back'],
      ['shoulder', 'injury.shoulder'], ['foot', 'injury.foot'], ['illness', 'injury.illness'], ['virus', 'injury.illness'], ['covid', 'injury.illness'],
      ['surgery', 'injury.surgery'], ['ligament', 'injury.ligament'], ['concussion', 'injury.concussion'], ['fatigue', 'injury.fatigue'],
      ['knock', 'injury.knock'], ['strain', 'injury.strain'], ['sprain', 'injury.strain']];
    if (s === 'injury') return t('injury.generic');
    for (var i = 0; i < map.length; i++) if (s.indexOf(map[i][0]) >= 0) return t(map[i][1]);
    return type;
  }
  function injuryLine(x) {
    var out = injuryLabel(x.type);
    if (x.start) {
      out += ' · ' + ddmmyyyy(x.start);
      if (x.end) {
        var days = Math.round(dayNum(x.end) - dayNum(x.start));
        out += ' → ' + ddmmyyyy(x.end) + (isFinite(days) && days >= 0 ? ' (' + t('player.injuryDays', { n: days }) + ')' : '');
      } else {
        out += ' → ' + t('player.injuryOpen');
      }
    }
    return out;
  }

// Season-by-season record from docs/data/seasons/<apiId>.json (scripts/import-player-seasons.mjs, API-Football):
  // one row per club and competition, newest season first, with a total row. Loaded when the Career tab is
  // opened. Players the import has not reached yet simply get a one-line note.
  var _seasonsCache = {};
  function seasonTable(p) {
    var holder = el('div', { class: 'season-table' });
    function draw(j) {
      holder.innerHTML = '';
      var years = Object.keys((j && j.seasons) || {}).filter(function (y) { return j.seasons[y] && j.seasons[y].length; }).sort().reverse();
      if (!years.length) { holder.appendChild(el('p', { class: 'season-note', text: t('seasons.none') })); return; }
      var cols = [t('seasons.season'), t('seasons.team'), t('seasons.comp'), t('th.apps'), t('seasons.starts'), t('th.min'), t('th.goals'), t('th.assists'), '🟨', '🟥', t('th.rating')];
      var tb = el('table', { class: 'mc playerstats seasons' }, [el('tr', {}, cols.map(function (h) { return el('th', { text: h }); }))]);
      var tot = { apps: 0, lineups: 0, minutes: 0, goals: 0, assists: 0, yellow: 0, red: 0 };
      var cell = function (v) { return el('td', { text: has(v) ? v : '' }); };
      // The source sometimes carries identical numbers (same club, apps, minutes, goals, cards, rating) under
      // two competitions or two seasons -- seen: a league row repeated as the cup. Such rows are marked and
      // only one copy goes into the total; none is hidden, since there is no telling which one is the real one.
      var sigOf = function (r) { return Number(r.minutes) > 0 ? [r.teamId, r.apps, r.lineups, r.minutes, r.goals, r.assists, r.yellow, r.red, r.rating].join('|') : null; };
      var count = {};
      years.forEach(function (y) { j.seasons[y].forEach(function (r) { var g = sigOf(r); if (g) count[g] = (count[g] || 0) + 1; }); });
      var counted = {}, dupes = 0;
      years.forEach(function (y) {
        var rows = j.seasons[y];
        rows.forEach(function (r, i) {
          var g = sigOf(r), repeated = !!(g && count[g] > 1);
          if (repeated) dupes++;
          if (!(repeated && counted[g])) {
            ['apps', 'lineups', 'minutes', 'goals', 'assists', 'yellow', 'red'].forEach(function (k) { tot[k] += Number(r[k]) || 0; });
          }
          if (g) counted[g] = true;
          tb.appendChild(el('tr', {}, [
            el('td', { text: i === 0 ? y : '' }),
            el('td', { class: 'pst-name', text: r.team || '' }),
            el('td', { class: 'pst-name', text: (r.league || '') + (repeated ? ' ⚠' : ''), title: repeated ? t('seasons.dupes', { n: 1 }) : null }),
            cell(r.apps), cell(r.lineups), cell(r.minutes), cell(r.goals), cell(r.assists), cell(r.yellow), cell(r.red), cell(r.rating)
          ]));
        });
      });
      void 0;
      tb.appendChild(el('tr', { class: 'season-total' }, [
        el('td', { text: t('seasons.total') }), el('td', { text: '' }), el('td', { text: '' }),
        cell(tot.apps), cell(tot.lineups), cell(tot.minutes), cell(tot.goals), cell(tot.assists), cell(tot.yellow), cell(tot.red), el('td', { text: '' })
      ]));
      holder.appendChild(el('div', { class: 'standings-wrap' }, [tb]));
      var when = j.updatedAt ? String(j.updatedAt).slice(0, 10) : null;
      holder.appendChild(el('p', { class: 'season-note', text: t('seasons.note') + (when ? ' ' + t('seasons.imported', { date: when }) : '') + (j.complete === false ? ' ' + t('seasons.partial') : '') + (dupes ? ' ' + t('seasons.dupes', { n: dupes }) : '') }));
    }
    var hit = _seasonsCache[p.apiId];
    if (hit !== undefined) { draw(hit); return holder; }
    holder.appendChild(el('p', { class: 'season-note', text: t('seasons.loading') }));
    fetch('data/seasons/' + encodeURIComponent(p.apiId) + '.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (j) { _seasonsCache[p.apiId] = j; draw(j); });
    return holder;
  }

  function panels(d) {
    var defs = [];
    function add(key, node) { if (node) defs.push({ key: key, node: node }); }

    add('live', livePanel(d));
    add('scorers', scorersPanel(d));
    add('talk', panel(t('panel.talk'), talkPanelBody(), { lead: true, open: true }));

    if (d.storyOfTheMatch && d.storyOfTheMatch.length) {
      add('story', panel(t('panel.story'), ul(d.storyOfTheMatch, { talk: true }), { lead: true, open: true }));
    }

    add('streaks', streaksPanel(d));

    // API-Football's own algorithmic model (predictions?fixture=) — computed
    // percentages from the provider, not written by a language model.
    if (d.predictions) {
      var pr = d.predictions;
      var pbody = el('div', { class: 'prediction' });
      if (pr.percent && (pr.percent.home != null || pr.percent.draw != null || pr.percent.away != null)) {
        var segs = [
          { v: pr.percent.home, cls: 'ph', label: d.teams.home.shortName || d.teams.home.name },
          { v: pr.percent.draw, cls: 'pd', label: t('panel.draw') },
          { v: pr.percent.away, cls: 'pa', label: d.teams.away.shortName || d.teams.away.name }
        ].filter(function (s) { return s.v != null; });
        var bar = el('div', { class: 'prediction-bar' });
        segs.forEach(function (s) {
          bar.appendChild(el('div', { class: 'prediction-seg ' + s.cls, style: 'flex:' + s.v, title: s.label + ': ' + s.v + '%' }));
        });
        pbody.appendChild(bar);
        pbody.appendChild(el('div', { class: 'prediction-legend' }, segs.map(function (s) {
          return el('span', { class: 'pl-dot ' + s.cls, text: s.label + ' ' + s.v + '%' });
        })));
      }
      if (has(pr.advice)) pbody.appendChild(el('p', { class: 'prediction-advice', text: pr.advice }));
      if (pr.comparison) {
        var cmpRows = [
          ['form', t('panel.cmpForm')], ['attack', t('panel.cmpAttack')], ['defense', t('panel.cmpDefense')],
          ['poisson', t('panel.cmpPoisson')], ['h2h', t('panel.cmpH2h')], ['goals', t('panel.cmpGoals')]
        ];
        var cmp = el('table', { class: 'mc prediction-cmp' });
        cmpRows.forEach(function (r) {
          var v = pr.comparison[r[0]];
          if (!v || (v.home == null && v.away == null)) return;
          cmp.appendChild(el('tr', {}, [
            el('td', { text: v.home != null ? v.home + '%' : '—' }),
            el('th', { text: r[1] }),
            el('td', { text: v.away != null ? v.away + '%' : '—' })
          ]));
        });
        if (cmp.childNodes.length) pbody.appendChild(cmp);
      }
      if (pbody.childNodes.length) add('predictions', panel(t('panel.predictions'), pbody, { open: true }));
    }

    if (d.commentatorResearch && d.commentatorResearch.length) {
      var researchBody = el('div', { class: 'research-cards' });
      d.commentatorResearch.forEach(function (card) {
        researchBody.appendChild(el('div', { class: 'research-card' }, [
          el('h4', { text: card.topic }),
          el('p', { text: card.fact }),
          card.source ? el('a', { href: card.source, target: '_blank', rel: 'noopener noreferrer', text: t('common.source') }) : null
        ]));
      });
      add('research', panel(t('panel.research'), researchBody, { open: true }));
    }

    // Evergreen club stories (docs/data/clubs/<teamId>.json, researched once per club)
    if (['home', 'away'].some(function (sd) { return (d.teams[sd].clubFacts || []).length; })) {
      add('clubFacts', panel(t('panel.clubFacts'), twoCol(d, function (tm) { return ul(tm.clubFacts || [], { talk: true }); }), { open: true }));
    }

    // H2H
    if (d.h2h && ((d.h2h.recent && d.h2h.recent.length) || has(d.h2h.summary))) {
      var h = el('div');
      if (d.h2h.recent && d.h2h.recent.length) {
        var tb = el('table', { class: 'mc' }, [
          el('tr', {}, [el('th', { text: t('panel.h2hDate') }), el('th', { text: t('panel.h2hComp') }), el('th', { text: t('panel.h2hScore') })])
        ]);
        d.h2h.recent.forEach(function (r) {
          var hasDetails = (r.formation && (r.formation.home || r.formation.away)) || (r.lineups && (r.lineups.home || r.lineups.away)) ||
            (r.events && r.events.length) || has(r.referee);
          var names = /^(.*) \d+-\d+ (.*)$/.exec(r.score || '');
          tb.appendChild(el('tr', hasDetails ? {
            class: 'clickable', title: t('panel.h2hDetailsHint'),
            onclick: function () {
              openMatchHistory(r.score, [r.date, has(r.comp) ? r.comp : null].filter(has).join(' · '), r.referee,
                { key: 'home', label: names ? names[1] : t('panel.h2hScore'), formation: r.formation && r.formation.home, lineup: r.lineups && r.lineups.home },
                { key: 'away', label: names ? names[2] : '', formation: r.formation && r.formation.away, lineup: r.lineups && r.lineups.away },
                r.events);
            }
          } : {}, [el('td', { text: r.date }), el('td', { text: has(r.comp) ? r.comp : '—' }), el('td', { text: r.score })]));
        });
        h.appendChild(tb);
      }
      if (has(d.h2h.summary)) h.appendChild(el('p', { text: d.h2h.summary }));
      add('h2h', panel(t('panel.h2h'), h, { open: true }));
    }

    // Form (two-col) — OneFootball-style: W/D/L badges, a standings row, a
    // form guide (last matches with scores), plus PPG / home-away split.
    if (d.teams.home.form || d.teams.away.form) {
      add('form', panel(t('panel.form'), twoCol(d, function (tm, fside) {
        var wrap = el('div');
        var f = tm.form || {};
        var badges = (f.last5 && f.last5.length) ? f.last5
          : (f.recent || []).slice(0, 5).map(function (r) { return r.result; }).filter(has);
        if (badges.length) {
          var b = el('div', { class: 'form-badges' });
          badges.forEach(function (r) { b.appendChild(el('span', { class: 'fb-' + r, text: r })); });
          wrap.appendChild(b);
        }
        var tbl = f.table || {};
        if (has(f.position) || has(tbl.points)) {
          var bits = [];
          if (has(f.position)) bits.push(t('panel.formRank', { n: f.position }));
          if (has(tbl.played)) bits.push(tbl.played + t('panel.formPlayedSuffix'));
          if (has(tbl.win)) bits.push(tbl.win + '-' + (tbl.draw || 0) + '-' + (tbl.loss || 0));
          if (has(tbl.gf)) bits.push(tbl.gf + '-' + tbl.ga);
          if (has(tbl.points)) bits.push(tbl.points + 'p');
          wrap.appendChild(el('div', { class: 'form-table', text: bits.join('  ·  ') }));
        }
        if (f.recent && f.recent.length) {
          var list = el('ul', { class: 'form-guide' });
          f.recent.forEach(function (r) {
            var hasDetails = (r.formation && (r.formation.us || r.formation.opp)) || (r.lineups && (r.lineups.us || r.lineups.opp)) ||
              (r.events && r.events.length) || has(r.referee);
            var hv = highlightFor(fside, r);
            list.appendChild(el('li', hasDetails ? {
              class: 'clickable' + (hv ? ' has-vid' : ''), title: t('panel.h2hDetailsHint'),
              onclick: function () {
                openMatchHistory(tm.name + '  ' + r.score + '  ' + (has(r.opp) ? r.opp : ''),
                  [fgDate(r.date), fgComp(r.comp)].filter(has).join(' · '), r.referee,
                  { key: 'us', label: tm.name, formation: r.formation && r.formation.us, lineup: r.lineups && r.lineups.us },
                  { key: 'opp', label: has(r.opp) ? r.opp : '', formation: r.formation && r.formation.opp, lineup: r.lineups && r.lineups.opp },
                  r.events);
              }
            } : (hv ? { class: 'has-vid' } : {}), [
              el('span', { class: 'fg-res fb-' + (r.result || 'D'), text: r.result || '–' }),
              el('span', { class: 'fg-score', text: has(r.score) ? r.score : '' }),
              el('span', { class: 'fg-opp', text: (r.homeAway === 'A' ? 'la ' : r.homeAway === 'H' ? 'cu ' : '') + (has(r.opp) ? r.opp : '') }),
              el('span', { class: 'fg-meta', text: [fgDate(r.date), fgComp(r.comp)].filter(has).join(' · ') }),
              hv ? highlightButton(tm, r, hv) : null
            ]));
          });
          wrap.appendChild(list);
        }
        if (has(f.ppg)) wrap.appendChild(el('div', { text: t('panel.formPpg', { ppg: f.ppg }) }));
        if (has(f.homeAway)) wrap.appendChild(el('div', { class: 'form-note', text: f.homeAway }));
        if (has(f.note)) wrap.appendChild(el('div', { class: 'form-note', text: f.note }));
        if (f.next && f.next.length) {
          wrap.appendChild(el('div', { class: 'form-next-h', text: t('panel.formNext') }));
          var nx = el('ul', { class: 'form-guide next' });
          f.next.forEach(function (r) {
            nx.appendChild(el('li', {}, [
              el('span', { class: 'fg-res fb-N', text: '·' }),
              el('span', { class: 'fg-opp', text: (r.homeAway === 'A' ? 'la ' : r.homeAway === 'H' ? 'cu ' : '') + (has(r.opp) ? r.opp : '?') }),
              el('span', { class: 'fg-meta', text: [fgDate(r.date), fgComp(r.comp)].filter(has).join(' · ') })
            ]));
          });
          wrap.appendChild(nx);
        }
        if (!wrap.childNodes.length) wrap.appendChild(el('div', { text: t('common.na') }));
        return wrap;
      })));
    }

    // Advanced statistics — everything from API-Football's teams/statistics
    // that the FORM panel above doesn't already surface (home/away splits,
    // biggest win/loss, penalties, goal/card-by-interval), plus a full
    // per-player stat table (shots, passes, tackles, duels, dribbles,
    // fouls) for every squad member who has actually recorded minutes.
    (function () {
      function fmtHA(total, home, away) {
        if (!has(total) && !has(home) && !has(away)) return null;
        var base = has(total) ? String(total) : '';
        var ha = [];
        if (has(home)) ha.push(t('common.home') + ' ' + home);
        if (has(away)) ha.push(t('common.away') + ' ' + away);
        if (ha.length) base += (base ? '  ' : '') + '(' + ha.join(' · ') + ')';
        return base || null;
      }
      function intervalLine(obj) {
        if (!obj) return null;
        var parts = Object.keys(obj).filter(function (k) { return obj[k] != null; }).map(function (k) { return k + ': ' + obj[k]; });
        return parts.length ? parts.join(' · ') : null;
      }
      var anyTeamStats = ['home', 'away'].some(function (s) { return d.teams[s].form && d.teams[s].form.stats; });
      var anyPlayerStats = ['home', 'away'].some(function (s) {
        return (d.teams[s].squad || []).some(function (p) { return p.stats && (p.stats.apps || p.stats.minutes); });
      });
      if (!anyTeamStats && !anyPlayerStats) return;

      var wrap = el('div');
      if (anyTeamStats) {
        wrap.appendChild(twoCol(d, function (tm) {
          var box = el('div');
          var s = (tm.form && tm.form.stats) || null;
          if (!s) { box.appendChild(el('div', { text: t('common.na') })); return box; }
          function row(label, value) {
            if (!has(value)) return;
            box.appendChild(el('div', { class: 'stat-row' }, [el('span', { class: 'stat-label', text: label }), el('span', { class: 'stat-value', text: value })]));
          }
          row(t('stats.goalsFor'), fmtHA(s.goalsForAvg, s.goalsForAvgHome, s.goalsForAvgAway));
          row(t('stats.goalsAgainst'), fmtHA(s.goalsAgainstAvg, s.goalsAgainstAvgHome, s.goalsAgainstAvgAway));
          row(t('stats.cleanSheets'), fmtHA(s.cleanSheets, s.cleanSheetsHome, s.cleanSheetsAway));
          row(t('stats.failedToScore'), fmtHA(s.failedToScore, s.failedToScoreHome, s.failedToScoreAway));
          row(t('stats.penaltyScored'), has(s.penaltyScored) ? s.penaltyScored + (has(s.penaltyScoredPct) ? ' (' + s.penaltyScoredPct + '%)' : '') : null);
          row(t('stats.penaltyMissed'), has(s.penaltyMissed) ? s.penaltyMissed + (has(s.penaltyMissedPct) ? ' (' + s.penaltyMissedPct + '%)' : '') : null);
          row(t('stats.biggestWin'), [has(s.biggestWinHome) && (t('common.home') + ' ' + s.biggestWinHome), has(s.biggestWinAway) && (t('common.away') + ' ' + s.biggestWinAway)].filter(Boolean).join('  ·  ') || null);
          row(t('stats.biggestLoss'), [has(s.biggestLossHome) && (t('common.home') + ' ' + s.biggestLossHome), has(s.biggestLossAway) && (t('common.away') + ' ' + s.biggestLossAway)].filter(Boolean).join('  ·  ') || null);
          var rec = [];
          if (has(s.winsHome) || has(s.drawsHome) || has(s.losesHome)) rec.push(t('common.home') + ' ' + (s.winsHome || 0) + '-' + (s.drawsHome || 0) + '-' + (s.losesHome || 0));
          if (has(s.winsAway) || has(s.drawsAway) || has(s.losesAway)) rec.push(t('common.away') + ' ' + (s.winsAway || 0) + '-' + (s.drawsAway || 0) + '-' + (s.losesAway || 0));
          row(t('stats.record'), rec.join('  ·  ') || null);
          if (s.biggestStreak) {
            var st = s.biggestStreak;
            row(t('stats.longestStreak'), [has(st.wins) && ('W:' + st.wins), has(st.draws) && ('D:' + st.draws), has(st.loses) && ('L:' + st.loses)].filter(Boolean).join('  ') || null);
          }
          if (s.formations && s.formations.length) {
            row(t('stats.formationsUsed'), s.formations.map(function (f) { return f.formation + (has(f.played) ? ' (' + f.played + ')' : ''); }).join('  ·  '));
          }
          var gfi = intervalLine(s.goalsForByInterval), gai = intervalLine(s.goalsAgainstByInterval);
          if (gfi || gai) {
            box.appendChild(el('div', { class: 'stat-label', text: t('stats.goalsByInterval') }));
            if (gfi) box.appendChild(el('div', { class: 'stat-sub', text: '↑ ' + gfi }));
            if (gai) box.appendChild(el('div', { class: 'stat-sub', text: '↓ ' + gai }));
          }
          var cyi = intervalLine(s.cardsYellowByInterval), cri = intervalLine(s.cardsRedByInterval);
          if (cyi || cri) {
            box.appendChild(el('div', { class: 'stat-label', text: t('stats.cardsByInterval') }));
            if (cyi) box.appendChild(el('div', { class: 'stat-sub', text: '🟨 ' + cyi }));
            if (cri) box.appendChild(el('div', { class: 'stat-sub', text: '🟥 ' + cri }));
          }
          if (!box.childNodes.length) box.appendChild(el('div', { text: t('common.na') }));
          return box;
        }));
      }
      if (anyPlayerStats) {
        ['home', 'away'].forEach(function (side) {
          var tm = d.teams[side];
          var rows = (tm.squad || [])
            .filter(function (p) { return p.stats && (p.stats.apps || p.stats.minutes); })
            .sort(function (a, b) { return ((b.stats && b.stats.minutes) || 0) - ((a.stats && a.stats.minutes) || 0); });
          if (!rows.length) return;
          wrap.appendChild(el('h4', { text: (tm.shortName || tm.name) + ' — ' + t('stats.playerTable') }));
          // Each column: header, sort key (null = empty) and the cell text. Click a header to sort by it
          // (numbers: biggest first, again = smallest first; name: A-Z, again = Z-A). The choice survives
          // re-renders (psSort) so a note or a toggle elsewhere does not reset the table.
          var num = function (v) { return has(v) ? Number(v) : null; };
          var ratio = function (a, b) { return has(b) ? (has(a) ? a + '/' : '') + b : ''; };
          var cols = [
            { h: '', name: true, key: function (s, p) { return p.name || ''; }, txt: function (s, p) { return p.name; } },
            { h: t('th.apps'), key: function (s) { return num(s.apps); }, txt: function (s) { return has(s.apps) ? s.apps : ''; } },
            { h: t('th.min'), key: function (s) { return num(s.minutes); }, txt: function (s) { return has(s.minutes) ? s.minutes : ''; } },
            { h: t('th.goals'), key: function (s) { return num(s.goals); }, txt: function (s) { return has(s.goals) ? s.goals : ''; } },
            { h: t('th.assists'), key: function (s) { return num(s.assists); }, txt: function (s) { return has(s.assists) ? s.assists : ''; } },
            { h: t('th.rating'), key: function (s) { return num(s.rating); }, txt: function (s) { return has(s.rating) ? s.rating : ''; } },
            { h: t('th.shots'), key: function (s) { return num(s.shotsTotal); }, txt: function (s) { return ratio(s.shotsOn, s.shotsTotal); } },
            { h: t('th.keyPasses'), key: function (s) { return num(s.passesKey); }, txt: function (s) { return has(s.passesKey) ? s.passesKey : ''; } },
            { h: t('th.tackles'), key: function (s) { return num(s.tacklesTotal); }, txt: function (s) { return has(s.tacklesTotal) ? s.tacklesTotal : ''; } },
            { h: t('th.duelsWon'), key: function (s) { return num(s.duelsWon); }, txt: function (s) { return ratio(s.duelsWon, s.duelsTotal); } },
            { h: t('th.dribbles'), key: function (s) { return num(s.dribblesSuccess); }, txt: function (s) { return ratio(s.dribblesSuccess, s.dribblesAttempts); } },
            { h: t('th.fouls'), key: function (s) { return num(s.foulsCommitted); }, txt: function (s) { return has(s.foulsCommitted) ? s.foulsCommitted : ''; } },
            { h: t('th.cards'), key: function (s) { return (has(s.yellow) || has(s.red)) ? (Number(s.red) || 0) * 100 + (Number(s.yellow) || 0) : null; },
              txt: function (s) { return [has(s.yellow) && ('🟨' + s.yellow), has(s.red) && ('🟥' + s.red)].filter(Boolean).join(' '); } }
          ];
          var tbWrap = el('div', { class: 'standings-wrap' });
          var drawTable = function () {
            var st = psSort[side] || { col: 2, dir: -1 };   // default: minutes played, most first
            var c = cols[st.col];
            var sorted = rows.slice().sort(function (a, b) {
              var ka = c.key(a.stats || {}, a), kb = c.key(b.stats || {}, b);
              if (ka == null && kb == null) kb = ka = 0;
              else if (ka == null) return 1;           // empty values always go last, whichever the direction
              else if (kb == null) return -1;
              var r = c.name ? String(ka).localeCompare(String(kb), undefined, { sensitivity: 'base' }) : ka - kb;
              if (r) return r * st.dir;
              return ((b.stats && b.stats.minutes) || 0) - ((a.stats && a.stats.minutes) || 0);
            });
            var head = el('tr', {}, cols.map(function (cc, i) {
              var on = i === st.col;
              return el('th', {
                class: 'pst-sort' + (on ? ' on' : ''), title: t('stats.sortBy'),
                'aria-sort': on ? (st.dir > 0 ? 'ascending' : 'descending') : 'none',
                text: (cc.h || t('stats.player')) + (on ? (st.dir > 0 ? ' ▲' : ' ▼') : ''),
                onclick: function () {
                  psSort[side] = { col: i, dir: on ? -st.dir : (cc.name ? 1 : -1) };
                  drawTable();
                }
              });
            }));
            var tb = el('table', { class: 'mc playerstats' }, [head]);
            sorted.forEach(function (p) {
              var s = p.stats || {};
              tb.appendChild(el('tr', {}, cols.map(function (cc, i) {
                return el('td', i === 0 ? { class: 'pst-name', text: p.name } : { text: cc.txt(s, p) });
              })));
            });
            tbWrap.innerHTML = '';
            tbWrap.appendChild(tb);
          };
          drawTable();
          wrap.appendChild(tbWrap);
        });
      }
      add('advancedStats', panel(t('panel.advancedStats'), wrap));
    })();

    // What is at stake / rest / XI comparison / who stands out
    if (d.teams.home.name && d.teams.away.name) add('context', panel(t('panel.context'), contextPanelBody(d), { open: true }));

    // League table
    if (d.standings && d.standings.rows && d.standings.rows.length) {
      add('standings', panel(t('panel.standings') + (has(d.standings.league) ? ' · ' + d.standings.league : ''), standingsTable(d)));
    }

    // Absences + probable XI
    add('absences', panel(t('panel.absences'), twoCol(d, function (tm, side) {
      var wrap = el('div');
      wrap.appendChild(el('h4', { text: t('panel.noAbsences') }));
      if (tm.absences && tm.absences.length) {
        wrap.appendChild(ul(tm.absences.map(function (a) {
          return a.name + ' — ' + a.reason + (has(a.detail) ? ' (' + a.detail + ')' : '');
        })));
      } else { wrap.appendChild(el('div', { text: t('panel.noneReported') })); }
      // Computed by scripts/lib/watch.mjs: players one yellow from a suspension (verified rules only) and the
      // league's yellow-card leaders in this squad.
      if (tm.watch && tm.watch.length) {
        wrap.appendChild(el('h4', { text: t('panel.watch') }));
        wrap.appendChild(ul(tm.watch.map(function (w) {
          if (w.kind === 'suspension') {
            return t('watch.suspension', {
              name: w.name, y: w.yellows, threshold: w.threshold, ban: w.ban,
              by: w.byRound ? ' ' + t('watch.by', { r: w.byRound }) : ''
            });
          }
          return t('watch.cards', { name: w.name, y: w.yellows, apps: has(w.apps) ? w.apps : '?' });
        })));
        wrap.appendChild(el('small', { class: 'watch-note', text: t('watch.note') }));
        if (tm.watch.some(function (w) { return w.rule === 'frf'; })) wrap.appendChild(el('small', { class: 'watch-note', text: t('watch.noteFrf') }));
      }
      wrap.appendChild(el('h4', { text: t('panel.startingXI', { formation: effFormation(d, side) }) + (tm.confirmedXI ? ' · ' + t('pitch.apiConfirmedTag') : '') }));
      wrap.appendChild(ul(baseXI(d, side).map(function (p) {
        return (p.number != null ? p.number + '. ' : '') + p.name + (has(p.pos) ? '  ' + p.pos : '');
      })));
      if (tm.substitutes && tm.substitutes.length) {
        wrap.appendChild(el('h4', { text: t('panel.confirmedSubs') }));
        wrap.appendChild(ul(tm.substitutes.map(function (p) {
          return (p.number != null ? p.number + '. ' : '') + p.name;
        })));
      }
      if (tm.callUps && tm.callUps.length) {
        wrap.appendChild(el('h4', { text: t('panel.callUps') }));
        wrap.appendChild(ul(tm.callUps.map(function (c) {
          return c.name + ' — ' + c.natTeam + (has(c.detail) ? ' (' + c.detail + ')' : '');
        })));
      }
      return wrap;
    }), { open: true }));

    // Mercato
    if (hasMercato(d)) {
      add('mercato', panel(t('panel.mercato'), twoCol(d, function (tm) {
        var wrap = el('div');
        wrap.appendChild(el('h4', { text: t('panel.mercatoIn') }));
        wrap.appendChild(ul((tm.mercatoIn || []).map(function (m) { return m.name + (has(m.from) ? ' ← ' + m.from : '') + (has(m.fee) ? ' (' + m.fee + ')' : ''); })));
        wrap.appendChild(el('h4', { text: t('panel.mercatoOut') }));
        wrap.appendChild(ul((tm.mercatoOut || []).map(function (m) { return m.name + (has(m.to) ? ' → ' + m.to : '') + (has(m.fee) ? ' (' + m.fee + ')' : ''); })));
        return wrap;
      })));
    }

    // Pre-season
    if ((d.teams.home.preseason || []).length || (d.teams.away.preseason || []).length) {
      add('preseason', panel(t('panel.preseason'), twoCol(d, function (tm) {
        return ul((tm.preseason || []).map(function (p) { return (has(p.date) ? p.date + ' · ' : '') + p.opp + ' ' + p.score; }));
      })));
    }

    // News — curated news[] from the editorial pass, plus raw RSS
    // newsCandidates[] (shown as links, flagged as un-triaged). The prefetch
    // keeps refreshing newsCandidates daily in the 3 days before kickoff even
    // after news[] is set, since those headlines are newer than whatever the
    // editorial pass saw when it ran — so both render together when present.
    var anyNews = ['home', 'away'].some(function (s) {
      return (d.teams[s].news || []).length || (d.teams[s].newsCandidates || []).length;
    });
    if (anyNews) {
      add('news', panel(t('panel.news'), twoCol(d, function (tm) {
        var parts = [];
        if ((tm.news || []).length) {
          parts.push(ul(tm.news.map(function (n) { return (has(n.date) ? '[' + n.date + '] ' : '') + n.text; }), { talk: true }));
        }
        var cands = tm.newsCandidates || [];
        if (cands.length) {
          var list = el('ul', { class: 'news-cand' });
          cands.forEach(function (n) {
            list.appendChild(el('li', {}, [
              el('a', { href: n.url || '#', target: '_blank', rel: 'noopener noreferrer', text: n.title }),
              (n.source || n.published)
                ? el('span', { class: 'nc-meta', text: '  ' + [n.published, n.source].filter(Boolean).join(' · ') })
                : null
            ]));
          });
          parts.push(list);
          parts.push(el('p', { class: 'nc-note', text: (tm.news || []).length
            ? t('panel.newsRawEditorial')
            : t('panel.newsRaw') }));
        }
        if (!parts.length) return el('div', { text: t('common.na') });
        var wrap = el('div');
        parts.forEach(function (p) { wrap.appendChild(p); });
        return wrap;
      })));
    }

    // Press conference quotes (deep/premium packs only)
    var anyPressQuotes = ['home', 'away'].some(function (s) { return (d.teams[s].pressQuotes || []).length; });
    if (anyPressQuotes) {
      add('pressQuotes', panel(t('panel.pressQuotes'), twoCol(d, function (tm) {
        var quotes = tm.pressQuotes || [];
        if (!quotes.length) return el('div', { text: t('common.na') });
        var wrap = el('div', { class: 'press-quotes' });
        quotes.forEach(function (q) {
          wrap.appendChild(el('div', { class: 'press-quote' }, [
            el('p', { class: 'pq-text', text: '„' + q.text + '"' }),
            el('div', { class: 'pq-byline', text: [q.speaker, q.role].filter(has).join(', ') + (has(q.date) ? '  ·  ' + q.date : '') })
          ]));
        });
        return wrap;
      })));
    }

    // Venue
    if (d.venue && has(d.venue.name)) {
      var v = el('div', { class: 'kv' });
      v.appendChild(el('span', { html: '<b>' + t('panel.venue') + '</b>' + esc(d.venue.name) }));
      if (has(d.venue.city)) v.appendChild(el('span', { html: '<b>' + t('panel.city') + '</b>' + esc(d.venue.city) }));
      if (has(d.venue.capacity)) v.appendChild(el('span', { html: '<b>' + t('panel.capacity') + '</b>' + esc(d.venue.capacity) }));
      if (d.venue.weather) {
        var w = d.venue.weather;
        var wbits = [];
        if (w.tempC != null) wbits.push(Math.round(w.tempC) + '°C');
        if (has(w.condition)) wbits.push(w.condition);
        if (w.windKph != null) wbits.push(t('panel.windKph', { v: Math.round(w.windKph) }));
        if (w.precipitationMm != null && w.precipitationMm > 0) wbits.push(t('panel.precip', { v: w.precipitationMm }));
        if (wbits.length) v.appendChild(el('span', { html: '<b>' + t('panel.weatherAtKickoff') + '</b>' + esc(wbits.join(', ')) }));
      }
      var vb = el('div', {}, [v]);
      if (has(d.venue.notes)) vb.appendChild(el('p', { text: d.venue.notes }));
      if (has(d.venue.cityInfo)) {
        vb.appendChild(el('h4', { class: 'stat-h', text: t('panel.aboutCity') }));
        vb.appendChild(el('p', { text: d.venue.cityInfo }));
      }
      if (d.venue.stories && d.venue.stories.length) {
        vb.appendChild(el('h4', { class: 'stat-h', text: t('panel.curiosities') }));
        vb.appendChild(ul(d.venue.stories, { talk: true }));
      }
      add('venue', panel(t('panel.venue'), vb));
    }

    // Squads
    ['home', 'away'].forEach(function (side) {
      var tm = d.teams[side];
      var sq = effSquad(d, side);
      if (!sq.length) return;
      var groups = { GK: [], DEF: [], MID: [], ATT: [] };
      sq.forEach(function (p) { (groups[p.role] || groups.MID).push(p); });
      var wrap = el('div');
      ['GK', 'DEF', 'MID', 'ATT'].forEach(function (g) {
        if (!groups[g].length) return;
        wrap.appendChild(el('h4', { text: t('posGroup.' + g) }));
        var list = el('ul');
        groups[g].forEach(function (p) {
          var sl = statLine(p);
          var li = el('li', {}, [
            p.photo ? el('img', { class: 'li-photo', src: p.photo, alt: '' }) : null,
            el('a', { href: '#', onclick: function (e) { e.preventDefault(); openPlayer(d, side, p); },
              text: (p.number != null ? p.number + '. ' : '') + p.name +
                (playerSubLabel(d, p) ? ' ' + playerSubLabel(d, p) : '') +
                (onLoan(p) ? ' · ' + loanShort(p) : '') +
                (sl ? ' · ' + sl : '') +
                (p.status && p.status !== 'available' ? ' · ' + statusLabel(p.status) : '') })
          ]);
          list.appendChild(li);
        });
        wrap.appendChild(list);
      });
      add('squad-' + side, panel(t('panel.squad', { team: tm.name }), wrap));
    });

    // (per-team custom info lives in the pitch-side rail — see teamAside)

    // sources
    if (d.sources && d.sources.length) {
      add('sources', panel(t('panel.sources'), ul(d.sources.map(function (s) {
        return s.name + (has(s.url) ? ' — ' + s.url : '') + (has(s.accessed) ? ' (' + s.accessed + ')' : '');
      }))));
    }

    // match events log (goals & cards added on players) — only when non-empty
    var evLog = collectEvents(d);
    if (evLog.length) {
      var evBody = el('div');
      evLog.forEach(function (row) {
        evBody.appendChild(el('div', { class: 'ev-row' }, [
          el('span', { text: (row.minute != null ? row.minute + "'  " : "—  ") + evMeta(row.type).icon + (row.type === 'owngoal' ? t('panel.ownGoalSuffix') : '') + '  ' + row.playerName + '  (' + row.teamName + ')' }),
          el('button', { text: '✕', title: t('common.delete'), onclick: row.onDel || function () { delEvent(row.side, row.player, row.id); rerenderPanels(d); rerenderPitch(d); } })
        ]));
      });
      add('events', panel(t('panel.matchEvents'), evBody, { open: true }));
    }

    // match-level notes
    add('notes', panel(t('panel.notesMatch'), notesBlock('match', t('export.matchGeneral')), { lead: true, open: true }));

    // apply the user's saved order (unknown keys keep their natural spot at the end)
    var saved = (mine.panelOrder || []).filter(function (k) {
      return defs.some(function (dd) { return dd.key === k; });
    });
    defs.sort(function (a, b) {
      var ia = saved.indexOf(a.key), ib = saved.indexOf(b.key);
      if (ia < 0) ia = 1e6; if (ib < 0) ib = 1e6;
      return ia - ib;
    });
    // the live panel is always first, then today's scorers: while a match is on they are what is read on air
    var onAir = { live: 0, scorers: 1 };
    defs.sort(function (a, b) { return (a.key in onAir ? onAir[a.key] : 2) - (b.key in onAir ? onAir[b.key] : 2); });

    var box = el('div', { class: 'panels' });
    underEl = el('div', { class: 'panels under-pitch' });
    if (mine.booth) {
      // booth mode: only what is read on air stays open
      var keep = { live: 1, scorers: 1, streaks: 1, talk: 1, story: 1, absences: 1, events: 1, notes: 1, context: 1 };
      defs.forEach(function (def) { if (def.node && def.node.tagName === 'DETAILS') def.node.open = !!keep[def.key]; });
    }
    defs.forEach(function (def) {
      def.node.setAttribute('data-panel', def.key);
      makePanelDraggable(def.node, def.key, d, defs);
      addPanelWiden(def.node, def.key, d);
      addPanelSlot(def.node, def.key, d);
      addPanelExtras(def.node, def.key, d);
      (panelSlot(def.key) === 'pitch' ? underEl : box).appendChild(def.node);
    });
    return box;
  }

  // Reusable "add your own lines" box, stored in store.panelExtra[key]. Used both
  // at the bottom of a whole panel (addPanelExtras) and per team column (the
  // "Informații echipă" panel).
  function extrasBox(key, placeholder) {
    var box = el('div', { class: 'panel-extra' });
    function redraw() {
      box.innerHTML = '';
      var list = (store.panelExtra && store.panelExtra[key]) || [];
      list.forEach(function (it) {
        var row = el('div', { class: 'px-row' + talkClass(it.text), 'data-talk': talkKey(it.text) });
        row.appendChild(el('span', { class: 'row-text' }, [talkMark(it.text), document.createTextNode(it.text)]));
        row.appendChild(el('span', { class: 'row-tools' }, rowMoveControls(row, 'x:' + key, it.id, function () { return (store.panelExtra && store.panelExtra[key]) || []; }, function () { save(); redraw(); }).concat([
          el('button', { text: '✕', title: t('common.delete'), onclick: function () {
            if (talkForget(it.text)) saveMine();
            store.panelExtra[key] = (store.panelExtra[key] || []).filter(function (x) { return x.id !== it.id; });
            if (!store.panelExtra[key].length) delete store.panelExtra[key];
            if (store.panelExtra && !Object.keys(store.panelExtra).length) delete store.panelExtra;
            save(); redraw(); talkSync();
          } })
        ])));
        box.appendChild(row);
      });
      var inp = el('input', { class: 'field px-in', placeholder: placeholder || t('extras.placeholder') });
      function add() {
        var v = inp.value.trim();
        if (!v) return;
        store.panelExtra = store.panelExtra || {};
        (store.panelExtra[key] = store.panelExtra[key] || []).push({
          id: Date.now() + '' + Math.random().toString(36).slice(2, 5), text: v, ts: Date.now()
        });
        save();
        redraw();
      }
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') add(); });
      box.appendChild(el('div', { class: 'px-add' }, [inp, el('button', { class: 'pick', text: t('common.add'), onclick: add })]));
    }
    redraw();
    return box;
  }

  // Lets the user append their own lines to any existing panel/category. Stored
  // per panel key in store.panelExtra[key]; rendered at the bottom of the body.
  function addPanelExtras(node, key, d) {
    if (key === 'notes' || key === 'teaminfo') return;   // those have their own inputs
    var body = node.querySelector('.body');
    if (body) body.appendChild(extrasBox(key));
  }

  // Per-panel "widen" toggle: makes the panel span the full width of the grid,
  // so a cramped two-column panel (e.g. Formă) gets room. Persisted per key.
  // A few panels default to wide (their content doesn't fit a single grid
  // column at all -- the advanced-stats player table has 13 columns) unless
  // the user has explicitly toggled them, in which case that choice sticks.
  var DEFAULT_WIDE_PANELS = { advancedStats: true };
  function isPanelWide(key) {
    var pref = mine.panelWide && mine.panelWide[key];
    return pref !== undefined ? !!pref : !!DEFAULT_WIDE_PANELS[key];
  }
  function addPanelWiden(node, key, d) {
    if (node.classList.contains('lead')) return;   // already full-width
    var wide = isPanelWide(key);
    if (wide) node.classList.add('wide');
    var sum = node.querySelector('summary');
    if (!sum) return;
    var btn = el('span', {
      class: 'pwiden', role: 'button', tabindex: '0',
      title: wide ? t('widen.collapse') : t('widen.expand'),
      text: wide ? '⤡' : '⤢'
    });
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      mine.panelWide = mine.panelWide || {};
      mine.panelWide[key] = !isPanelWide(key);
      saveMine();
      rerenderPanels(d);
    });
    var grip = sum.querySelector('.pgrip');
    sum.insertBefore(btn, grip ? grip.nextSibling : sum.firstChild);
  }

  // Which panels sit under the pitch, in the room left between the two side columns. The match story by default.
  var DEFAULT_PITCH_PANELS = { story: true };
  function panelSlot(key) {
    var pref = mine.panelSlot && mine.panelSlot[key];
    return pref || (DEFAULT_PITCH_PANELS[key] ? 'pitch' : 'below');
  }
  function setPanelSlot(key, slot) {
    mine.panelSlot = mine.panelSlot || {};
    mine.panelSlot[key] = slot;
  }
  function addPanelSlot(node, key, d) {
    var sum = node.querySelector('summary');
    if (!sum) return;
    var up = panelSlot(key) === 'pitch';
    var label = up ? t('slot.down') : t('slot.up');
    var btn = el('span', { class: 'pslot', role: 'button', tabindex: '0', title: label, 'aria-label': label, text: up ? '⇩' : '⇧' });
    function move(e) {
      e.preventDefault(); e.stopPropagation();
      setPanelSlot(key, up ? 'below' : 'pitch');
      saveMine();
      rerenderPanels(d);
    }
    btn.addEventListener('click', move);
    btn.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') move(e); });
    var grip = sum.querySelector('.pgrip');
    sum.insertBefore(btn, grip ? grip.nextSibling : sum.firstChild);
  }

  /* ---------- drag panels to reorder ---------- */
  var panelsEl = null, underEl = null;
  var _pdrag = null;
  function rerenderPanels(d) {
    // what the user has opened or closed stays that way: a rebuild can happen on its own (live data arriving)
    var wasOpen = panelState();
    var oldUnder = underEl;
    var next = panels(d);
    restorePanelState([next, underEl], wasOpen);
    if (panelsEl) panelsEl.replaceWith(next);
    if (oldUnder) oldUnder.replaceWith(underEl);
    panelsEl = next;
  }
  function makePanelDraggable(node, key, d, defs) {
    var grip = el('span', { class: 'pgrip', text: '⠿', title: 'Trage pentru a reordona' });
    grip.setAttribute('draggable', 'true');
    grip.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });
    grip.addEventListener('dragstart', function (e) {
      _pdrag = key;
      node.classList.add('pdragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key); } catch (err) {}
    });
    grip.addEventListener('dragend', function () {
      _pdrag = null;
      var pd = document.querySelectorAll('.panel');
      [].forEach.call(pd, function (x) { x.classList.remove('pdragging', 'drop-before', 'drop-after'); });
    });
    node.addEventListener('dragover', function (e) {
      if (_pdrag == null || _pdrag === key) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch (err) {}
      var r = node.getBoundingClientRect();
      var after = e.clientY > r.top + r.height / 2;
      node.classList.toggle('drop-after', after);
      node.classList.toggle('drop-before', !after);
    });
    node.addEventListener('dragleave', function () {
      node.classList.remove('drop-before', 'drop-after');
    });
    node.addEventListener('drop', function (e) {
      if (_pdrag == null || _pdrag === key) return;
      e.preventDefault();
      var r = node.getBoundingClientRect();
      var after = e.clientY > r.top + r.height / 2;
      var order = defs.map(function (x) { return x.key; });
      var src = _pdrag;
      order = order.filter(function (k) { return k !== src; });
      var ti = order.indexOf(key);
      order.splice(after ? ti + 1 : ti, 0, src);
      mine.panelOrder = order;
      setPanelSlot(src, panelSlot(key));   // dropped next to a panel under the pitch, it goes there too
      saveMine();
      rerenderPanels(d);
    });
    var sum = node.querySelector('summary');
    if (sum) sum.insertBefore(grip, sum.firstChild);
  }

  function twoCol(d, fn) {
    return el('div', { class: 'two-col' }, [
      el('div', {}, [el('h4', { text: d.teams.home.name }), fn(d.teams.home, 'home')]),
      el('div', {}, [el('h4', { text: d.teams.away.name }), fn(d.teams.away, 'away')])
    ]);
  }
  function hasMercato(d) {
    return ['home', 'away'].some(function (s) {
      var t = d.teams[s]; return (t.mercatoIn || []).length || (t.mercatoOut || []).length;
    });
  }

  /* ---------- modals ---------- */
  function modal(headNode, tabs) {
    var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    var body = el('div', { class: 'modal-body' });
    var tabBar = el('div', { class: 'modal-tabs' });
    var names = Object.keys(tabs);
    function show(name) {
      body.innerHTML = ''; body.appendChild(tabs[name](close));
      [].forEach.call(tabBar.children, function (b) { b.classList.toggle('active', b.textContent === name); });
    }
    names.forEach(function (name) { tabBar.appendChild(el('button', { text: name, onclick: function () { show(name); } })); });

    var m = el('div', { class: 'modal' }, [headNode(close), tabBar, body]);
    back.appendChild(m);
    document.body.appendChild(back);
    show(names[0]);
  }

  // The official YouTube summary of a form-guide match, if scripts/build-highlights.mjs found one
  // (docs/data/highlights.json, keyed by pack slug, side, match date and score -- this team first).
  function highlightFor(side, r) {
    var rows = hlDoc && hlDoc.bySlug && hlDoc.bySlug[slug] && hlDoc.bySlug[slug][side];
    if (!rows || !r) return null;
    for (var i = 0; i < rows.length; i++) if (rows[i].d === r.date && rows[i].s === r.score) return rows[i];
    return null;
  }

  // toolbar button: the summaries page for this match (only when its form guides have any)
  function summariesBtn() {
    var rows = hlDoc && hlDoc.bySlug && hlDoc.bySlug[slug];
    if (!rows) return null;
    var ids = {};
    (rows.home || []).concat(rows.away || []).forEach(function (e) { ids[e.id] = 1; });
    var n = Object.keys(ids).length;
    if (!n) return null;
    return el('button', {
      text: t('sum.matchButton') + ' (' + n + ')', title: t('sum.title'),
      onclick: function () { window.open('rezumate.html?m=' + encodeURIComponent(slug), '_blank', 'noopener'); }
    });
  }

  // toolbar button: the tactics page (starting XI of the last 3 results, drawn from the API grid). Only when a team has
  // such a result with its grid stored, so it never opens an empty page.
  function tacticsBtn(d) {
    var has = ['home', 'away'].some(function (side) {
      var rows = (d && d.teams && d.teams[side] && d.teams[side].form && d.teams[side].form.recent) || [];
      return rows.some(function (r) { return r && r.lineups && r.lineups.us && r.lineups.us.some(function (x) { return x && x.grid; }); });
    });
    if (!has) return null;
    return el('button', {
      text: t('tac.button'), title: t('tac.buttonTitle'),
      onclick: function () { window.open('tactica.html?m=' + encodeURIComponent(slug), '_blank', 'noopener'); }
    });
  }

  function highlightButton(tm, r, hv) {
    return el('button', {
      class: 'fg-vid', type: 'button', text: '▶', title: t('hl.title'), 'aria-label': t('hl.title'),
      onclick: function (e) { e.stopPropagation(); openHighlight(tm, r, hv); }
    });
  }

  // Player in a modal. Nothing is requested from YouTube until the play button is pressed (no cookies before that);
  // when the owner does not allow embedding, only the link to YouTube is offered.
  function openHighlight(tm, r, hv) {
    var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    var ch = hlDoc && hlDoc.channels && hlDoc.channels[hv.ch];
    var watchUrl = 'https://www.youtube.com/watch?v=' + encodeURIComponent(hv.id);
    var canEmbed = hv.emb !== false;
    var stage = el('div', { class: 'hl-stage' });
    function play() {
      stage.innerHTML = '';
      stage.appendChild(el('iframe', {
        src: 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(hv.id) + '?autoplay=1&rel=0',
        title: t('hl.title'), allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
        allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin'
      }));
    }
    if (canEmbed) {
      stage.appendChild(el('button', { class: 'hl-play', type: 'button', onclick: play }, [
        el('span', { class: 'hl-play-icon', text: '▶' }), el('span', { text: t('hl.play') })
      ]));
    } else {
      stage.appendChild(el('p', { class: 'hl-note', text: t('hl.noEmbed') }));
    }
    var body = el('div', { class: 'modal-body' }, [
      stage,
      el('div', { class: 'hl-foot' }, [
        el('a', { class: 'pick', href: watchUrl, target: '_blank', rel: 'noopener noreferrer', text: t('hl.open') + ' ↗' }),
        ch ? el('span', { class: 'hl-src', text: t('hl.source', { name: ch.name }) }) : null
      ]),
      canEmbed ? el('p', { class: 'hl-note', text: t('hl.consent') }) : null
    ]);
    var m = el('div', { class: 'modal', style: 'max-width:720px' }, [
      el('div', { class: 'modal-head' }, [
        el('div', {}, [
          el('h3', { text: tm.name + '  ' + r.score + '  ' + (has(r.opp) ? r.opp : '') }),
          el('div', { class: 'sub', text: [fgDate(r.date), fgComp(r.comp)].filter(has).join(' · ') })
        ]),
        el('button', { class: 'modal-close', text: '✕', onclick: close })
      ]),
      body
    ]);
    back.appendChild(m);
    document.body.appendChild(back);
  }

  // Details for one past H2H / form-guide fixture: the two starting XIs,
  // the formation each side played, its referee, and its goals/cards/subs.
  // All from API-Football (see scripts/prefetch-preview.mjs's
  // getFixtureDetails and the `formation` / `lineups` / `referee` / `events`
  // fields on h2h.recent[] / teams.<side>.form.recent[] in
  // docs/data/schema.json), filled in once when that fixture first enters
  // either list — older fixtures built before this existed just have none of
  // that, in which case the caller doesn't make the row clickable at all.
  // sideA/sideB: { key, label, formation, lineup }, where `key` matches the
  // `side` tag on each event ('home'/'away' for H2H, 'us'/'opp' for a form
  // guide) and `lineup` is an array of { name, number, pos } (or falsy).
  function openMatchHistory(titleText, metaText, refereeName, sideA, sideB, events) {
    var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    var body = el('div', { class: 'modal-body' });
    if (sideA.formation || sideB.formation) {
      body.appendChild(el('div', { class: 'kv' }, [
        el('span', {}, [el('b', { text: sideA.label + ':' }), document.createTextNode(' ' + (sideA.formation || t('common.na')))]),
        el('span', {}, [el('b', { text: sideB.label + ':' }), document.createTextNode(' ' + (sideB.formation || t('common.na')))])
      ]));
    }
    if (has(refereeName)) {
      body.appendChild(el('div', { class: 'kv' }, [
        el('span', {}, [el('b', { text: t('pitch.referee') + ':' }), document.createTextNode(' ' + refereeName)])
      ]));
    }
    function lineupCol(side) {
      if (!side.lineup || !side.lineup.length) return el('div');
      return el('div', {}, [
        el('h4', { text: side.label }),
        el('ul', {}, side.lineup.map(function (p) {
          return el('li', { text: (p.number != null ? p.number + '. ' : '') + nm(p.name) + (has(p.pos) ? '  ' + p.pos : '') });
        }))
      ]);
    }
    if ((sideA.lineup && sideA.lineup.length) || (sideB.lineup && sideB.lineup.length)) {
      body.appendChild(el('div', { class: 'two-col' }, [lineupCol(sideA), lineupCol(sideB)]));
    }
    var list = el('div', { class: 'ev-list' });
    var sorted = (events || []).slice().sort(function (x, y) {
      return (x.minute == null ? 999 : x.minute) - (y.minute == null ? 999 : y.minute);
    });
    if (!sorted.length) {
      list.appendChild(el('p', { class: 'ev-empty', text: t('events.none') }));
    } else {
      sorted.forEach(function (e) {
        var meta = evMeta(e.type);
        var teamLabel = e.side === sideA.key ? sideA.label : sideB.label;
        var text = e.type === 'sub'
          ? (e.minute != null ? e.minute + "'  " : '') + meta.icon + '  ' + (nm(e.playerOut) || '?') + ' → ' + (nm(e.playerIn) || '?') + '  (' + teamLabel + ')'
          : (e.minute != null ? e.minute + "'  " : '') + meta.icon +
            (e.type === 'owngoal' ? t('panel.ownGoalSuffix') : '') + '  ' + nm(e.player) + '  (' + teamLabel + ')';
        list.appendChild(el('div', { class: 'ev-row' }, [el('span', { text: text })]));
      });
    }
    body.appendChild(list);

    var m = el('div', { class: 'modal', style: 'max-width:560px' }, [
      el('div', { class: 'modal-head' }, [
        el('div', {}, [el('h3', { text: titleText }), el('div', { class: 'sub', text: metaText })]),
        el('button', { class: 'modal-close', text: '✕', onclick: close })
      ]),
      body
    ]);
    back.appendChild(m);
    document.body.appendChild(back);
  }

  function openPlayer(d, side, p) {
    // apiId-first (keyOf()) so two players sharing a shirt number don't end
    // up reading/writing each other's notes.
    var id = 'player:' + side + ':' + keyOf(p);
    modal(function (close) {
      return el('div', { class: 'modal-head' }, [
        avatarEl(p.photo, initials(p.name), side === 'home' ? 'var(--home)' : 'var(--away)'),
        el('div', {}, [
          el('h3', { text: (p.number != null ? '#' + p.number + '  ' : '') + p.name + (isCaptain(side, p) ? '  (C)' : '') }),
          el('div', { class: 'sub', text: [pos(p), has(p.age) ? t('player.ageValue', { n: p.age }) : null, has(p.height) ? t('player.heightValue', { n: p.height }) : null, has(p.weight) ? t('player.weightValue', { n: p.weight }) : null, footLabel(p.foot)].filter(Boolean).join('  ·  ') }),
          el('div', { class: 'sub', text: [natLabel(p), d.teams[side].name].filter(Boolean).join('  ·  ') }),
          onLoan(p) ? el('div', { class: 'sub loan-line', text: loanText(p) }) : null
        ]),
        el('button', { class: 'modal-close', text: '✕', onclick: close })
      ]);
    }, {
      [t('player.tabProfile')]: function () {
        var wrap = el('div');
        var body = el('div');
        // shirt number — editable, for when it's missing or has changed;
        // display name — editable, in case something else is preferred;
        // plus a captain toggle
        var nameIn = el('input', { class: 'field pname-in', type: 'text',
          placeholder: p._name0 !== undefined ? p._name0 : p.name, value: p.name });
        var nameSave = el('button', { class: 'pick pnum-save', text: t('common.save'), onclick: function () {
          setPlayerName(d, side, p, nameIn.value);
        } });
        var nameReset = (p._name0 !== undefined && p._name0 !== p.name)
          ? el('button', { class: 'pick pname-reset', text: '↺', title: t('player.resetResearchedName', { name: p._name0 }),
              onclick: function () { setPlayerName(d, side, p, ''); } })
          : null;
        var numIn = el('input', { class: 'field pnum-in', type: 'number', min: '1', max: '99',
          placeholder: '—', value: p.number != null ? p.number : '' });
        var numSave = el('button', { class: 'pick pnum-save', text: t('common.save'), onclick: function () {
          var v = numIn.value.trim();
          setPlayerNumber(d, side, p, v === '' ? null : parseInt(v, 10));
        } });
        var capOn = isCaptain(side, p);
        var capBtn = el('button', {
          class: 'cap-toggle' + (capOn ? ' on' : ''),
          text: capOn ? t('player.captainOn') : t('player.captainOff'),
          onclick: function () { setCaptain(d, side, p); }
        });
        wrap.appendChild(el('div', { class: 'pcard-edit' }, [
          el('label', { text: t('player.displayName') }),
          el('div', { class: 'pnum-row' }, [nameIn, nameSave, nameReset]),
          el('label', { text: t('player.number') }),
          el('div', { class: 'pnum-row' }, [numIn, numSave]),
          capBtn
        ]));
        wrap.appendChild(body);
        function fill() {
          body.innerHTML = '';
          var kv = el('div', { class: 'kv' });
          if (has(p.pronunciation)) kv.appendChild(el('span', { html: '<b>' + t('player.pronunciation') + '</b>' + esc(p.pronunciation) }));
          if (has(p.natTeam)) kv.appendChild(el('span', { html: '<b>' + t('player.national') + '</b>' + esc(p.natTeam) }));
          if (has(p.nat)) kv.appendChild(el('span', { html: '<b>' + t('player.citizenship') + '</b>' + esc(p.nat) }));
          if (onLoan(p)) kv.appendChild(el('span', { html: '<b>' + t('loan.label') + '</b>' + esc(loanText(p)) }));
          if (has(p.birthCountry)) kv.appendChild(el('span', { html: '<b>' + t('player.bornIn') + '</b>' + esc(p.birthCountry) }));
          if (has(p.age)) kv.appendChild(el('span', { html: '<b>' + t('player.age') + '</b>' + esc(t('player.ageValue', { n: p.age })) }));
          if (has(p.height)) kv.appendChild(el('span', { html: '<b>' + t('player.height') + '</b>' + esc(t('player.heightValue', { n: p.height })) }));
          if (footLabel(p.foot)) kv.appendChild(el('span', { html: '<b>' + t('player.foot') + '</b>' + esc(footLabel(p.foot)) }));
          if (kv.childNodes.length) body.appendChild(kv);
          var posBadge = positionsBadge(p);
          if (posBadge) body.appendChild(posBadge);
          var s = p.stats || {};
          var rows = (p.role === 'GK' ? [
            [t('player.statMatches'), s.apps], [t('player.statMinutes'), s.minutes], [t('player.statGoalsConceded'), s.conceded],
            [t('player.statSaves'), s.saves], [t('player.statYellow'), s.yellow], [t('player.statRed'), s.red],
            [t('player.statRating'), s.rating]
          ] : [
            [t('player.statMatches'), s.apps], [t('player.statMinutes'), s.minutes], [t('player.statGoals'), s.goals],
            [t('player.statAssists'), s.assists], [t('player.statYellow'), s.yellow], [t('player.statRed'), s.red],
            [t('player.statRating'), s.rating]
          ]).filter(function (r) { return r[1] != null; });
          if (rows.length) {
            body.appendChild(el('h4', { class: 'stat-h', text: t('player.currentSeason') }));
            var g = el('div', { class: 'stat-grid' });
            rows.forEach(function (r) {
              g.appendChild(el('div', { class: 'stat-cell' }, [
                el('span', { class: 'sc-n', text: String(r[1]) }),
                el('span', { class: 'sc-l', text: r[0] })
              ]));
            });
            body.appendChild(g);
          }
          if (has(p.lastSeason)) body.appendChild(el('p', { html: '<b style="color:var(--color-neutral-500)">' + t('player.lastSeason') + '</b> ' + esc(p.lastSeason) }));
        }
        fill();
        var rf = recentForm(d, side, p);
        if (rf) wrap.appendChild(rf);
        return wrap;
      },
      [t('player.tabCareer')]: function () {
        var wrap = el('div', {}, [el('p', { text: has(p.career) ? p.career : t('player.careerUnavailable') })]);
        if (p.apiId != null) wrap.appendChild(seasonTable(p));
        return wrap;
      },
      [t('player.tabFunfact')]: function () {
        var wrap = el('div');
        var facts = Array.isArray(p.funfacts) ? p.funfacts.filter(has) : [];
        if (has(p.funfact) || !facts.length) wrap.appendChild(el('p', { text: has(p.funfact) ? p.funfact : '—' }));
        if (facts.length) wrap.appendChild(el('ul', { class: 'funfacts' }, facts.map(function (f) { return el('li', { text: f }); })));
        if (has(p.linkLine)) wrap.appendChild(el('p', { html: '<b style="color:var(--color-neutral-500)">' + t('player.linkLine') + '</b> ' + esc(p.linkLine) }));
        if (Array.isArray(p.honours) && p.honours.length) {
          wrap.appendChild(el('h4', { class: 'stat-h', text: t('player.honours') }));
          wrap.appendChild(ul(p.honours));
        }
        if (Array.isArray(p.injuries) && p.injuries.length) {
          wrap.appendChild(el('h4', { class: 'stat-h', text: t('player.injuryHistory') }));
          wrap.appendChild(ul(p.injuries.map(injuryLine)));
        }
        return wrap;
      },
      [t('player.tabStatus')]: function () {
        return el('div', {}, [el('p', { text: statusLabel(p.status || 'available') + (has(p.statusNote) ? ' — ' + p.statusNote : '') })]);
      },
      [t('player.tabSub')]: function (close) { return subTab(d, side, p, close); },
      [t('player.tabEvents')]: function () { return eventsTab(d, side, p); },
      [t('player.tabNotes')]: function () { return notesBlock(id, p.name); }
    });
  }

  // Record goals and yellow/red cards for a player (with optional minute).
  // Updates the pitch badges live.
  function eventsTab(d, side, p, types) {
    var wrap = el('div', { class: 'ev-tab' });
    var minIn = el('input', { class: 'field ev-min', type: 'number', min: '1', max: '120', placeholder: t('events.minutePlaceholder') });
    var list = el('div', { class: 'ev-list' });
    function redraw() {
      list.innerHTML = '';
      var evs = eventsFor(side, p).slice().sort(function (a, b) {
        return (a.minute == null ? 999 : a.minute) - (b.minute == null ? 999 : b.minute);
      });
      if (!evs.length) { list.appendChild(el('p', { class: 'ev-empty', text: t('events.none') })); return; }
      evs.forEach(function (e) {
        list.appendChild(el('div', { class: 'ev-row' }, [
          el('span', { text: (e.minute != null ? e.minute + "'  " : '') + evMeta(e.type).icon + ' ' + evMeta(e.type).label }),
          el('button', { text: '✕', title: t('common.delete'), onclick: function () { delEvent(side, p, e.id); redraw(); rerenderPitch(d); rerenderPanels(d); } })
        ]));
      });
    }
    var btns = el('div', { class: 'ev-btns' }, (types || ['goal', 'owngoal', 'yellow', 'red']).map(function (type) {
      return el('button', {
        class: 'ev-add ' + type, text: evMeta(type).icon + ' ' + evMeta(type).label,
        onclick: function () { addEvent(side, p, type, minIn.value); minIn.value = ''; redraw(); rerenderPitch(d); rerenderPanels(d); }
      });
    }));
    wrap.appendChild(minIn);
    wrap.appendChild(btns);
    wrap.appendChild(list);
    redraw();
    return wrap;
  }

  // The "Schimbă" tab: send this player on/off the pitch. Works both from an
  // on-pitch player (pick a replacement from the bench) and from a bench player
  // opened via the squad panel (pick which starter they replace).
  function subTab(d, side, p, close) {
    var wrap = el('div', { class: 'sub-tab' });
    var eff = effXI(d, side);
    var pred = baseXI(d, side);
    var squad = effSquad(d, side);
    var slotIdx = -1;
    eff.forEach(function (s, i) { if (slotIdx < 0 && sameP(s, p)) slotIdx = i; });

    function line(pl, onClick) {
      return el('button', {
        class: 'pick' + (pl.status && pl.status !== 'available' ? ' warn' : ''),
        onclick: onClick,
        text: (pl.number != null ? '#' + pl.number + '  ' : '') + pl.name +
          (has(pl.pos) ? '  ·  ' + pl.pos : has(pl.role) ? '  ·  ' + pl.role : '') +
          (pl.status && pl.status !== 'available' ? '  ·  ' + statusLabel(pl.status) : '')
      });
    }

    // type of change: correcting the announced XI, or an in-match substitution
    var kindSel = 'xi';
    var minIn = el('input', { class: 'field sub-min', type: 'number', min: '1', max: '120', placeholder: t('sub.minutePlaceholder') });
    var minRow = el('div', { class: 'sub-min-row' }, [minIn]);
    var kindToggle = el('div', { class: 'sub-kind-toggle' });
    function setKind(k) {
      kindSel = k;
      [].forEach.call(kindToggle.children, function (b) { b.classList.toggle('active', b.getAttribute('data-k') === k); });
      minRow.hidden = (k !== 'sub');
      if (slotIdx >= 0) redrawCandidates();
    }
    [['xi', t('sub.optionLineup')], ['sub', t('sub.optionInMatch')]].forEach(function (pair) {
      kindToggle.appendChild(el('button', { 'data-k': pair[0], text: pair[1], onclick: function () { setKind(pair[0]); } }));
    });
    function doSub(idx, player) {
      applySub(d, side, idx, player, kindSel === 'sub' ? minIn.value : null, kindSel);
      close();
    }

    var candList = el('div');
    // A real in-match substitution can only bring on a player actually named
    // among the reserves -- once the user has confirmed the XI + bench (see
    // isLineupConfirmed/setLineupConfirmed), 'sub' picks are restricted to
    // benchList() instead of the whole squad. Correcting the announced XI
    // ('xi') stays unrestricted, since that's fixing the graphic itself, not
    // logging a real substitution.
    function redrawCandidates() {
      candList.innerHTML = '';
      var onKeys = eff.map(keyOf);
      var bench = (kindSel === 'sub' && isLineupConfirmed(side))
        ? benchList(d, side)
        : squad.filter(function (x) { return onKeys.indexOf(keyOf(x)) < 0; });
      groupPick(bench).forEach(function (grp) {
        candList.appendChild(el('h4', { text: grp.label }));
        grp.items.forEach(function (b) {
          candList.appendChild(line(b, function () { doSub(slotIdx, b); }));
        });
      });
      if (!bench.length) candList.appendChild(el('p', { text: t('sub.noBench') }));
    }

    if (slotIdx >= 0) {
      var origName = pred[slotIdx] ? pred[slotIdx].name : null;
      var swapped = !!xiChanges(d, side)[slotIdx];
      wrap.appendChild(el('p', { class: 'sub-head', text: t('sub.whoComesOn', { name: p.name }) }));
      wrap.appendChild(kindToggle);
      wrap.appendChild(minRow);
      if (swapped && origName) {
        wrap.appendChild(line({ name: t('sub.revertTo', { name: origName }) },
          function () { clearSub(d, side, slotIdx); close(); }));
      }
      redrawCandidates();
      wrap.appendChild(candList);
    } else {
      wrap.appendChild(el('p', { class: 'sub-head', text: t('sub.whoReplaces', { name: p.name }) }));
      wrap.appendChild(kindToggle);
      wrap.appendChild(minRow);
      eff.forEach(function (s, i) {
        if (!has(s.name)) return; // empty slot — fill it directly via the pitch, not from here
        var full = playerByNameOrNum(squad, s);
        wrap.appendChild(line(full, function () { doSub(i, p); }));
      });
    }
    wrap.appendChild(el('p', { class: 'sub-note', text: t('sub.hint') }));
    setKind('xi');
    return wrap;
  }

  function groupPick(list) {
    var g = { GK: [], DEF: [], MID: [], ATT: [] };
    list.forEach(function (p) { (g[p.role] || g.MID).push(p); });
    return ['GK', 'DEF', 'MID', 'ATT'].filter(function (k) { return g[k].length; })
      .map(function (k) { return { label: t('posGroup.' + k), items: g[k] }; });
  }

  // Fill an empty pitch slot by hand: creates the player (added to the manual
  // squad, so they also show up in the squad panel and as a future substitute)
  // and places them straight into that slot.
  // Shared "add a player by hand" form (number/name/role/pos) used both when
  // filling an empty pitch slot and from the bench picker -- covers a squad
  // gap the live feed hasn't caught up on yet (a very recent signing, an
  // academy call-up, etc.). onAdd(player) runs after the player is saved to
  // store.manualSquad, so the caller decides what happens next (drop them on
  // the pitch, add them to the bench, ...).
  function manualAddForm(side, submitLabel, onAdd) {
    var numIn = el('input', { class: 'field', type: 'number', min: '1', max: '99', placeholder: t('benchPicker.numberPlaceholder') });
    var nameIn = el('input', { class: 'field', placeholder: t('benchPicker.namePlaceholder') });
    var roleSel = el('select', { class: 'field' }, ['GK', 'DEF', 'MID', 'ATT'].map(function (r) {
      return el('option', { value: r, text: t('posShort.' + r) });
    }));
    var posIn = el('input', { class: 'field', placeholder: t('benchPicker.posPlaceholder') });
    function submit() {
      var name = nameIn.value.trim();
      if (!name) { nameIn.focus(); return; }
      var player = {
        number: numIn.value ? parseInt(numIn.value, 10) : null,
        name: name, role: roleSel.value, pos: posIn.value.trim() || null, status: 'available'
      };
      addManualPlayer(side, player);
      nameIn.value = ''; numIn.value = ''; posIn.value = '';
      onAdd(player);
    }
    nameIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    return {
      el: el('details', { class: 'add-manual' }, [
        el('summary', { text: t('benchPicker.addManually') }),
        el('div', {}, [
          numIn, nameIn, roleSel, posIn,
          el('div', { class: 'notes-row' }, [el('button', { class: 'pick', text: submitLabel, onclick: submit })])
        ])
      ]),
      focus: function () { nameIn.focus(); }
    };
  }

  function openAddPlayer(d, side, idx) {
    var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    // players available to drop into this slot: the full squad minus whoever is
    // already on the pitch (so the live-loaded lot feeds the XI directly)
    var onKeys = effXI(d, side).map(keyOf);
    var avail = effSquad(d, side).filter(function (x) { return onKeys.indexOf(keyOf(x)) < 0; });

    var searchIn = el('input', { class: 'field', type: 'search', placeholder: t('benchPicker.search') });
    var pickList = el('div', { class: 'pick-list' });
    function drawPicks() {
      var q = searchIn.value.trim().toLowerCase();
      pickList.innerHTML = '';
      var rows = avail.filter(function (p) { return !q || String(p.name).toLowerCase().indexOf(q) >= 0; });
      groupPick(rows).forEach(function (grp) {
        pickList.appendChild(el('h4', { text: grp.label }));
        grp.items.forEach(function (p) {
          pickList.appendChild(el('button', {
            class: 'pick',
            onclick: function () { applySub(d, side, idx, p); close(); },
            text: (p.number != null ? '#' + p.number + '  ' : '') + p.name +
              (has(p.pos) ? '  ·  ' + p.pos : has(p.role) ? '  ·  ' + p.role : '') +
              (has(p.age) ? '  ·  ' + t('player.ageValue', { n: p.age }) : '') +
              (p.stats && (p.stats.goals || p.stats.assists) ? '  ·  ' + (p.stats.goals || 0) + 'G/' + (p.stats.assists || 0) + 'A' : '') +
              (p.status && p.status !== 'available' ? '  ·  ' + statusLabel(p.status) : '')
          }));
        });
      });
      if (!rows.length) pickList.appendChild(el('p', { class: 'sub-note', text: avail.length ? t('benchPicker.noMatch') : t('benchPicker.noSquadYet') }));
    }
    searchIn.addEventListener('input', drawPicks);

    var manual = manualAddForm(side, t('benchPicker.addToPitch'), function (player) {
      applySub(d, side, idx, player);
      close();
    });
    var m = el('div', { class: 'modal', style: 'max-width:380px' }, [
      el('div', { class: 'modal-head' }, [
        el('h3', { text: t('benchPicker.pickForSlot') }),
        el('button', { class: 'modal-close', text: '✕', onclick: close })
      ]),
      el('div', { class: 'modal-body' }, [
        avail.length ? searchIn : null,
        pickList,
        manual.el
      ])
    ]);
    back.appendChild(m);
    document.body.appendChild(back);
    drawPicks();
    if (avail.length) searchIn.focus(); else { manual.el.open = true; manual.focus(); }
  }

  // Small "fill in by hand" forms for the fields the live feed doesn't cover
  // (coach, referee, venue). Each saves to store.manual and re-renders.
  function quickForm(title, fields, onSave) {
    var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    var inputs = fields.map(function (f) {
      return el('input', { class: 'field', type: f.type || 'text', placeholder: f.label });
    });
    function submit() {
      var vals = inputs.map(function (inp) { return inp.value.trim(); });
      if (!vals[0]) { inputs[0].focus(); return; }
      onSave(vals);
      close();
    }
    inputs[0].addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    back.appendChild(el('div', { class: 'modal', style: 'max-width:320px' }, [
      el('div', { class: 'modal-head' }, [el('h3', { text: title }), el('button', { class: 'modal-close', text: '✕', onclick: close })]),
      el('div', { class: 'modal-body' }, inputs.concat([
        el('div', { class: 'notes-row' }, [el('button', { class: 'pick', text: t('common.save'), onclick: submit })])
      ]))
    ]));
    document.body.appendChild(back);
    inputs[0].focus();
  }
  /* ---------- the officials pasted by the user ----------
     Some leagues publish the full crew only on their own match sheet, whose terms do not allow automatic copying. The
     user copies the block themselves and pastes it here (app/officials.js reads it). It is kept in `mine`: on this
     device only, never in the shared state or in the published pack. */
  function restorePastedCrew(d) {
    if (d._refP0 !== undefined) { d.referee = d._refP0; delete d._refP0; }
  }
  function sameReferee(a, b) {
    var x = String(a || '').trim().split(/\s+/), y = String(b || '').trim().split(/\s+/);
    return !!(x[0] && y[0]) && liveNormName(x[x.length - 1]) === liveNormName(y[y.length - 1]) && liveNormName(x[0]).charAt(0) === liveNormName(y[0]).charAt(0);
  }
  function applyPastedCrew(d) {
    var p = mine.refCrew;
    if (!p) return;
    var base = d.referee || null;
    // facts about the referee of the pack are kept only if the pasted one is the same person
    var same = !!(base && has(base.name) && (!p.name || sameReferee(base.name, p.name)));
    if (!same && !p.name) return;
    d._refP0 = base;
    var out = {};
    if (same) Object.keys(base).forEach(function (k) { out[k] = base[k]; });
    else out = { name: null, country: null, age: null, apps: null, ycPerMatch: null, rcPerMatch: null, history: null };
    if (p.name) out.name = p.name;
    out.crew = p.crew && Object.keys(p.crew).length ? p.crew : out.crew;
    out._pasted = true;
    d.referee = out;
  }
  function openCrewPaste(d) {
    var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); }
    var found = el('div', { class: 'crew-found' });
    var saveBtn = el('button', { class: 'pick', text: t('crew.pasteSave'), onclick: function () {
      var r = window.MC_OFFICIALS.parse(area.value);
      if (!r.count) return;
      mine.refCrew = { name: r.name, crew: r.crew, at: new Date().toISOString() };
      saveMine();
      [].forEach.call(document.querySelectorAll('.modal-back'), function (x) { x.remove(); });
      render(d);
    } });
    saveBtn.disabled = true;
    var area = el('textarea', { class: 'crew-paste', rows: '10', placeholder: 'Ruddy BUQUET\n(Main official)\nJulien HAULBERT\n(Assistant referee)', oninput: function () {
      var r = window.MC_OFFICIALS.parse(area.value);
      saveBtn.disabled = !r.count;
      found.innerHTML = '';
      if (!area.value.trim()) return;
      if (!r.count) { found.appendChild(el('p', { class: 'season-note', text: t('crew.pasteNone') })); return; }
      var rows = [];
      if (r.name) rows.push(t('pitch.referee') + ': ' + r.name);
      crewLines(r.crew).forEach(function (x) { rows.push(x); });
      found.appendChild(ul(rows));
    } });
    back.appendChild(el('div', { class: 'modal', style: 'max-width:440px' }, [
      el('div', { class: 'modal-head' }, [el('h3', { text: t('crew.pasteTitle') }), el('button', { class: 'modal-close', text: '✕', onclick: close })]),
      el('div', { class: 'modal-body' }, [el('p', { class: 'season-note', text: t('crew.pasteHelp') }), area, found, el('div', { class: 'notes-row' }, [saveBtn])])
    ]));
    document.body.appendChild(back);
    area.focus();
  }
  function crewLines(cr) {
    var out = [];
    [['assistant1', 'crew.assistant'], ['assistant2', 'crew.assistant'], ['reserve', 'crew.reserve'], ['var', 'crew.var'], ['avar', 'crew.avar'], ['observer', 'crew.observer'], ['delegate', 'crew.delegate']].forEach(function (k) {
      if (cr && has(cr[k[0]])) out.push(t(k[1]) + ': ' + cr[k[0]]);
    });
    return out;
  }
  function openEditCoach(d, side) {
    quickForm(t('quickAdd.coachTitle', { team: d.teams[side].name }),
      [{ label: t('quickAdd.coachName') }, { label: t('quickAdd.country') }, { label: t('quickAdd.age'), type: 'number' }],
      function (v) {
        store.manual = store.manual || {}; store.manual.coach = store.manual.coach || {};
        store.manual.coach[side] = { name: v[0], country: v[1] || null, age: v[2] ? parseInt(v[2], 10) : null, tenureFrom: null, career: [] };
        save(); render(d);
      });
  }
  function openEditReferee(d) {
    quickForm(t('quickAdd.refereeTitle'),
      [{ label: t('quickAdd.refereeName') }, { label: t('quickAdd.country') }],
      function (v) {
        store.manual = store.manual || {};
        store.manual.referee = { name: v[0], country: v[1] || null, age: null, apps: null, ycPerMatch: null, rcPerMatch: null, history: null };
        save(); render(d);
      });
    var bodies = document.querySelectorAll('.modal-back .modal-body');
    if (bodies.length) bodies[bodies.length - 1].appendChild(el('div', { class: 'notes-row' }, [
      el('button', { class: 'pick', text: t('crew.pasteBtn'), onclick: function () { openCrewPaste(d); } })
    ]));
  }
  function openEditVenue(d) {
    quickForm(t('quickAdd.venueTitle'),
      [{ label: t('quickAdd.venueName') }, { label: t('quickAdd.city') }, { label: t('quickAdd.capacity'), type: 'number' }],
      function (v) {
        store.manual = store.manual || {};
        store.manual.venue = { name: v[0], city: v[1] || null, capacity: v[2] ? parseInt(v[2], 10) : null, notes: null };
        save(); render(d);
      });
  }

  // The head coach's staff: who is on the bench, a yellow/red card for each of them, and a way to add one by hand.
  function staffTab(d, side) {
    var wrap = el('div', { class: 'staff-tab' });
    var minIn = el('input', { class: 'field ev-min', type: 'number', min: '1', max: '130', placeholder: t('events.minutePlaceholder') });
    var list = el('div', { class: 'staff-list' });
    function refresh() { redraw(); rerenderPitch(d); rerenderPanels(d); }
    function redraw() {
      list.innerHTML = '';
      var all = effAssistants(d, side);
      if (!all.length) list.appendChild(el('p', { class: 'ev-empty', text: t('coach.staffNone') }));
      all.forEach(function (a) {
        var p = staffP('t', a.name);
        var evs = eventsFor(side, p).slice().sort(function (x, y) { return (x.minute == null ? 999 : x.minute) - (y.minute == null ? 999 : y.minute); });
        var head = [el('b', { text: a.name }), el('span', { class: 'dim', text: [a.role, a.country, a.manualId ? t('coach.staffManual') : null].filter(has).join(' · ') })];
        var row = el('div', { class: 'staff-row' }, [
          el('div', { class: 'staff-head' }, head.concat(['yellow', 'red'].map(function (type) {
            return el('button', { class: 'ev-add ' + type, text: evMeta(type).icon, title: evMeta(type).label, onclick: function () { addEvent(side, p, type, minIn.value); minIn.value = ''; refresh(); } });
          })).concat(a.manualId ? [el('button', { text: '✕', title: t('coach.staffRemove'), onclick: function () {
            store.manualStaff[side] = (store.manualStaff[side] || []).filter(function (x) { return x.id !== a.manualId; });
            if (!store.manualStaff[side].length) delete store.manualStaff[side];
            if (!Object.keys(store.manualStaff).length) delete store.manualStaff;
            save(); refresh();
          } })] : []))
        ]);
        evs.forEach(function (e) {
          row.appendChild(el('div', { class: 'ev-row' }, [
            el('span', { text: (e.minute != null ? e.minute + "'  " : '') + evMeta(e.type).icon + ' ' + evMeta(e.type).label }),
            el('button', { text: '✕', title: t('common.delete'), onclick: function () { delEvent(side, p, e.id); refresh(); } })
          ]));
        });
        list.appendChild(row);
      });
    }
    var nameIn = el('input', { class: 'field', type: 'text', placeholder: t('coach.staffName') });
    var roleIn = el('input', { class: 'field', type: 'text', placeholder: t('coach.staffRole') });
    function add() {
      var nm = nameIn.value.trim();
      if (!nm) { nameIn.focus(); return; }
      store.manualStaff = store.manualStaff || {};
      (store.manualStaff[side] = store.manualStaff[side] || []).push({ id: Date.now() + '' + Math.random().toString(36).slice(2, 6), name: nm, role: roleIn.value.trim() || null });
      nameIn.value = ''; roleIn.value = '';
      save(); refresh();
    }
    nameIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') add(); });
    wrap.appendChild(minIn);
    wrap.appendChild(list);
    wrap.appendChild(el('div', { class: 'staff-add' }, [nameIn, roleIn, el('button', { class: 'pick', text: t('coach.staffAdd'), onclick: add })]));
    wrap.appendChild(el('p', { class: 'form-note', text: t('coach.cardsHint') }));
    redraw();
    return wrap;
  }

  function openCoach(d, side) {
    var c = d.teams[side].coach, id = 'coach:' + side;
    modal(function (close) {
      return el('div', { class: 'modal-head' }, [
        avatarEl(c.photo, initials(c.name), side === 'home' ? 'var(--home)' : 'var(--away)'),
        el('div', {}, [
          el('h3', { text: c.name }),
          el('div', { class: 'sub', text: [t('coach.notesLabel', { team: d.teams[side].name }), has(c.country) ? c.country : null, has(c.age) ? t('player.ageValue', { n: c.age }) : null, has(c.tenureFrom) ? t('coach.tenureFromPrefix', { date: c.tenureFrom }) : null].filter(Boolean).join('  ·  ') })
        ]),
        el('button', { class: 'modal-close', text: '✕', onclick: close })
      ]);
    }, {
      [t('coach.tabCareer')]: function () {
        if (!c.career || !c.career.length) return el('p', { text: t('common.na') });
        var tbl = el('table', { class: 'mc' }, [el('tr', {}, [el('th', { text: t('coach.club') }), el('th', { text: t('coach.period') }), el('th', { text: t('coach.note') })])]);
        c.career.forEach(function (r) { tbl.appendChild(el('tr', {}, [el('td', { text: r.club }), el('td', { text: r.period }), el('td', { text: has(r.note) ? r.note : '—' })])); });
        return tbl;
      },
      [t('coach.tabTrophies')]: function () {
        if (!c.trophies || !c.trophies.length) return el('p', { text: t('common.na') });
        var tbl = el('table', { class: 'mc' }, [el('tr', {}, [el('th', { text: t('coach.competition') }), el('th', { text: t('coach.season') }), el('th', { text: t('coach.result') })])]);
        c.trophies.forEach(function (r) {
          tbl.appendChild(el('tr', {}, [
            el('td', { text: has(r.country) ? r.competition + ' (' + r.country + ')' : r.competition }),
            el('td', { text: has(r.season) ? r.season : '—' }),
            el('td', { text: r.place })
          ]));
        });
        return tbl;
      },
      [t('coach.tabFunfact')]: function () {
        var facts = Array.isArray(c.funfacts) ? c.funfacts.filter(has) : [];
        return facts.length ? el('ul', { class: 'funfacts' }, facts.map(function (f) { return el('li', { text: f }); })) : el('p', { text: '—' });
      },
      [t('coach.tabStaff')]: function () { return staffTab(d, side); },
      [t('coach.tabCards')]: function () {
        var w = el('div', {}, [eventsTab(d, side, coachP(d, side), ['yellow', 'red'])]);
        w.appendChild(el('p', { class: 'form-note', text: t('coach.cardsHint') }));
        return w;
      },
      [t('coach.tabNotes')]: function () { return notesBlock(id, t('coach.notesLabel', { team: d.teams[side].name })); },
      [t('coach.tabName')]: function () {
        var researched = c._name0 !== undefined ? c._name0 : c.name;
        var nameIn = el('input', { class: 'field pname-in', type: 'text', placeholder: researched, value: c.name });
        var save = el('button', { class: 'pick pnum-save', text: t('common.save'), onclick: function () { setCoachName(d, side, c, nameIn.value); } });
        var reset = el('button', { class: 'pick pname-reset', text: '↺', title: t('coach.nameReset'), onclick: function () { setCoachName(d, side, c, ''); } });
        return el('div', { class: 'pcard-edit' }, [
          el('label', { text: t('player.displayName') }),
          el('div', { class: 'pnum-row' }, [nameIn, save, reset]),
          el('p', { class: 'form-note', text: t('coach.nameHint') })
        ]);
      }
    });
  }

  // age from the birth date (never stale); the stored age is only the fallback
  function refAge(r) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.birthDate || '');
    if (m) {
      var n = new Date(), a = n.getFullYear() - Number(m[1]);
      if (n.getMonth() + 1 < Number(m[2]) || (n.getMonth() + 1 === Number(m[2]) && n.getDate() < Number(m[3]))) a--;
      if (a >= 0 && a < 120) return a;
    }
    return has(r.age) ? r.age : null;
  }
  function refBorn(r) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.birthDate || '');
    var when = m ? new Date(r.birthDate + 'T12:00:00Z').toLocaleDateString(I18N.localeTag(), { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) : null;
    return [when, has(r.birthPlace) ? r.birthPlace : null].filter(Boolean).join(', ');
  }

  function openRef(d) {
    var r = d.referee, id = 'ref:main';
    modal(function (close) {
      return el('div', { class: 'modal-head' }, [
        el('div', { class: 'avatar', style: 'background:#555', text: initials(r.name) }),
        el('div', {}, [
          el('h3', { text: r.name }),
          el('div', { class: 'sub', text: [t('pitch.referee'), has(r.country) ? r.country : null, refAge(r) != null ? t('player.ageValue', { n: refAge(r) }) : null].filter(Boolean).join('  ·  ') })
        ]),
        el('button', { class: 'modal-close', text: '✕', onclick: close })
      ]);
    }, {
      [t('referee.tabProfile')]: function () {
        var kv = el('div', { class: 'kv' });
        if (refBorn(r)) kv.appendChild(el('span', { html: '<b>' + t('referee.born') + '</b>' + esc(refBorn(r)) }));
        if (has(r.apps)) kv.appendChild(el('span', { html: '<b>' + t('referee.apps') + '</b>' + esc(r.apps) }));
        if (has(r.ycPerMatch)) kv.appendChild(el('span', { html: '<b>' + t('referee.ycPerMatchLabel') + '</b>' + esc(r.ycPerMatch) }));
        if (has(r.rcPerMatch)) kv.appendChild(el('span', { html: '<b>' + t('referee.rcPerMatch') + '</b>' + esc(r.rcPerMatch) }));
        var wrap = el('div', {}, [kv]);
        if (has(r.history)) wrap.appendChild(el('p', { text: r.history }));
        var parts = crewLines(r.crew);
        if (parts.length) {
          wrap.appendChild(el('h4', { text: t('crew.title') }));
          wrap.appendChild(ul(parts));
          // where it comes from: pasted by the user, or (Romanian competitions) the FRF delegation list
          if (r._pasted) wrap.appendChild(el('p', { class: 'season-note', text: t('crew.pasteNote') }));
          else if (d.competition && d.competition.country === 'RO') wrap.appendChild(el('p', { class: 'season-note', text: t('crew.note') }));
        }
        var tools = [el('button', { class: 'pick', text: t('crew.pasteBtn'), onclick: function () { openCrewPaste(d); } })];
        if (mine.refCrew) tools.push(el('button', { class: 'pick', text: t('crew.pasteRemove'), onclick: function () {
          delete mine.refCrew; saveMine();
          [].forEach.call(document.querySelectorAll('.modal-back'), function (x) { x.remove(); });
          render(d);
        } }));
        wrap.appendChild(el('div', { class: 'notes-row' }, tools));
        if (r.season && r.season.matches) {
          var rs = r.season;
          var avg = function (n) { return (n / rs.matches).toFixed(2); };
          wrap.appendChild(el('p', { text: t('referee.seasonLine', { comp: rs.comp, n: rs.matches, y: rs.yellow, ya: avg(rs.yellow), r: rs.red, p: rs.penalties }) }));
          (rs.withTeams || []).forEach(function (x) {
            wrap.appendChild(el('p', { text: t('referee.seasonTeam', { team: x.team, n: x.matches, w: x.w, d: x.d, l: x.l }) }));
          });
          wrap.appendChild(el('p', { class: 'season-note', text: t('referee.seasonNote') }));
        }
        if (store.manual && store.manual.referee) {
          wrap.appendChild(el('div', { class: 'notes-row' }, [el('button', {
            class: 'pick', text: t('referee.removeManual'),
            onclick: function (e) {
              delete store.manual.referee;
              if (!Object.keys(store.manual).length) delete store.manual;
              save();
              var back = e.target.closest('.modal-back');
              if (back) back.remove();
              render(d);
            }
          })]));
        }
        return wrap;
      },
      [t('referee.tabFunfact')]: function () {
        var facts = Array.isArray(r.funfacts) ? r.funfacts.filter(has) : [];
        return facts.length ? el('ul', { class: 'funfacts' }, facts.map(function (f) { return el('li', { text: f }); })) : el('p', { text: '—' });
      },
      [t('referee.tabNotes')]: function () { return notesBlock(id, t('referee.notesLabel')); }
    });
  }

  function pos(p) { return has(p.pos) ? p.pos : t('posShort.' + p.role) || ''; }
  function positionLabel(v) {
    var code = String(v || '').toUpperCase();
    if (['GK', 'DEF', 'MID', 'ATT'].indexOf(code) >= 0) return t('posShort.' + code);
    var key = 'posFull.' + code;
    var found = t(key);
    return found === key ? (v || t('common.na')) : found;
  }
  // Read-only: every position API-Football has reported for this player across
  // competitions (scripts/prefetch-preview.mjs positionsFrom). Not user-editable —
  // the point is to show what the data actually says, not to collect opinions.
  function positionsBadge(p) {
    var seen = {};
    var list = (p.positions || []).filter(function (v) {
      var u = String(v || '').trim().toUpperCase();
      if (!u || seen[u]) return false;
      seen[u] = true; return true;
    });
    if (list.length < 2) return null;
    var wrap = el('div', { class: 'position-card' });
    wrap.appendChild(el('h4', { class: 'stat-h', text: t('player.positionsApiTitle') }));
    var chips = el('div', { class: 'pos-chips' });
    list.forEach(function (v, i) {
      chips.appendChild(el('span', { class: 'pos-chip' + (i === 0 ? ' main' : ''), text: positionLabel(v) }));
    });
    wrap.appendChild(chips);
    return wrap;
  }
  function footLabel(f) { return f ? t('foot.' + f) : null; }
  function statusLabel(s) { return s ? t('status.' + s) : null; }
  function natLabel(p) {
    var a = [];
    if (has(natOf(p))) a.push(natOf(p));
    if (has(p.natTeam) && has(p.nat) && p.natTeam !== p.nat) a.push('(' + t('player.citizenship') + ': ' + p.nat + ')');
    return a.join(' ');
  }
})();
