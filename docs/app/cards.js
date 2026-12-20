/* Gata de meci — "cards" screen: one broadcast-style board for a live match, everything as cards. The second format of
   the match page (switch "Clasic | Carduri", remembered in localStorage `mc:view`; the classic page stays).
   It reads the match pack, the live tables and the user's work on the classic page (line-up changes, bench, formation,
   numbers, names, noted events, pasted referee crew). From a card the user can note goals, cards and substitutions: they
   are written in exactly the same places and shapes as the classic page writes them (events in the shared state, subs in
   this device's line-up), so both formats always show the same match. Its quick note has its own key.
   A player card carries one whole line to say (the user's ★ lines first, then own notes, the history against this
   opponent, the facts) with ✓ "said"; the marks are the classic page's "De spus" ones (mine.talk).
   Laid out on a canvas 960 px high and 1560-2200 px wide, scaled to the window (desktop / tablet). Romanian only. */
(function () {
  'use strict';
  var H = 960, W = 1680, DOCK = 250;   // W follows the window's shape (see fit); DOCK: the one side column
  var PITCH_H = 740;                   // the pitch's height on the canvas (H less the menu, score, benches and timeline)
  var board = document.getElementById('board');
  var slug = (new URLSearchParams(location.search).get('m') || '').trim();
  var d = null, fx = null, live = { fx: null, events: [], timer: null }, scale = 1;
  var ZOOMS = [1, 1.15, 1.3, 1.5], zoom = (function () { try { var z = Number(localStorage.getItem('mc:cardsZoom')); return ZOOMS.indexOf(z) >= 0 ? z : 1; } catch (e) { return 1; } })();
  function setZoom(step) {
    zoom = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + step))];
    try { localStorage.setItem('mc:cardsZoom', String(zoom)); } catch (e) {}
    fit(); hidePop();
  }
  var nodes = {};                      // containers that are refreshed when live data arrives
  var cardByPlayer = {};               // 'home:<apiId|name>' -> badge container on the pitch card

  /* ---------- small helpers ---------- */
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] == null || attrs[k] === false) return;
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null && c !== false) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function has(v) { return v != null && v !== '' && v !== 'n/d'; }
  function num(v) { return has(v) ? v : '–'; }
  function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function read(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; } }
  function ink(hex) {
    var h = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : '#1c2740';
    var b = (parseInt(h.slice(1, 3), 16) * 299 + parseInt(h.slice(3, 5), 16) * 587 + parseInt(h.slice(5, 7), 16) * 114) / 1000;
    return b > 150 ? '#10131a' : '#fff';
  }
  function color(side) { var c = d.teams[side].colors && d.teams[side].colors.primary; return /^#[0-9a-f]{6}$/i.test(c || '') ? c : (side === 'home' ? '#c8102e' : '#1d4ed8'); }
  // "Lucas Simon Pierre Tousart" -> { first: "Lucas", last: "Tousart" }; particles stay with the surname
  function nameParts(name) {
    var p = String(name || '').split(/\s+/).filter(Boolean);
    if (p.length < 2) return { first: '', last: name || '' };
    var i = p.length - 1;
    if (/^(jr|sr|ii|iii|iv)\.?$/i.test(p[i]) && i > 1) i--;
    while (i > 1 && /^(van|von|der|den|de|da|do|dos|di|del|le|la|el|al|ben|ter)$/i.test(p[i - 1])) i--;
    return { first: p[0], last: p.slice(i).join(' ') };
  }
  // The coach on the card: the name the user typed for him (only on his device), else the known name (the title of his
  // Wikipedia article, "Diego Simeone" for the civil "Diego Pablo Simeone González"), else the civil name's last word.
  function coachShown(side) {
    var c = d.teams[side].coach || {}, names = own().pname, mine = names && names[side] && names[side]['@coach'];
    return mine || nameParts(c.knownName || c.name || '').last;
  }
  // The name a commentator uses: API-Football's squad gives civil names ("Bradley Locko Banzouzi"), its match sheets the
  // football one ("B. Locko"). Taken from the team's recent line-ups when shirt number and first initial agree.
  function callName(side, p, number) {
    var guide = (side && d.teams[side].form && d.teams[side].form.recent) || [];
    var n = number != null ? number : p.number, initial = norm(p.name).charAt(0), full = " " + norm(p.name).replace(/-/g, " ") + " ";
    for (var i = 0; i < guide.length; i++) {
      var xi = (guide[i].lineups && guide[i].lineups.us) || [];
      for (var j = 0; j < xi.length; j++) {
        var m = /^(\S)\.\s+(.+)$/.exec(xi[j].name || '');
        if (!m || xi[j].number !== n || norm(m[1]) !== initial) continue;
        if (full.indexOf(" " + norm(m[2]).replace(/-/g, " ") + " ") >= 0) return m[2];
      }
    }
    return nameParts(p.name).last;
  }
  // the same for someone known only by apiId or name (events)
  function shortOf(id, name) {
    var out = null;
    ["home", "away"].forEach(function (s) {
      (d.teams[s].squad || []).forEach(function (p) { if (!out && ((id != null && p.apiId === id) || (id == null && name && norm(p.name) === norm(name)))) out = callName(s, p); });
    });
    return out || nameParts(name).last;
  }
  function avatar(photo, name, cls) {
    var box = el('div', { class: 'ava ' + (cls || '') });
    var initials = String(name || '?').split(/\s+/).map(function (x) { return x.charAt(0); }).join('').slice(0, 2).toUpperCase();
    if (!photo) { box.textContent = initials; return box; }
    var img = el('img', { src: photo, alt: '', loading: 'lazy' });
    img.addEventListener('error', function () { box.textContent = initials; });
    box.appendChild(img);
    return box;
  }

  /* ---------- who plays: the pack, then everything the user changed on the classic page (read only) ---------- */
  function shared() { return read('mc:' + slug); }             // numbers, manually added players, noted events
  function own() { return read('mc:' + slug + ':me'); }        // this device: line-up, bench, formation, names
  function keyOf(p) { return !p ? 's' : p.apiId != null ? 'a' + p.apiId : p.number != null ? 'n' + p.number : 's' + p.name; }
  function fullSquad(side) { var m = shared().manualSquad; return (d.teams[side].squad || []).concat((m && m[side]) || []); }
  // a man without an id is known by his number, so a changed number has to be on him (as on the classic page)
  function squadOf(side) {
    var numbers = (shared().pnum || {})[side] || {};
    return fullSquad(side).map(function (p) { return p.apiId == null && Object.prototype.hasOwnProperty.call(numbers, p.name) ? Object.assign({}, p, { number: numbers[p.name] }) : p; });
  }
  function findPlayer(side, slot) {
    var sq = squadOf(side);
    var hit = slot.apiId != null ? sq.filter(function (p) { return p.apiId === slot.apiId; })[0] : null;
    if (!hit && slot.name) hit = sq.filter(function (p) { return norm(p.name) === norm(slot.name); })[0];
    if (!hit && slot.number != null && slot.name) {
      var last = norm(slot.name).split(' ').pop();
      hit = sq.filter(function (p) { return p.number === slot.number && norm(p.name).split(' ').indexOf(last) >= 0; })[0];
    }
    return hit || { name: slot.name, number: slot.number, apiId: slot.apiId, pos: slot.pos, stats: null };
  }
  // one entry of the eleven or the bench, with the user's number and name overrides
  function entry(side, slot) {
    var p = findPlayer(side, slot), numbers = shared().pnum, names = own().pname;
    var number = slot.number != null ? slot.number : p.number;
    if (numbers && numbers[side] && Object.prototype.hasOwnProperty.call(numbers[side], p.name)) number = numbers[side][p.name];
    var renamed = names && names[side] ? names[side][keyOf(p)] || names[side][keyOf(slot)] : null;
    return { slot: slot, p: p, number: number, renamed: renamed || null };
  }
  // A lineup stored by the classic page's button before 28 Nov 2026 has every line mirrored (see match.js gridKey).
  function mended(a) {
    if (!a || a.order === 2 || a.source !== 'api' || !has(a.formation)) return a;
    var start = 1, out = [a.xi[0]];
    String(a.formation).split('-').forEach(function (x) { var n = parseInt(x, 10) || 0; out = out.concat(a.xi.slice(start, start + n).reverse()); start += n; });
    return out.length === 11 ? { xi: out, subs: a.subs, formation: a.formation, source: a.source } : a;
  }
  function apiLineup(side) { var a = own().apiLineup; return a && a[side] && a[side].xi && a[side].xi.length === 11 ? mended(a[side]) : null; }
  function lineupKind(side) { var t = d.teams[side]; return apiLineup(side) || (t.confirmedXI || []).length === 11 ? 'confirmed' : (t.predictedXI || []).length === 11 ? 'predicted' : 'none'; }
  function changedByUser(side) { var x = own().xi; return !!(x && x[side] && Object.keys(x[side]).length); }
  // "n/d" (a pack without a line-up yet) is no formation
  function packFormation(side) { var a = apiLineup(side), f = d.teams[side].formation; return a && has(a.formation) ? a.formation : has(f) ? f : '4-4-2'; }
  function formationOf(side) { var f = own().formation; return (f && f[side]) || packFormation(side); }
  // the changes to the eleven, by position, as on the classic page: own line-up corrections, then the shared substitutions
  function changesOf(side) {
    var out = {}, mine = own().xi, subs = (shared().subs || {})[side] || {}, over = (mine && mine[side]) || {};
    Object.keys(over).forEach(function (i) { if (over[i]) out[i] = over[i]; });
    var now = baseSlots(side).slice();
    Object.keys(out).forEach(function (i) { now[i] = out[i]; });
    Object.keys(subs).filter(function (i) { return subs[i]; }).sort(function (a, b) { return (subs[a].minute || 0) - (subs[b].minute || 0); }).forEach(function (stored) {
      var e = subs[stored], k = stored;
      if (e.off) {   // where the man who went off stands in this user's eleven (the saved position if he is not found)
        for (var i = 0; i < now.length; i++) {
          if (now[i] && (e.off.apiId != null ? now[i].apiId === e.off.apiId : norm(now[i].name) === norm(e.off.name))) { k = String(i); break; }
        }
      }
      var copy = {};
      Object.keys(e).forEach(function (f) { copy[f] = e[f]; });
      copy._stored = stored;
      out[k] = copy; now[k] = copy;
    });
    return out;
  }
  var xiCache = {};   // rebuilt on every render
  // the eleven before the user's changes, in the order the classic page counts them (its saved changes are by position
  // in this list): the lineup taken from the API, else predictedXI, else confirmedXI
  function baseSlots(side) {
    var t = d.teams[side], a = apiLineup(side);
    var slots = a ? a.xi : (t.predictedXI || []).length === 11 ? t.predictedXI : (t.confirmedXI || []).length === 11 ? t.confirmedXI : null;
    if (!slots) {   // no eleven in the pack: the eleven with the most minutes, so the board is not empty
      var order = { GK: 0, DEF: 1, MID: 2, ATT: 3 };
      slots = (t.squad || []).slice().sort(function (x, y) { return ((y.stats && y.stats.minutes) || 0) - ((x.stats && x.stats.minutes) || 0); }).slice(0, 11)
        .sort(function (x, y) { return (order[x.role] || 0) - (order[y.role] || 0); });
    }
    return slots;
  }
  function xiOf(side) {
    if (xiCache[side]) return xiCache[side];
    var over = changesOf(side);
    xiCache[side] = baseSlots(side).map(function (slot, i) {
      var x = entry(side, over[i] || slot);
      x.index = i; x.change = over[i] || null;
      return x;
    });
    return xiCache[side];
  }
  function benchOf(side) {
    var t = d.teams[side], a = apiLineup(side), onPitch = {};
    xiOf(side).forEach(function (x) { onPitch[keyOf(x.p)] = 1; });
    var picked = own().bench, list;
    if (picked && picked[side] && picked[side].length) {
      var sq = squadOf(side);
      list = picked[side].map(function (k) { return sq.filter(function (p) { return keyOf(p) === k; })[0]; }).filter(Boolean).map(function (p) { return entry(side, p); });
    } else {
      var subs = a && a.subs && a.subs.length ? a.subs : t.substitutes;
      list = (subs || []).length ? subs.map(function (x) { return entry(side, x); })
        : squadOf(side).filter(function (p) { return p.status !== 'out' && p.status !== 'suspended'; })
          .sort(function (x, y) { return ((y.stats && y.stats.minutes) || 0) - ((x.stats && x.stats.minutes) || 0); })
          .map(function (p) { return entry(side, p); });
    }
    return list.filter(function (x) { return !onPitch[keyOf(x.p)]; }).slice(0, 12);
  }

  /* ---------- positions: same rules as the normal match page (own left at the top for the team attacking right) ---------- */
  var LAT = { LWB: -4, LB: -4, LM: -4, LW: -4, LCB: -2, LCM: -2, LF: -2, LST: -2, CB: 0, DM: 0, CM: 0, CAM: 0, ST: 0, RCB: 2, RCM: 2, RF: 2, RST: 2, RB: 4, RWB: 4, RM: 4, RW: 4 };
  function spots(xi, formation) {
    var counts = [1].concat(String(formation || '4-4-2').split('-').map(function (x) { return parseInt(x, 10) || 0; }).filter(Boolean));
    var out = new Array(xi.length), start = 0;
    counts.forEach(function (n, row) {
      var idx = []; for (var k = 0; k < n; k++) idx.push(start + k);
      if (n > 1) {
        var ranks = idx.map(function (i) { return xi[i] && LAT[String(xi[i].slot.pos || '').toUpperCase()]; });
        if (ranks.every(function (r) { return r !== undefined; })) idx.sort(function (a, b) { return ranks[a - start] - ranks[b - start] || a - b; });
        else idx.reverse();
      }
      var depth = (row + 0.5) / counts.length * 0.5;   // each line gets an equal slice of its own half
      idx.forEach(function (slot, j) { out[slot] = { d: depth, w: n === 1 ? 0.5 : (j + 0.5) / n, line: n, cols: counts.length }; });
      start += n;
    });
    return out;
  }

  /* ---------- live data + what the user noted on the normal page ---------- */
  function sideOf(teamId) { return fx && teamId === fx.homeId ? 'home' : fx && teamId === fx.awayId ? 'away' : null; }
  // Who started: the official eleven if the pack has it, else the one on screen before any change of the user's. The
  // API lists the two men of a substitution in no fixed order, so only "who was on the pitch" tells which one left.
  function starters() {
    var on = {};
    ['home', 'away'].forEach(function (s) {
      var official = d.teams[s].confirmedXI || [];
      (official.length === 11 ? official : baseSlots(s)).forEach(function (x) { if (x.apiId != null) on[x.apiId] = 1; });
    });
    return on;
  }
  // One flat list: { minute, side, kind: goal|owngoal|miss|yellow|red|sub|var, name, id, inName, inId, mine, removed }
  function events() {
    var out = [], onPitch = starters();   // live.events come in minute order, so the set follows the match
    live.events.forEach(function (e) {
      var side = sideOf(e.team_id), kind = null, ev = { minute: e.minute, extra: e.extra, side: side, name: e.player_name, id: e.player_id, removed: e.present === false, mine: false };
      if (e.type === 'Goal') kind = e.detail === 'Own Goal' ? 'owngoal' : e.detail === 'Missed Penalty' ? 'miss' : 'goal';
      else if (e.type === 'Card') kind = /red|second yellow/i.test(e.detail || '') ? 'red' : 'yellow';
      else if (e.type === 'Var') { kind = 'var'; ev.name = (e.detail || 'VAR') + (e.player_name ? ' · ' + e.player_name : ''); }
      else if (e.type === 'subst') {
        kind = 'sub';
        var off = { id: e.player_id, name: e.player_name }, on = { id: e.assist_id, name: e.assist_name };
        if (onPitch[on.id] && !onPitch[off.id]) { var t = off; off = on; on = t; }
        if (e.present !== false) { delete onPitch[off.id]; if (on.id != null) onPitch[on.id] = 1; }
        ev.name = off.name; ev.id = off.id; ev.inName = on.name; ev.inId = on.id;
      }
      if (!kind) return;
      ev.kind = kind; out.push(ev);
    });
    var mine = shared().events || {};
    Object.keys(mine).forEach(function (k) {
      var i = k.indexOf(':'), side = k.slice(0, i), ref = k.slice(i + 1);
      if (!d.teams[side]) return;
      var p = squadOf(side).map(function (x) { return entry(side, x); })
        .filter(function (x) { return ref === 'a' + x.p.apiId || ref === 'n' + x.number || ref === 's' + x.p.name; })[0];
      // the head coach (<side>:c) and the assistants (<side>:t<name>) can be booked too
      var staffName = ref === 'c' ? coachShown(side) + ' (antrenor)' : ref.charAt(0) === 't' ? nameParts(ref.slice(1)).last + ' (secund)' : null;
      (mine[k] || []).forEach(function (e) {
        out.push({ minute: e.minute, side: side, kind: e.type, name: staffName != null ? staffName : p ? p.p.name : ref.slice(1), id: staffName != null ? null : p ? p.p.apiId : null, mine: true, removed: false, key: k, eid: e.id, staff: staffName != null });
      });
    });
    ['home', 'away'].forEach(function (side) {
      var base = baseSlots(side);
      xiOf(side).forEach(function (x) {
        if (!x.change || x.change.kind !== 'sub' || !base[x.index]) return;
        var off = entry(side, base[x.index]);
        out.push({ minute: x.change.minute, side: side, kind: 'sub', name: off.p.name, id: off.p.apiId, inName: x.p.name, inId: x.p.apiId, mine: true, removed: false, index: x.index });
      });
    });
    return out.sort(function (a, b) { return (a.minute == null ? 999 : a.minute) - (b.minute == null ? 999 : b.minute) || (a.extra || 0) - (b.extra || 0); });
  }
  /* ---------- noting, in the classic page's own shapes ---------- */
  // the same keys the classic page never shares between users
  var PRIVATE = ['view', 'pname', 'discColors', 'panelOrder', 'panelWide', 'panelSlot', 'miniPitchClosed', 'miniPitchWidth', 'xi', 'bench', 'formation', 'lineup', 'confirmed', 'apiLineup', 'miniPitchPos', 'notes'];
  var LABEL ={ goal: 'Gol', owngoal: 'Autogol', yellow: 'Galben', red: 'Roșu', sub: 'Schimbare' };
  var lastMinute = '';
  function store(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } }
  // always read, change and write in one go: another tab may have written since the board was drawn
  function writeShared(change) {
    var st = shared(); change(st);
    if (!store('mc:' + slug, st)) return false;
    if (window.MC_COLLAB) window.MC_COLLAB.persist(st);
    return true;
  }
  function writeOwn(change) {
    var m = own(); change(m);
    var ok = store('mc:' + slug + ':me', m);
    if (ok && window.MC_COLLAB && window.MC_COLLAB.persistMine) window.MC_COLLAB.persistMine();   // follows the user to his other devices
    return ok;
  }
  function eventKey(side, x) { return side + ':' + (x.p.apiId != null ? 'a' + x.p.apiId : x.number != null ? 'n' + x.number : 's' + x.p.name); }
  function addNoted(side, x, type, minute) {
    var key = eventKey(side, x), id = Date.now() + '' + Math.random().toString(36).slice(2, 6), m = parseInt(minute, 10);
    var ok = writeShared(function (st) {
      st.events = st.events || {};
      (st.events[key] = st.events[key] || []).push({ id: id, type: type, minute: isNaN(m) ? null : m });
    });
    return ok ? function () { removeNoted(key, id); } : null;
  }
  function removeNoted(key, id) {
    writeShared(function (st) {
      if (!st.events || !st.events[key]) return;
      st.events[key] = st.events[key].filter(function (e) { return e.id !== id; });
      if (!st.events[key].length) delete st.events[key];
    });
  }
  // The player `incoming` takes position `index` of the eleven. A substitution is a fact of the match: shared.
  function slotNow(side, index) {
    var s = shared().subs, m = own().xi;
    return { sub: (s && s[side] && s[side][index]) || null, own: (m && m[side] && m[side][index]) || null };
  }
  function setSlot(side, index, sub, mineValue) {
    if (!sub) { var shown = changesOf(side)[index]; var subsNow = (shared().subs || {})[side] || {}; if (!subsNow[index] && shown && shown._stored !== undefined) index = shown._stored; }
    var ok = writeShared(function (st) {
      st.subs = st.subs || {}; st.subs[side] = st.subs[side] || {};
      if (sub) st.subs[side][index] = sub; else delete st.subs[side][index];
      if (!Object.keys(st.subs[side]).length) delete st.subs[side];
      if (!Object.keys(st.subs).length) delete st.subs;
    });
    return writeOwn(function (mine) {
      mine.xi = mine.xi || {}; mine.xi[side] = mine.xi[side] || {};
      if (mineValue) mine.xi[side][index] = mineValue; else delete mine.xi[side][index];
    }) && ok;
  }
  function substitute(side, index, incoming, minute) {
    var before = slotNow(side, index), base = baseSlots(side)[index], p = incoming.p, m = parseInt(minute, 10), gone = xiOf(side)[index];
    var ok = setSlot(side, index, { apiId: p.apiId != null ? p.apiId : null, number: incoming.number != null ? incoming.number : null, name: p.name, pos: base && base.pos != null ? base.pos : p.pos, minute: isNaN(m) ? null : m, kind: 'sub', off: gone ? { apiId: gone.p.apiId != null ? gone.p.apiId : null, name: gone.p.name } : null }, null);
    return ok ? function () { setSlot(side, index, before.sub, before.own); } : null;
  }
  function toast(text, undo) {
    var old = board.querySelector('.toast'); if (old) old.remove();
    var t = el('div', { class: 'toast', role: 'status' }, [el('span', { text: text }),
      undo ? el('button', { text: 'Anulează', onclick: function () { undo(); t.remove(); render(); } }) : null,
      el('button', { text: '✕', title: 'Închide', onclick: function () { t.remove(); } })]);
    board.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.remove(); }, 8000);
  }
  // after any note: close the panel, draw the board again, say what was done and offer to take it back
  function done(text, undo) {
    closeDrawer(); render();
    if (undo) toast('Notat: ' + text, undo); else toast('Nu am putut salva (spațiul de stocare al browserului).');
  }
  function liveMinute() { var f = live.fx; return f && !f.finished && /^(1H|2H|ET)$/.test(f.status) && f.elapsed != null ? String(f.elapsed + (f.extra || 0)) : lastMinute; }
  // The buttons at the top of a player's panel. x: the entry on the pitch (x.index set) or on the bench.
  function recorder(side, x) {
    var onPitch = x.index != null, name = x.renamed || callName(side, x.p, x.number);
    var minute = el('input', { type: 'number', min: '0', max: '130', inputmode: 'numeric', placeholder: 'min', 'aria-label': 'Minutul' });
    minute.value = liveMinute();
    var keep = function () { lastMinute = minute.value; };
    var what = function () { return (minute.value ? minute.value + "' " : ''); };
    var buttons = (onPitch ? ['goal', 'owngoal', 'yellow', 'red'] : ['yellow', 'red']).map(function (type) {
      return el('button', { class: 'act ' + type, text: ICON[type] + ' ' + LABEL[type], onclick: function () { keep(); done(what() + LABEL[type] + ' — ' + name, addNoted(side, x, type, minute.value)); } });
    });
    var others = onPitch ? benchOf(side) : xiOf(side);
    var picks = others.map(function (o) {
      var label = (o.number != null ? o.number + ' ' : '') + (o.renamed || callName(side, o.p, o.number));
      return el('button', { class: 'pick-player', text: label, onclick: function () {
        keep();
        var index = onPitch ? x.index : o.index, incoming = onPitch ? o : x;
        var text = what() + 'Schimbare — intră ' + (onPitch ? label : name) + ', iese ' + (onPitch ? name : label);
        done(text, substitute(side, index, incoming, minute.value));
      } });
    });
    var noted = events().filter(function (e) {
      return e.mine && e.side === side && (e.kind === 'sub' ? (onPitch && e.index === x.index) : e.key === eventKey(side, x));
    }).map(function (e) {
      return el('div', { class: 'noted' }, [el('span', { text: minuteText(e) + ' ' + ICON[e.kind] + ' ' + (e.kind === 'sub' ? 'intrat în locul lui ' + shortOf(e.id, e.name) : LABEL[e.kind]) }),
        el('button', { text: '✕', title: 'Șterge', onclick: function () { if (e.kind === 'sub') setSlot(side, e.index, null, null); else removeNoted(e.key, e.eid); closeDrawer(); render(); toast('Șters: ' + (LABEL[e.kind] || e.kind) + ' — ' + name); } })]);
    });
    return el('section', { class: 'recorder' }, [
      el('h3', { text: 'Notează' }),
      el('div', { class: 'rec-row' }, [el('label', {}, ['Minutul ', minute])].concat(buttons)),
      el('div', { class: 'rec-sub' }, [el('span', { text: onPitch ? '🔄 Schimbare în meci (se vede la toți) — iese, intră în locul lui:' : '🔄 Schimbare în meci (se vede la toți) — intră în locul lui:' }), el('div', { class: 'rec-picks' }, picks.length ? picks : [el('span', { class: 'dim', text: 'Niciun jucător disponibil.' })])]),
      noted.length ? el('div', { class: 'rec-noted' }, noted) : null
    ]);
  }

  /* ---------- changing the team: eleven, places, formation, bench, numbers, names (as on the classic page) ----------
     A correction of the eleven, the formation, the bench and a displayed name belong to this device (mc:<slug>:me);
     shirt numbers, the captain, players added by hand and substitutions are shared (mc:<slug>). */
  var FORMATIONS = ['3-4-3', '3-5-2', '4-1-4-1', '4-2-3-1', '4-3-3', '4-4-2', '4-5-1', '5-3-2', '5-4-1'];
  var ROLES = [['GK', 'Portari'], ['DEF', 'Fundași'], ['MID', 'Mijlocași'], ['ATT', 'Atacanți']];
  function copyOf(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function samePlayer(a, b) { if (!a || !b) return false; if (a.apiId != null && b.apiId != null) return a.apiId === b.apiId; return norm(a.name) === norm(b.name); }
  function labelOf(side, x) { return (x.number != null ? x.number + ' ' : '') + (x.renamed || callName(side, x.p, x.number)); }
  function squadName(side, slot) { return labelOf(side, entry(side, slot)); }
  // the eleven with this device's corrections but without the match substitutions: the substitutions follow the man who
  // went off, so changing places is done here
  function underlying(side) {
    var mine = own().xi, over = (mine && mine[side]) || {};
    return baseSlots(side).map(function (s, i) { return over[i] || s; });
  }
  function setPart(m, name, side, value) {
    m[name] = m[name] || {};
    if (value === undefined || value === null || (typeof value === 'object' && !Object.keys(value).length)) delete m[name][side]; else m[name][side] = value;
    if (!Object.keys(m[name]).length) delete m[name];
  }
  function snapshot(side) { var m = own(), s = shared(); return { xi: copyOf((m.xi || {})[side]), bench: copyOf((m.bench || {})[side]), formation: (m.formation || {})[side], subs: copyOf((s.subs || {})[side]) }; }
  function restore(side, snap, withSubs) {
    writeOwn(function (m) { setPart(m, 'xi', side, snap.xi); setPart(m, 'bench', side, snap.bench); setPart(m, 'formation', side, snap.formation); });
    if (withSubs) writeShared(function (st) { setPart(st, 'subs', side, snap.subs); });
  }
  // after a change of the team: draw again (an open panel is rebuilt by the caller) and offer to take it back
  function applied(text, side, snap, withSubs, reopen) {
    closeDrawer(); render();
    if (reopen) reopen();
    toast(text, function () { restore(side, snap, withSubs); if (reopen) setTimeout(reopen, 0); });
  }
  // a man of the underlying eleven put on position i; the base player on his own position needs no correction
  function put(over, base, i, man) {
    if (samePlayer(man, base[i]) && man.kind !== 'sub') { delete over[i]; return; }
    over[i] = { apiId: man.apiId != null ? man.apiId : null, number: man.number != null ? man.number : null, name: man.name, pos: base[i] && base[i].pos != null ? base[i].pos : man.pos,
      minute: man.kind === 'sub' ? man.minute : null, kind: man.kind === 'sub' ? 'sub' : 'xi' };
  }
  function swapPlaces(side, i, j, reopen) {
    var snap = snapshot(side), base = baseSlots(side), now = underlying(side), shown = xiOf(side);
    var text = 'Schimb de locuri: ' + labelOf(side, shown[i]) + ' ↔ ' + labelOf(side, shown[j]) + ' (doar la tine)';
    var ok = writeOwn(function (m) { var over = (m.xi || {})[side] || {}; put(over, base, i, now[j]); put(over, base, j, now[i]); setPart(m, 'xi', side, over); });
    if (!ok) { toast('Nu am putut salva.'); return; }
    applied(text, side, snap, false, reopen);
  }
  // a correction of the eleven: `incoming` actually starts on position i
  function replaceStarter(side, i, incoming, reopen) {
    var shown = xiOf(side)[i], sub = shown.change && shown.change.kind === 'sub' ? shown.change : null;
    if (sub && !window.confirm('Pe acest post e notată o schimbare' + (sub.minute != null ? ' (min. ' + sub.minute + ')' : '') + '. Corectarea primului 11 o șterge pentru toți. Continui?')) return;
    var snap = snapshot(side), base = baseSlots(side), p = incoming.p;
    var inKey = keyOf(p), outKey = keyOf(shown.p), benchBefore = benchOf(side).map(function (x) { return keyOf(x.p); });
    var text = 'Primul 11 corectat: ' + labelOf(side, incoming) + ' în locul lui ' + labelOf(side, shown) + ' (doar la tine)';
    if (sub) writeShared(function (st) { var s = (st.subs || {})[side] || {}; delete s[sub._stored !== undefined ? sub._stored : i]; setPart(st, 'subs', side, s); });
    var ok = writeOwn(function (m) {
      var over = (m.xi || {})[side] || {};
      put(over, base, i, { apiId: p.apiId, number: incoming.number, name: p.name, pos: p.pos });
      setPart(m, 'xi', side, over);
    });
    if (!ok) { toast('Nu am putut salva.'); return; }
    // the man who does not start after all takes the other one's place on the bench
    xiCache = {};
    if (benchBefore.indexOf(inKey) >= 0 && !benchOf(side).some(function (x) { return keyOf(x.p) === outKey; })) {
      writeOwn(function (m) { setPart(m, 'bench', side, benchBefore.map(function (k) { return k === inKey ? outKey : k; })); });
    }
    applied(text, side, snap, !!sub, reopen);
  }
  // undo this device's correction on one position (a swap is undone on both ends)
  function revertSlot(side, i, reopen) {
    var base = baseSlots(side), now = underlying(side), at = -1;
    now.forEach(function (s, j) { if (at < 0 && j !== i && samePlayer(s, base[i])) at = j; });
    if (at >= 0) { swapPlaces(side, i, at, reopen); return; }
    var snap = snapshot(side);
    writeOwn(function (m) { var over = (m.xi || {})[side] || {}; delete over[i]; setPart(m, 'xi', side, over); });
    applied('Revenit la ' + squadName(side, base[i]), side, snap, false, reopen);
  }
  function setFormation(side, value, reopen) {
    var snap = snapshot(side), base = packFormation(side);
    writeOwn(function (m) { setPart(m, 'formation', side, value === base ? undefined : value); });
    applied('Sistem ' + value + ' (doar la tine)', side, snap, false, reopen);
  }
  function setBench(side, keys, reopen) {
    var snap = snapshot(side);
    writeOwn(function (m) { setPart(m, 'bench', side, keys && keys.length ? keys : undefined); });
    applied(keys && keys.length ? 'Banca salvată (doar la tine)' : 'Banca automată', side, snap, false, reopen);
  }
  // everything this device changed in the team; match substitutions stay, they are history
  function resetTeam(side, reopen) {
    var snap = snapshot(side);
    writeOwn(function (m) {
      var over = (m.xi || {})[side] || {};
      Object.keys(over).forEach(function (i) { if (over[i] && over[i].kind !== 'sub') delete over[i]; });
      setPart(m, 'xi', side, over); setPart(m, 'bench', side, undefined); setPart(m, 'formation', side, undefined);
    });
    applied('Modificările tale de echipă au fost anulate', side, snap, false, reopen);
  }
  function teamChanged(side) { var m = own(); return changedByUser(side) || !!((m.formation || {})[side]) || !!(((m.bench || {})[side] || []).length); }
  // who may start instead of somebody: not on the pitch, and not a man who has already gone off in a substitution
  function outsiders(side) {
    var used = {};
    xiOf(side).forEach(function (x) { used[keyOf(x.p)] = 1; });
    underlying(side).forEach(function (s) { used[keyOf(findPlayer(side, s))] = 1; });
    return squadOf(side).filter(function (p) { return !used[keyOf(p)]; }).map(function (p) { return entry(side, p); });
  }
  function pickList(side, entries, onPick) {
    if (!entries.length) return el('p', { class: 'dim', text: 'Niciun jucător disponibil.' });
    return el('div', { class: 'pick-groups' }, ROLES.map(function (r) {
      var group = entries.filter(function (x) { return (x.p.role || 'MID') === r[0]; });
      if (!group.length) return null;
      return el('div', { class: 'pick-group' }, [el('span', { class: 'pick-role', text: r[1] }), el('div', { class: 'rec-picks' }, group.map(function (x) {
        var bad = x.p.status && x.p.status !== 'available';
        return el('button', { class: 'pick-player' + (bad ? ' doubt' : ''), title: bad ? x.p.statusNote || x.p.status : null, text: labelOf(side, x) + (bad ? ' ⚠' : ''), onclick: function () { onPick(x); } });
      }))]);
    }));
  }
  function folded(title, kids, open) { return el('details', { class: 'fold', open: open ? '' : null }, [el('summary', { text: title })].concat(kids)); }

  // shirt number (shared, like on the classic page: the notes of a man without an id are filed under his number)
  function setNumber(side, x, n) {
    var p = x.p, oldKey = keyOf(p), newKey = p.apiId != null ? oldKey : n != null ? 'n' + n : 's' + p.name;
    var ok = writeShared(function (st) {
      st.pnum = st.pnum || {}; var map = st.pnum[side] || {};
      var first = fullSquad(side).filter(function (q) { return q.name === p.name; })[0] || p;
      if (n === (first.number != null ? first.number : null)) delete map[p.name]; else map[p.name] = n;
      setPart(st, 'pnum', side, map);
      if (oldKey !== newKey) {
        if (st.captain && st.captain[side] === oldKey) st.captain[side] = newKey;
        var from = side + ':' + oldKey, to = side + ':' + newKey;
        if (st.events && st.events[from]) { st.events[to] = (st.events[to] || []).concat(st.events[from]); delete st.events[from]; }
      }
    });
    if (oldKey !== newKey) writeOwn(function (m) {
      if (m.bench && m.bench[side]) m.bench[side] = m.bench[side].map(function (k) { return k === oldKey ? newKey : k; });
      if (m.pname && m.pname[side] && m.pname[side][oldKey] !== undefined) { m.pname[side][newKey] = m.pname[side][oldKey]; delete m.pname[side][oldKey]; }
    });
    return ok;
  }
  function setShownName(side, x, name) {
    var k = keyOf(x.p);
    return writeOwn(function (m) {
      var map = (m.pname || {})[side] || {};
      if (!name || name === x.p.name) delete map[k]; else map[k] = name;
      setPart(m, 'pname', side, map);
    });
  }
  function setCoachName(side, name) {
    return writeOwn(function (m) {
      var map = (m.pname || {})[side] || {};
      if (!name) delete map['@coach']; else map['@coach'] = name;
      setPart(m, 'pname', side, map);
    });
  }
  function isCaptain(side, p) { var c = shared().captain; return !!(c && c[side] === keyOf(p)); }
  function toggleCaptain(side, p) {
    return writeShared(function (st) { var k = keyOf(p); setPart(st, 'captain', side, st.captain && st.captain[side] === k ? undefined : k); });
  }
  function again(side, p, index) {       // open the same man's panel on the redrawn board
    render();
    var list = index != null ? xiOf(side) : benchOf(side);
    var x = list.filter(function (y) { return keyOf(y.p) === keyOf(p); })[0] || xiOf(side).filter(function (y) { return keyOf(y.p) === keyOf(p); })[0];
    closeDrawer();
    if (x) openPlayer(side, x);
  }
  function details(side, x) {
    var num0 = el('input', { type: 'number', min: '1', max: '99', value: x.number != null ? x.number : '', 'aria-label': 'Număr' });
    var name = el('input', { type: 'text', value: x.renamed || x.p.name, 'aria-label': 'Nume afișat' });
    var captain = isCaptain(side, x.p);
    return folded('Număr, nume, căpitan', [
      el('div', { class: 'rec-row' }, [el('label', {}, ['Număr ', num0]), el('button', { class: 'act', text: 'Salvează numărul', onclick: function () {
        var n = num0.value.trim() === '' ? null : parseInt(num0.value, 10);
        setNumber(side, x, n); again(side, x.p, x.index); toast('Număr salvat pentru toți.');
      } })]),
      el('div', { class: 'rec-row' }, [el('label', { class: 'grow' }, ['Nume afișat ', name]), el('button', { class: 'act', text: 'Salvează numele', onclick: function () {
        setShownName(side, x, name.value.trim()); again(side, x.p, x.index); toast('Nume salvat (doar la tine).');
      } }), x.renamed ? el('button', { class: 'act', text: '↺ ' + x.p.name, onclick: function () { setShownName(side, x, ''); again(side, x.p, x.index); } }) : null]),
      el('div', { class: 'rec-row' }, [el('button', { class: 'act' + (captain ? ' on' : ''), text: captain ? '✓ Căpitan (apasă ca să scoți)' : 'Fă-l căpitan', onclick: function () { toggleCaptain(side, x.p); again(side, x.p, x.index); } })])
    ]);
  }
  // in a player's panel: put him in or out of the starting eleven, or move him
  function lineupSection(side, x) {
    var onPitch = x.index != null, kids = [];
    if (onPitch) {
      var base = baseSlots(side)[x.index];
      if (x.change && x.change.kind !== 'sub') kids.push(el('div', { class: 'rec-row' }, [el('button', { class: 'act', text: '↺ Revino la ' + squadName(side, base), onclick: function () { revertSlot(side, x.index); } })]));
      kids.push(folded('Înlocuiește-l în primul 11', [pickList(side, outsiders(side), function (o) { replaceStarter(side, x.index, o); })]));
      kids.push(folded('Schimbă locul cu un coechipier', [el('div', { class: 'rec-picks' }, xiOf(side).filter(function (o) { return o.index !== x.index; }).map(function (o) {
        return el('button', { class: 'pick-player', text: labelOf(side, o) + (has(o.slot.pos) ? ' · ' + o.slot.pos : ''), onclick: function () { swapPlaces(side, x.index, o.index); } });
      }))]));
    } else if (underlying(side).some(function (s) { return samePlayer(findPlayer(side, s), x.p); })) {
      kids.push(el('p', { class: 'dim', text: 'A ieșit printr-o schimbare notată.' }));
    } else {
      kids.push(folded('Pune-l titular în locul lui', [el('div', { class: 'rec-picks' }, xiOf(side).map(function (o) {
        return el('button', { class: 'pick-player', text: labelOf(side, o), onclick: function () { replaceStarter(side, o.index, x); } });
      }))]));
    }
    return el('section', { class: 'recorder team-edit' }, [
      el('h3', { text: 'Primul 11' }),
      el('p', { class: 'hint', text: 'Corecturi ale echipei de start: se văd doar la tine. Pentru o schimbare din timpul meciului folosește „Notează”.' })
    ].concat(kids, [details(side, x)]));
  }

  // the whole team in one panel
  function openTeam(side, openSlot) {
    var t = d.teams[side], xi = xiOf(side), reopen = function () { openTeam(side); };
    var formation = el('select', { 'aria-label': 'Sistem de joc', onchange: function () { setFormation(side, formation.value, reopen); } },
      (FORMATIONS.indexOf(formationOf(side)) < 0 ? [formationOf(side)].concat(FORMATIONS) : FORMATIONS).map(function (f) { return el('option', { value: f, text: f }); }));
    formation.value = formationOf(side);
    var rows = xi.map(function (x) {
      var open = openSlot && openSlot.i === x.index ? openSlot.what : null;
      var sub = x.change && x.change.kind === 'sub';
      var toggle = function (what) { return function () { openTeam(side, open === what ? null : { i: x.index, what: what }); }; };
      return el('div', { class: 'xi-row' + (open ? ' open' : '') }, [
        el('div', { class: 'xi-line' }, [
          el('b', { text: x.number != null ? x.number : '·' }),
          el('span', { class: 'nm', text: x.renamed || callName(side, x.p, x.number) }),
          el('span', { class: 'pos', text: x.slot.pos || x.p.role || '' }),
          x.change ? el('em', { text: sub ? 'intrat ' + (x.change.minute != null ? x.change.minute + "'" : '') : 'corectat' }) : null,
          x.change && !sub ? el('button', { title: 'Revino la jucătorul din pachet', text: '↺', onclick: function () { revertSlot(side, x.index, reopen); } }) : null,
          el('button', { class: open === 'in' ? 'on' : null, text: 'Înlocuiește', onclick: toggle('in') }),
          el('button', { class: open === 'move' ? 'on' : null, text: 'Mută', onclick: toggle('move') })
        ]),
        open === 'in' ? pickList(side, outsiders(side), function (o) { replaceStarter(side, x.index, o, reopen); }) : null,
        open === 'move' ? el('div', { class: 'rec-picks' }, xi.filter(function (o) { return o.index !== x.index; }).map(function (o) {
          return el('button', { class: 'pick-player', text: '↔ ' + labelOf(side, o) + (has(o.slot.pos) ? ' · ' + o.slot.pos : ''), onclick: function () { swapPlaces(side, x.index, o.index, reopen); } });
        })) : null
      ]);
    });
    // the bench: everyone not on the pitch, those shown on it marked
    var onPitch = {}; xi.forEach(function (x) { onPitch[keyOf(x.p)] = 1; });
    var candidates = squadOf(side).filter(function (p) { return !onPitch[keyOf(p)]; });
    var picked = (own().bench || {})[side], chosen = {};
    (picked && picked.length ? picked : benchOf(side).map(function (x) { return keyOf(x.p); })).forEach(function (k) { chosen[k] = true; });
    var count = el('span', { class: 'dim' });
    var recount = function () { var n = candidates.filter(function (p) { return chosen[keyOf(p)]; }).length; count.textContent = n + ' aleși' + (n > 12 ? ' · pe ecranul cu carduri apar primii 12' : ''); };
    var benchPicks = el('div', { class: 'pick-groups' }, ROLES.map(function (r) {
      var group = candidates.filter(function (p) { return (p.role || 'MID') === r[0]; });
      if (!group.length) return null;
      return el('div', { class: 'pick-group' }, [el('span', { class: 'pick-role', text: r[1] }), el('div', { class: 'rec-picks' }, group.map(function (p) {
        var k = keyOf(p);
        var b = el('button', { class: 'pick-player bench-pick' + (chosen[k] ? ' on' : ''), 'aria-pressed': chosen[k] ? 'true' : 'false', text: labelOf(side, entry(side, p)), onclick: function () {
          chosen[k] = !chosen[k]; b.classList.toggle('on', chosen[k]); b.setAttribute('aria-pressed', chosen[k] ? 'true' : 'false'); recount();
        } });
        return b;
      }))]);
    }));
    recount();
    // a player the pack does not have
    var addNum = el('input', { type: 'number', min: '1', max: '99', placeholder: 'nr.', 'aria-label': 'Număr' });
    var addName = el('input', { type: 'text', placeholder: 'Nume și prenume', 'aria-label': 'Nume' });
    var addRole = el('select', { 'aria-label': 'Post' }, [['GK', 'Portar'], ['DEF', 'Fundaș'], ['MID', 'Mijlocaș'], ['ATT', 'Atacant']].map(function (r) { return el('option', { value: r[0], text: r[1] }); }));
    addRole.value = 'MID';
    var add = el('button', { class: 'act', text: 'Adaugă în lot', onclick: function () {
      var name = addName.value.trim();
      if (!name) { addName.focus(); return; }
      var player = { number: addNum.value ? parseInt(addNum.value, 10) : null, name: name, role: addRole.value, pos: null, status: 'available' };
      writeShared(function (st) { st.manualSquad = st.manualSquad || {}; (st.manualSquad[side] = st.manualSquad[side] || []).push(player); });
      var mine = (own().bench || {})[side];
      if (mine && mine.length) writeOwn(function (m) { m.bench[side].push(keyOf(player)); });
      render(); openTeam(side); toast(name + ' adăugat în lot (se vede la toți). Îl pui titular din „Înlocuiește”.');
    } });
    var scrolled = board.querySelector('.drawer-body.team'), at = scrolled ? scrolled.scrollTop : 0;
    drawer('Echipa — ' + t.name, 'Modificările primului 11, ale sistemului și ale băncii se văd doar la tine. Poți și trage un card peste altul sau o rezervă peste un titular.', [
      teamChanged(side) ? el('div', { class: 'rec-row' }, [el('button', { class: 'act', text: '↺ Anulează toate modificările mele', onclick: function () { resetTeam(side, reopen); } })]) : null,
      el('section', {}, [el('h3', { text: 'Sistem de joc' }), formation]),
      el('section', {}, [el('h3', { text: 'Primul 11' })].concat(rows)),
      el('section', {}, [el('h3', { text: 'Banca de rezerve' }), benchPicks, el('div', { class: 'rec-row' }, [
        el('button', { class: 'act', text: 'Salvează banca', onclick: function () { setBench(side, candidates.map(keyOf).filter(function (k) { return chosen[k]; }), reopen); } }),
        picked && picked.length ? el('button', { class: 'act', text: 'Banca automată', onclick: function () { setBench(side, null, reopen); } }) : null,
        count
      ])]),
      el('section', {}, [el('h3', { text: 'Jucător care lipsește' }), el('div', { class: 'rec-row' }, [addNum, addName, addRole, add])])
    ], color(side));
    var body = board.querySelector('.drawer-body'); if (body) { body.classList.add('team'); body.scrollTop = at; }
  }

  /* ---------- drag a card onto another (places), or a substitute and a starter onto each other ---------- */
  function targetAt(e, from) {
    var n = document.elementFromPoint(e.clientX, e.clientY);
    n = n && n.closest ? n.closest('[data-side]') : null;
    if (!n || n.getAttribute('data-side') !== from.side) return null;
    var index = n.getAttribute('data-index');
    if (from.index != null) return index != null && Number(index) === from.index ? null : n;     // a starter: onto a starter or a substitute
    return index != null ? n : null;                                                              // a substitute: onto a starter only
  }
  function dropped(from, target) {
    var side = from.side, index = target.getAttribute('data-index');
    if (from.index != null && index != null) { swapPlaces(side, from.index, Number(index)); return; }
    var slot = from.index != null ? from.index : Number(index);
    var key = from.index != null ? target.getAttribute('data-key') : from.key;
    var incoming = benchOf(side).filter(function (x) { return keyOf(x.p) === key; })[0];
    if (!incoming) return;
    var out = xiOf(side)[slot];
    var minute = el('input', { type: 'number', min: '0', max: '130', inputmode: 'numeric', placeholder: 'min', 'aria-label': 'Minutul' });
    minute.value = liveMinute();
    drawer(labelOf(side, incoming) + ' în locul lui ' + labelOf(side, out), 'Ce fel de modificare este?', [
      el('section', { class: 'recorder' }, [el('h3', { text: 'Schimbare în meci' }), el('p', { class: 'hint', text: 'Intră în joc acum. Se vede la toți.' }),
        el('div', { class: 'rec-row' }, [el('label', {}, ['Minutul ', minute]), el('button', { class: 'act', text: '🔄 Notează schimbarea', onclick: function () {
          lastMinute = minute.value;
          done((minute.value ? minute.value + "' " : '') + 'Schimbare — intră ' + labelOf(side, incoming) + ', iese ' + labelOf(side, out), substitute(side, slot, incoming, minute.value));
        } })])]),
      underlying(side).some(function (s) { return samePlayer(findPlayer(side, s), incoming.p); }) ? null :
      el('section', { class: 'recorder' }, [el('h3', { text: 'Corectare a primului 11' }), el('p', { class: 'hint', text: 'El este de fapt titular. Se vede doar la tine.' }),
        el('div', { class: 'rec-row' }, [el('button', { class: 'act', text: '✎ Pune-l titular', onclick: function () { replaceStarter(side, slot, incoming); } })])])
    ], color(side));
  }
  function draggable(node, from, label) {
    node.addEventListener('dragstart', function (e) { e.preventDefault(); });
    node.addEventListener('pointerdown', function (e) {
      if (e.button > 0 || (e.pointerType === 'touch' && zoom !== 1)) return;     // zoomed in, a finger scrolls the board
      var sx = e.clientX, sy = e.clientY, ghost = null, over = null;
      function move(ev) {
        if (!ghost) {
          if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 8) return;
          ghost = el('div', { class: 'ghost', style: '--team:' + color(from.side) + ';--ink:' + ink(color(from.side)), text: label });
          board.appendChild(ghost); hidePop(); node.classList.add('lifted');
        }
        var b = board.getBoundingClientRect();
        ghost.style.left = (ev.clientX - b.left) / scale + 'px';
        ghost.style.top = (ev.clientY - b.top) / scale + 'px';
        var t = targetAt(ev, from);
        if (t !== over) { if (over) over.classList.remove('drop'); if (t) t.classList.add('drop'); over = t; }
      }
      function end(ev) {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
        if (!ghost) return;
        ghost.remove(); node.classList.remove('lifted'); if (over) over.classList.remove('drop');
        node._dragged = true; setTimeout(function () { node._dragged = false; }, 350);      // the click that follows a drag is not a click
        if (ev.type === 'pointerup' && over) dropped(from, over);
      }
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    });
    return node;
  }

  var ICON = { goal: '⚽', owngoal: '⚽', miss: '❌', yellow: '🟨', red: '🟥', sub: '🔄', 'var': '📺' };
  function minuteText(e) { return e.minute == null ? '—' : e.minute + (e.extra ? '+' + e.extra : '') + "'"; }
  var STATUS = { NS: 'Neînceput', '1H': 'Repriza 1', HT: 'Pauză', '2H': 'Repriza 2', ET: 'Prelungiri', BT: 'Pauză', P: 'Penalty-uri', FT: 'Final', AET: 'Final (prel.)', PEN: 'Final (pen.)', SUSP: 'Suspendat', INT: 'Întrerupt', PST: 'Amânat' };
  function clockText() {
    var f = live.fx;
    if (!f) return fx && fx.ko ? 'Start ' + fx.ko : 'Neînceput';
    var s = STATUS[f.status] || f.status || '';
    return /^(1H|2H|ET)$/.test(f.status) && f.elapsed != null ? f.elapsed + (f.extra ? '+' + f.extra : '') + "' · " + s : s;
  }

  /* ---------- drawer (details) and hover popover ---------- */
  function closeDrawer() { var x = board.querySelector('.drawer-back'); if (x) x.remove(); }
  function drawer(title, sub, kids, accent) {
    closeDrawer(); hidePop();
    var back = el('div', { class: 'drawer-back', onclick: function (e) { if (e.target === back) closeDrawer(); } }, [
      el('aside', { class: 'drawer', style: accent ? '--accent:' + accent : null }, [
        el('header', {}, [el('div', {}, [el('h2', { text: title }), sub ? el('p', { text: sub }) : null]), el('button', { class: 'x', text: '✕', onclick: closeDrawer })]),
        el('div', { class: 'drawer-body' }, kids)
      ])
    ]);
    board.appendChild(back);
  }
  function list(items) { var l = (items || []).filter(has); return l.length ? el('ul', {}, l.map(function (x) { return el('li', { text: x }); })) : el('p', { class: 'dim', text: 'Nimic în pachet.' }); }
  function section(title, node) { return el('section', {}, [el('h3', { text: title }), node]); }
  function table(head, rows) {
    return el('table', {}, [el('tr', {}, head.map(function (h) { return el('th', { text: h }); }))].concat(rows.map(function (r) {
      return el('tr', { class: r.cls || null }, (r.cells || r).map(function (c) { return el('td', { text: c == null ? '' : String(c) }); }));
    })));
  }
  function twoTeams(fn) { return el('div', { class: 'two' }, ['home', 'away'].map(function (s) { return el('div', {}, [el('h4', { text: d.teams[s].name }), fn(d.teams[s], s)]); })); }

  // The player's last matches (from the team's form guide): started / came on, goals, cards
  function recentRows(side, p) {
    var guide = (d.teams[side].form && d.teams[side].form.recent) || [], me = norm(p.name).split(' ');
    function same(n) { var x = norm(n).split(' '); return !!x[0] && x[x.length - 1] === me[me.length - 1] && x[0].charAt(0) === me[0].charAt(0); }
    return guide.map(function (r) {
      var xi = (r.lineups && r.lineups.us) || [], row = { r: r, started: xi.some(function (x) { return same(x.name); }), on: null, goals: 0, yellow: 0, red: 0 };
      (r.events || []).forEach(function (e) {
        if (e.side !== 'us') return;
        if (e.type === 'sub') { if (same(e.playerIn)) row.on = e.minute; }
        else if (same(e.player)) { if (e.type === 'goal') row.goals++; if (e.type === 'yellow') row.yellow++; if (e.type === 'red') row.red++; }
      });
      return row;
    });
  }
  function hidePop() { var x = board.querySelector('.pop'); if (x) x.remove(); }
  function showPop(anchor, side, p, what) {
    hidePop();
    var label = what === 'goals' ? 'Goluri' : 'Cartonașe galbene';
    var total = p.stats ? p.stats[what === 'goals' ? 'goals' : 'yellow'] : null;
    var rows = recentRows(side, p).filter(function (x) { return what === 'goals' ? x.goals : x.yellow; });
    var pop = el('div', { class: 'pop' }, [
      el('strong', { text: p.name }),
      el('div', { class: 'pop-head' }, [el('b', { text: label }), el('span', { text: num(total) + ' în acest sezon' })])
    ].concat(rows.length ? rows.map(function (x) {
      var n = what === 'goals' ? x.goals : x.yellow;
      return el('div', { class: 'pop-row' }, [
        el('span', { text: String(x.r.date || '').slice(8, 10) + '.' + String(x.r.date || '').slice(5, 7) + (x.r.homeAway === 'A' ? ' @ ' : ' vs ') + (x.r.opp || '') }),
        el('span', { text: (n > 1 ? '×' + n + '  ' : '') + (x.r.result || '') + ' ' + (x.r.score || '') })
      ]);
    }) : [el('div', { class: 'dim', text: 'Niciunul în ultimele meciuri din pachet.' })]));
    board.appendChild(pop);
    var b = board.getBoundingClientRect(), a = anchor.getBoundingClientRect();
    var x = (a.right - b.left) / scale + 8, y = (a.top - b.top) / scale - 20;
    if (x + 330 > W) x = (a.left - b.left) / scale - 338;
    pop.style.left = Math.max(4, x) + 'px';
    pop.style.top = Math.max(4, Math.min(y, H - pop.offsetHeight - 6)) + 'px';
  }

  function loanText(p) {
    var since = p.loan.since ? ' (din ' + String(p.loan.since).split('-').reverse().join('.') + ')' : '';
    return (p.loan.from ? 'Împrumutat de la ' + p.loan.from : 'Jucător împrumutat') + since;
  }
  /* ---------- what to say about a player: one line at a time, marked as on the classic page ("De spus") ----------
     mine.talk[hash(text)] = { t: text, s: 1 to say | 2 said }, the same key the classic page computes. */
  var TALK_ICON = ['☆', '★', '✓'];
  var sayPaint = {};                   // 'home:<key>' -> redraws that card's line
  var sayAt = {};                      // 'home:<key>' -> which of the open lines is shown (› moves on)
  function talkKey(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function talkState(text) { var t = own().talk, e = t && t[talkKey(text)]; return e ? e.s : 0; }
  function setTalk(text, state) {
    return writeOwn(function (m) {
      m.talk = m.talk || {};
      if (state) m.talk[talkKey(text)] = { t: text, s: state }; else delete m.talk[talkKey(text)];
      if (!Object.keys(m.talk).length) delete m.talk;
    });
  }
  function shownText(text) { return String(text).replace(/\s*\[\d+\]/g, ''); }   // without the source marks "[2]"
  function ownNotes(side, p) { return (((own().notes || {})['player:' + side + ':' + keyOf(p)]) || []).map(function (n) { return n.text; }).filter(has); }
  // every line about this player, in the order they are offered; said ones are left out of `open`, starred ones lead
  function sayLines(side, p) {
    var pool = [], seen = {};
    function add(text, from) { if (has(text) && !seen[text]) { seen[text] = 1; pool.push({ text: text, from: from }); } }
    ownNotes(side, p).forEach(function (t) { add(t, 'note'); });
    add(p.linkLine, 'link');
    // "born on ... in ..." repeats the age row above, so it is offered after the other facts
    var born = function (t) { return /născut/i.test(String(t).slice(0, 90)); };
    var facts = (p.funfacts || []).concat([p.funfact]).filter(has);
    facts.filter(function (t) { return !born(t); }).concat(facts.filter(born)).forEach(function (t) { add(t, 'fact'); });
    var open = pool.filter(function (l) { return talkState(l.text) !== 2; });
    open = open.filter(function (l) { return talkState(l.text) === 1; }).concat(open.filter(function (l) { return talkState(l.text) !== 1; }));
    return { all: pool.length, open: open };
  }
  // shrink a long line until it fits its card; one that still does not is faded and opens in full on hover
  function fitSay(card) {
    var say = card.querySelector('.say');
    if (!say) return;
    card.classList.add('measuring');
    card.classList.remove('more');
    for (var size = 12.5; size >= 10; size -= 0.5) {
      say.style.fontSize = size + 'px';
      if (say.scrollHeight <= say.clientHeight + 1) break;
    }
    if (say.scrollHeight > say.clientHeight + 1) card.classList.add('more');
    card.classList.remove('measuring');
  }
  function fitAll() { [].forEach.call(board.querySelectorAll('.card'), fitSay); }
  // a line with its mark button, for the player's panel
  function talkList(side, p, items) {
    var l = (items || []).filter(has);
    if (!l.length) return el('p', { class: 'dim', text: 'Nimic în pachet.' });
    return el('ul', { class: 'talk-lines' }, l.map(function (text) {
      var li = el('li', {}), mark = el('button', { type: 'button', class: 'talk-mark', title: '☆ → ★ de spus → ✓ spus' });
      var paint = function () { var s = talkState(text); mark.textContent = TALK_ICON[s]; li.className = s === 2 ? 'said' : s === 1 ? 'starred' : ''; };
      mark.addEventListener('click', function () {
        setTalk(text, (talkState(text) + 1) % 3); paint();
        var k = side + ':' + keyOf(p); sayAt[k] = 0; if (sayPaint[k]) sayPaint[k]();
      });
      li.appendChild(mark); li.appendChild(el('span', { text: shownText(text) })); paint();
      return li;
    }));
  }

  function openPlayer(side, x) {
    var p = x.p, number = x.number, s = p.stats || {};
    var facts = [p.age ? p.age + ' ani' : null, p.natTeam && p.nat && p.natTeam !== p.nat ? p.natTeam + ' (cetățenie ' + p.nat + ')' : p.natTeam || p.nat, p.height ? p.height + ' cm' : null, p.weight ? p.weight + ' kg' : null, p.foot, p.birthCountry].filter(has).join(' · ');
    var rec = recentRows(side, p);
    drawer((number != null ? number + '. ' : '') + p.name, [d.teams[side].name, p.pos || p.role, facts].filter(has).join(' · '), [
      recorder(side, x),
      lineupSection(side, x),
      p.loan ? el('p', { class: 'loan-note', text: loanText(p) }) : null,
      has(p.pronunciation) ? el('p', { class: 'pron', text: 'Pronunție: ' + p.pronunciation }) : null,
      has(p.statusNote) || (p.status && p.status !== 'available') ? el('p', { class: 'warn', text: (p.status || '') + (p.statusNote ? ' — ' + p.statusNote : '') }) : null,
      ownNotes(side, p).length ? section('Notițele tale', talkList(side, p, ownNotes(side, p))) : null,
      has(p.linkLine) ? section('Cu adversarul de azi', talkList(side, p, [p.linkLine])) : null,
      section('Fapte', talkList(side, p, (p.funfacts || []).concat(has(p.funfact) ? [p.funfact] : []))),
      section('Sezon', table(['Meciuri', 'Min', 'G', 'A', '🟨', '🟥', 'Șuturi (pe poartă)', 'Pase %', 'Dueluri', 'Notă'], [[
        num(s.apps), num(s.minutes), num(s.goals), num(s.assists), num(s.yellow), s.red || 0, num(s.shotsTotal) + ' (' + num(s.shotsOn) + ')', num(s.passesAccuracy), num(s.duelsWon) + '/' + num(s.duelsTotal), num(s.rating)]])),
      rec.length ? section('Ultimele meciuri', table(['Data', 'Adversar', 'Scor', 'Rol', 'G', '🟨', '🟥'], rec.map(function (x) {
        return [String(x.r.date || '').slice(5), (x.r.homeAway === 'A' ? '@ ' : '') + (x.r.opp || ''), (x.r.score || '') + ' ' + (x.r.result || ''), x.started ? 'titular' : x.on != null ? 'intrat ' + x.on + "'" : '—', x.goals || '', x.yellow || '', x.red || ''];
      }))) : null,
      section('Carieră', list(String(p.career || '').split(' · '))),
      (p.honours || []).length ? section('Palmares (de verificat)', list(p.honours.map(function (h) { return typeof h === 'string' ? h : [h.title || h.name, h.season].filter(has).join(' · '); }))) : null
    ], color(side));
  }
  /* ---------- the bench staff: head coach and assistants, with yellow/red cards ----------
     Assistants come from the pack (teams.<side>.assistants) and from those added here (shared, st.manualStaff[side]). A
     card is the same shared event as a player's, under the key <side>:c (head coach) or <side>:t<name> (assistant). */
  function staffKey(side, who) { return side + ':' + (who == null ? 'c' : 't' + who); }
  function assistants(side) {
    var out = (d.teams[side].assistants || []).filter(function (a) { return a && has(a.name); }).map(function (a) { return { name: a.name, role: a.role, country: a.country }; });
    ((shared().manualStaff || {})[side] || []).forEach(function (a) { if (a && has(a.name)) out.push({ name: a.name, role: a.role, country: a.country, manualId: a.id }); });
    return out;
  }
  function staffCardCount(side, who) {
    var k = staffKey(side, who), list = (shared().events || {})[k] || [], c = { yellow: 0, red: 0 };
    list.forEach(function (e) { if (c[e.type] != null) c[e.type]++; });
    return c;
  }
  function staffMarkText(side) {
    var parts = [], mk = function (c) { return (c.yellow ? ICON.yellow.repeat(Math.min(c.yellow, 3)) : '') + (c.red ? ICON.red.repeat(Math.min(c.red, 2)) : ''); };
    var h = staffCardCount(side, null); if (h.yellow || h.red) parts.push(mk(h));
    assistants(side).forEach(function (a) { var c = staffCardCount(side, a.name); if (c.yellow || c.red) parts.push(mk(c) + ' ' + nameParts(a.name).last); });
    return parts.join('  ');
  }
  function addStaffCard(side, who, type, minute) {
    var key = staffKey(side, who), id = Date.now() + '' + Math.random().toString(36).slice(2, 6), m = parseInt(minute, 10);
    var ok = writeShared(function (st) { st.events = st.events || {}; (st.events[key] = st.events[key] || []).push({ id: id, type: type, minute: isNaN(m) ? null : m }); });
    return ok ? function () { removeNoted(key, id); } : null;
  }
  function staffBody(side) {
    var minute = el('input', { type: 'number', min: '0', max: '130', inputmode: 'numeric', placeholder: 'min', 'aria-label': 'Minutul' });
    minute.value = liveMinute();
    var c = d.teams[side].coach || {};
    function person(who, label, role) {
      var key = staffKey(side, who);
      var buttons = ['yellow', 'red'].map(function (type) {
        return el('button', { class: 'act ' + type, text: ICON[type] + ' ' + LABEL[type], onclick: function () {
          lastMinute = minute.value;
          done((minute.value ? minute.value + "' " : '') + LABEL[type] + ' — ' + label + ' (' + role + ')', addStaffCard(side, who, type, minute.value));
        } });
      });
      var noted = events().filter(function (e) { return e.mine && e.side === side && e.key === key; }).map(function (e) {
        return el('div', { class: 'noted' }, [el('span', { text: minuteText(e) + ' ' + ICON[e.kind] + ' ' + LABEL[e.kind] }),
          el('button', { text: '✕', title: 'Șterge', onclick: function () { removeNoted(e.key, e.eid); closeDrawer(); render(); toast('Șters: ' + LABEL[e.kind] + ' — ' + label); } })]);
      });
      return el('div', { class: 'staff-person' }, [el('div', { class: 'rec-row' }, [el('b', { class: 'grow', text: label + ' · ' + role })].concat(buttons)), noted.length ? el('div', { class: 'rec-noted' }, noted) : null]);
    }
    var rows = [];
    if (has(c.name)) rows.push(person(null, c.name, 'antrenor principal'));
    assistants(side).forEach(function (a) {
      var p = person(a.name, a.name, a.role || 'secund');
      if (a.manualId) p.firstChild.appendChild(el('button', { class: 'act', text: '✕', title: 'Scoate secundul adăugat de tine', onclick: function () {
        writeShared(function (st) { var l = ((st.manualStaff || {})[side] || []).filter(function (x) { return x.id !== a.manualId; }); st.manualStaff = st.manualStaff || {}; if (l.length) st.manualStaff[side] = l; else delete st.manualStaff[side]; if (!Object.keys(st.manualStaff).length) delete st.manualStaff; });
        closeDrawer(); render(); openCoach(side);
      } }));
      rows.push(p);
    });
    var nm = el('input', { type: 'text', placeholder: 'Nume secund' }), rl = el('input', { type: 'text', placeholder: 'Funcție (ex. antrenor secund)' });
    var add = el('button', { class: 'act', text: 'Adaugă secund', onclick: function () {
      if (!nm.value.trim()) { nm.focus(); return; }
      var a = { id: Date.now() + '' + Math.random().toString(36).slice(2, 6), name: nm.value.trim(), role: rl.value.trim() || null };
      writeShared(function (st) { st.manualStaff = st.manualStaff || {}; (st.manualStaff[side] = st.manualStaff[side] || []).push(a); });
      closeDrawer(); render(); openCoach(side);
    } });
    return el('section', { class: 'recorder' }, [
      el('h3', { text: 'Banca tehnică — cartonașe' }),
      el('div', { class: 'rec-row' }, [el('label', {}, ['Minutul ', minute])]),
      el('div', {}, rows.length ? rows : [el('p', { class: 'dim', text: 'Niciun secund în pachet — adaugă unul mai jos.' })]),
      el('p', { class: 'dim', text: 'Al doilea galben pentru același antrenor înseamnă roșu — notează-l separat.' }),
      el('div', { class: 'rec-row' }, [nm, rl, add])
    ]);
  }
  function openCoach(side) {
    var c = d.teams[side].coach || {};
    var shown = el('input', { type: 'text', value: coachShown(side), 'aria-label': 'Nume pe card' });
    var customName = !!((own().pname || {})[side] || {})['@coach'];
    drawer(c.name || 'Antrenor', [d.teams[side].name, c.age ? c.age + ' ani' : null, c.country, c.tenureFrom ? 'din ' + c.tenureFrom : null].filter(has).join(' · '), [
      folded('Nume pe card', [el('div', { class: 'rec-row' }, [el('label', { class: 'grow' }, ['Nume afișat ', shown]), el('button', { class: 'act', text: 'Salvează numele', onclick: function () {
        setCoachName(side, shown.value.trim()); render(); closeDrawer(); openCoach(side); toast('Nume salvat (doar la tine).');
      } }), customName ? el('button', { class: 'act', text: '↺ ' + nameParts(c.knownName || c.name || '').last, onclick: function () { setCoachName(side, ''); render(); closeDrawer(); openCoach(side); } }) : null])]),
      staffBody(side),
      section('Fapte', list(c.funfacts)),
      section('Carieră', list((c.career || []).map(function (x) { return x.club + ' (' + x.period + ')' + (x.note ? ' — ' + x.note : ''); })))
    ], color(side));
  }
  function referee() {
    var r = d.referee || {}, pasted = read('mc:' + slug + ':me').refCrew;
    if (pasted) r = { name: pasted.name || r.name, crew: pasted.crew, funfacts: r.funfacts, country: r.country };
    return r;
  }
  function refereeBody() {
    var r = referee(), cr = r.crew || {};
    var names = { assistant1: 'Asistent', assistant2: 'Asistent', reserve: 'Rezervă', 'var': 'VAR', avar: 'AVAR', observer: 'Observator', delegate: 'Delegat' };
    return [
      section('Brigada', list(Object.keys(names).filter(function (k) { return has(cr[k]); }).map(function (k) { return names[k] + ': ' + cr[k]; }))),
      section('Fapte', list(r.funfacts)),
      has(r.history) ? el('p', { text: r.history }) : null
    ];
  }

  /* ---------- card background (this device only) ---------- */
  var BACKGROUNDS = [['', 'Implicit', '#0a0f1a'], ['#000000', 'Negru'], ['#2b2f36', 'Grafit'], ['#12305e', 'Albastru'], ['#0f3d2a', 'Verde'], ['#4a1220', 'Vișiniu'],
    ['#ffffff', 'Alb'], ['#e6e9ef', 'Gri deschis'], ['#f6efdc', 'Crem'], ['#ffe9a8', 'Galben pal'], ['team', 'Culoarea echipei']];
  function cardBg() { try { var v = localStorage.getItem('mc:cardsBg') || ''; return v === 'team' || /^#[0-9a-f]{6}$/i.test(v) ? v : ''; } catch (e) { return ''; } }
  function applyCardBg() {
    var v = cardBg(), style = board.style;
    board.classList.toggle('cards-team', v === 'team');
    ['--card-bg', '--card-ink', '--card-soft', '--card-pron', '--card-star'].forEach(function (p) { style.removeProperty(p); });
    if (!v || v === 'team') return;
    var light = ink(v) !== '#fff';
    style.setProperty('--card-bg', v);
    style.setProperty('--card-ink', light ? '#0d1220' : '#ffffff');
    style.setProperty('--card-soft', light ? '#33405e' : '#c5d2ee');
    style.setProperty('--card-pron', light ? '#0a6446' : '#6ee7b7');
    style.setProperty('--card-star', light ? '#7a4d00' : '#fcd34d');
  }
  function setCardBg(v) { try { if (v) localStorage.setItem('mc:cardsBg', v); else localStorage.removeItem('mc:cardsBg'); } catch (e) {} applyCardBg(); }
  function openColors() {
    var now = cardBg();
    var swatches = BACKGROUNDS.map(function (b) {
      var show = b[0] === 'team' ? 'linear-gradient(90deg,' + color('home') + ' 50%,' + color('away') + ' 50%)' : b[2] || b[0];
      return el('button', { class: 'swatch' + (now === b[0] ? ' on' : ''), 'aria-pressed': now === b[0] ? 'true' : 'false', onclick: function () { setCardBg(b[0]); openColors(); } },
        [el('i', { style: 'background:' + show }), el('span', { text: b[1] })]);
    });
    var custom = el('input', { type: 'color', 'aria-label': 'Altă culoare' });
    custom.value = /^#/.test(now) ? now : '#0a0f1a';
    custom.addEventListener('input', function () { setCardBg(custom.value); });
    drawer('Culoarea cardurilor', 'Fundalul cardurilor de pe teren. Alegerea se păstrează pe acest dispozitiv.', [
      el('div', { class: 'swatches' }, swatches), el('label', { class: 'custom' }, ['Altă culoare: ', custom])
    ]);
    var back = board.querySelector('.drawer-back'); if (back) back.classList.add('clear');   // the cards stay visible while choosing
  }

  /* ---------- top menu ---------- */
  function squadTop(key, n, filter) {
    var all = [];
    ['home', 'away'].forEach(function (s) { (d.teams[s].squad || []).forEach(function (p) { if (p.stats && p.stats[key] > 0 && (!filter || filter(p))) all.push({ p: p, side: s, v: p.stats[key] }); }); });
    return all.sort(function (a, b) { return b.v - a.v; }).slice(0, n);
  }
  var MENU = [
    ['📌 Povestea', function () { return [list(d.storyOfTheMatch)]; }],
    ['🔎 Cercetare', function () { return [list((d.commentatorResearch || []).map(function (c) { return c.topic + ': ' + c.fact; }))]; }],
    ['⚽ Marcatori', function () { return [table(['Jucător', 'Echipă', 'G', 'A', 'Meciuri'], squadTop('goals', 14).map(function (x) { return [x.p.name, d.teams[x.side].name, x.v, x.p.stats.assists || 0, x.p.stats.apps]; }))]; }],
    ['🧤 Portari', function () {
      return [twoTeams(function (t) { return table(['Portar', 'Meciuri', 'Primite', 'Parade', 'Pen. apărate'], (t.squad || []).filter(function (p) { return p.role === 'GK' && p.stats && p.stats.apps; }).map(function (p) { return [p.name, p.stats.apps, p.stats.conceded, p.stats.saves, p.stats.penaltySaved || 0]; })); })];
    }],
    ['🎯 Penalty', function () {
      return [twoTeams(function (t) {
        var st = (t.form && t.form.stats) || {};
        return el('div', {}, [el('p', { text: 'Echipa: ' + (st.penaltyScored || 0) + ' transformate, ' + (st.penaltyMissed || 0) + ' ratate' }),
          table(['Jucător', 'Marcate', 'Ratate'], (t.squad || []).filter(function (p) { return p.stats && (p.stats.penaltyScored || p.stats.penaltyMissed); }).map(function (p) { return [p.name, p.stats.penaltyScored || 0, p.stats.penaltyMissed || 0]; }))]);
      })];
    }],
    ['🚑 Absenți', function () { return [twoTeams(function (t) { return list((t.absences || []).map(function (a) { return a.name + (a.detail ? ' — ' + a.detail : a.reason ? ' — ' + a.reason : ''); })); }),
      section('Atenție la cartonașe', twoTeams(function (t) { return list((t.watch || []).map(function (w) { return w.name + (w.yellows != null ? ': ' + w.yellows + ' galbene' + (w.threshold ? ' (suspendare la ' + w.threshold + ')' : '') : ''); })); }))]; }],
    ['🤝 Cap la cap', function () { return [el('p', { text: (d.h2h && d.h2h.summary) || '' }), table(['Data', 'Competiție', 'Scor'], ((d.h2h && d.h2h.recent) || []).map(function (m) { return [m.date, m.comp, m.score]; }))]; }],
    ['🏆 Clasament', function () { return [table(['#', 'Echipă', 'J', 'V', 'E', 'Î', 'GM', 'GP', 'P'], ((d.standings && d.standings.rows) || []).map(function (r) { return { cls: isOurs(r) ? 'ours' : null, cells: [r.rank, r.team, r.played, r.win, r.draw, r.loss, r.gf, r.ga, r.points] }; }))]; }],
    ['🏟 Stadion', function () { var v = d.venue || {}; return [el('p', { text: [v.name, v.city, v.capacity ? v.capacity.toLocaleString('ro-RO') + ' locuri' : null].filter(has).join(' · ') }), list(v.stories), section('Oraș', list([].concat(v.cityInfo || []).map(function (x) { return typeof x === 'string' ? x : ''; })))]; }],
    ['🧑‍⚖️ Arbitru', function () { return refereeBody(); }],
    ['🛡 Cluburi', function () { return [twoTeams(function (t) { return list(t.clubFacts); })]; }]
  ];
  function isOurs(r) { return fx && (r.teamId === fx.homeId || r.teamId === fx.awayId); }

  /* ---------- board ---------- */
  function widget(title, body, cls) { return el('div', { class: 'widget ' + (cls || '') }, [el('h5', { text: title }), el('div', { class: 'widget-body' }, [].concat(body))]); }
  function miniRow(rank, name, side, value) {
    return el('div', { class: 'mini-row' }, [el('i', { style: 'background:' + color(side) }), el('span', { class: 'rk', text: rank }), el('span', { class: 'nm', text: shortOf(null, name) }), el('b', { text: value })]);
  }
  function compare(label, a, b, lowerIsBetter) {
    var x = Number(a) || 0, y = Number(b) || 0, tot = x + y || 1;
    var sa = lowerIsBetter ? y : x, sb = lowerIsBetter ? x : y;
    return el('div', { class: 'cmp' }, [
      el('div', { class: 'cmp-top' }, [el('b', { text: num(a) }), el('span', { text: label }), el('b', { text: num(b) })]),
      el('div', { class: 'cmp-bar' }, [el('i', { style: 'width:' + (100 * sa / tot) + '%;background:' + color('home') }), el('i', { style: 'width:' + (100 * sb / tot) + '%;background:' + color('away') })])
    ]);
  }
  /* ---------- the one side column: notes, events, numbers ---------- */
  var TABS = [['note', 'Note'], ['events', 'Evenimente'], ['stats', 'Cifre']];
  function dockTab() { try { var v = localStorage.getItem('mc:cardsTab'); return TABS.some(function (t) { return t[0] === v; }) ? v : 'note'; } catch (e) { return 'note'; } }
  function notePane() {
    var note = el('textarea', { placeholder: 'Notiță rapidă…' });
    note.value = (read('mc:cards:' + slug).note) || '';
    note.addEventListener('input', function () { try { localStorage.setItem('mc:cards:' + slug, JSON.stringify({ note: note.value })); } catch (e) {} });
    var v = d.venue || {}, wx = v.weather;
    return [
      widget('Notițe live', note, 'grow'),
      widget('Stadion', [el('strong', { text: v.name || '—' }), el('div', { class: 'dim', text: [v.city, v.capacity ? v.capacity.toLocaleString('ro-RO') + ' locuri' : null].filter(has).join(' · ') }),
        wx ? el('div', { class: 'weather', text: Math.round(wx.tempC) + '°C · ' + (wx.condition || '') + (wx.windKph != null ? ' · vânt ' + Math.round(wx.windKph) + ' km/h' : '') }) : null])
    ];
  }
  function eventsPane() {
    nodes.events = el('div', { class: 'ev-list' });
    return [widget('Evenimente', nodes.events, 'grow')];
  }
  function statsPane() {
    var h = d.teams.home.form || {}, a = d.teams.away.form || {}, hs = h.stats || {}, as = a.stats || {};
    var rows = (d.standings && d.standings.rows) || [];
    var near = {};
    rows.forEach(function (r, i) { if (isOurs(r)) [i - 1, i, i + 1].forEach(function (j) { if (rows[j]) near[j] = 1; }); });
    var shown = Object.keys(near).map(Number).sort(function (x, y) { return x - y; }).map(function (i) { return rows[i]; }).slice(0, 6);
    var xiPass = [];
    ['home', 'away'].forEach(function (s) { xiOf(s).forEach(function (x) { var st = x.p.stats; if (st && st.passesTotal >= 80 && st.passesAccuracy != null) xiPass.push({ p: x.p, side: s, v: st.passesAccuracy }); }); });
    xiPass.sort(function (a, b) { return b.v - a.v; });
    var scorers = squadTop('goals', 5);
    var rated = [];
    ['home', 'away'].forEach(function (s) { (d.teams[s].squad || []).forEach(function (p) { if (p.stats && p.stats.rating && p.stats.minutes >= 270) rated.push({ p: p, side: s, v: p.stats.rating }); }); });
    rated.sort(function (x, y) { return y.v - x.v; });
    var none = function () { return el('div', { class: 'dim', text: '—' }); };
    return [
      widget('Statistici rapide', [
        compare('Loc', h.position, a.position, true), compare('Puncte', h.table && h.table.points, a.table && a.table.points),
        compare('Goluri / meci', hs.goalsForAvg, as.goalsForAvg), compare('Primite / meci', hs.goalsAgainstAvg, as.goalsAgainstAvg, true),
        compare('Fără gol primit', hs.cleanSheets, as.cleanSheets)
      ]),
      widget('Clasament', shown.length ? shown.map(function (r) {
        return el('div', { class: 'mini-row' + (isOurs(r) ? ' ours' : '') }, [el('span', { class: 'rk', text: r.rank }), el('span', { class: 'nm', text: r.team }), el('span', { class: 'dim', text: r.played }), el('b', { text: r.points })]);
      }) : none()),
      widget('Golgheteri', scorers.length ? scorers.map(function (x, i) { return miniRow(i + 1, x.p.name, x.side, x.v); }) : none()),
      widget('Precizie pase (primul 11)', xiPass.length ? xiPass.slice(0, 6).map(function (x, i) { return miniRow(i + 1, x.p.name, x.side, x.v + '%'); }) : none()),
      widget('Note de sezon', rated.length ? rated.slice(0, 4).map(function (x, i) { return miniRow(i + 1, x.p.name, x.side, x.v.toFixed(2)); }) : none())
    ];
  }
  function dock() {
    var make = { note: notePane, events: eventsPane, stats: statsPane }, panes = {}, tabs = {};
    function show(id) {
      TABS.forEach(function (t) { panes[t[0]].hidden = t[0] !== id; tabs[t[0]].classList.toggle('on', t[0] === id); tabs[t[0]].setAttribute('aria-selected', t[0] === id ? 'true' : 'false'); });
    }
    var bar = el('div', { class: 'tabs', role: 'tablist' }, TABS.map(function (t) {
      tabs[t[0]] = el('button', { type: 'button', role: 'tab', text: t[1], onclick: function () { try { localStorage.setItem('mc:cardsTab', t[0]); } catch (e) {} show(t[0]); } });
      return tabs[t[0]];
    }));
    nodes.evCount = el('em', { class: 'count' });
    tabs.events.appendChild(nodes.evCount);
    var box = el('div', { class: 'dock' }, [bar].concat(TABS.map(function (t) { return panes[t[0]] = el('div', { class: 'pane ' + t[0], role: 'tabpanel' }, make[t[0]]()); })));
    show(dockTab());
    return box;
  }

  // pitch width in canvas pixels; a card fills its line's slice of the half, a column of five gets lower cards
  function pitchWidth() { return W - 12 - DOCK - 6; }
  function cardWidth(cols) { return Math.round(Math.max(98, Math.min(190, pitchWidth() / (2 * Math.max(1, cols)) - 5))); }
  function cardHeight(line) { return Math.floor(Math.min(206, PITCH_H / Math.max(1, line) - 6)); }
  function playerCard(side, x, spot) {
    var p = x.p, s = p.stats || {}, c = color(side), mine = side + ':' + keyOf(p);
    var last = x.renamed || callName(side, p, x.number);
    var badges = el('div', { class: 'badges' });
    cardByPlayer[side + ':' + (p.apiId != null ? p.apiId : p.name)] = badges;
    var left = side === 'home' ? spot.d : 1 - spot.d, top = side === 'home' ? spot.w : 1 - spot.w;
    var len = String(last || '').length, width = cardWidth(spot.cols), height = cardHeight(spot.line);
    var hover = function (what) { return { onmouseenter: function (e) { showPop(e.currentTarget, side, p, what); }, onmouseleave: hidePop }; };
    var stat = function (text, what, cls) { return el('span', Object.assign({ class: cls || null, text: text }, what ? hover(what) : {})); };
    var numbers = [];
    if (s.apps != null) {
      if (p.role === 'GK') numbers.push(stat(s.apps + ' meciuri'), s.conceded != null ? stat(s.conceded + ' primite') : null);
      else numbers.push(stat((s.goals || 0) + ' G', 'goals'), stat((s.assists || 0) + ' A'), stat(s.apps + ' meciuri'));
      if (s.yellow) numbers.push(stat('🟨' + s.yellow, 'yellow'));
      if (s.red) numbers.push(stat('🟥' + s.red));
    }

    var say = el('div', { class: 'say' }), foot = el('div', { class: 'foot' });
    // buttons inside the card are not a click on the card, nor the start of a drag
    var own1 = function (attrs) { return el('button', Object.assign({ type: 'button', onpointerdown: function (e) { e.stopPropagation(); }, onkeydown: function (e) { e.stopPropagation(); } }, attrs)); };
    function paint() {
      var lines = sayLines(side, p), n = lines.open.length, i = n ? (sayAt[mine] || 0) % n : 0, line = lines.open[i];
      say.textContent = ''; foot.textContent = '';
      var starred = !!line && talkState(line.text) === 1;
      say.className = 'say' + (starred ? ' starred' : '') + (line ? ' from-' + line.from : ' empty');
      say.textContent = line ? (starred ? '★ ' : '') + shownText(line.text) : lines.all ? 'Ai spus tot ce era aici.' : '';
      if (!line) return;
      foot.appendChild(own1({ class: 'done', title: 'Am spus-o: arată următoarea', text: '✓ spus', onclick: function (e) {
        e.stopPropagation();
        var before = talkState(line.text);
        if (!setTalk(line.text, 2)) { toast('Nu am putut salva.'); return; }
        sayAt[mine] = i; paint(); fitSay(card);
        toast('Marcat ca spus: ' + last, function () { setTalk(line.text, before); });
      } }));
      if (n > 1) foot.appendChild(own1({ class: 'next', title: 'Altă replică, fără să o marchezi', text: (i + 1) + '/' + n + ' ›', onclick: function (e) { e.stopPropagation(); sayAt[mine] = i + 1; paint(); fitSay(card); } }));
    }

    var card = el('div', { class: 'card ' + side + (height < 165 ? ' compact' : '') + (width < 140 ? ' narrow' : ''), 'data-side': side, 'data-index': x.index,
      style: 'left:' + (left * 100) + '%;top:' + (top * 100) + '%;width:' + width + 'px;height:' + height + 'px;--h:' + height + 'px;--team:' + c + ';--ink:' + ink(c), tabindex: '0',
      onclick: function (e) { if (!e.currentTarget._dragged) openPlayer(side, x); }, onkeydown: function (e) { if (e.key === 'Enter') openPlayer(side, x); } }, [
      badges,
      el('div', { class: 'card-top' }, [
        el('span', { class: 'no', text: x.number != null ? x.number : '' }),
        el('div', { class: 'who' }, [
          el('span', { class: 'last' + (len > 13 ? ' xlong' : len > 9 ? ' long' : '') }, [isCaptain(side, p) ? el('span', { class: 'cap', title: 'Căpitan', text: 'C' }) : null, last]),
          has(p.pronunciation) ? el('span', { class: 'pron', text: p.pronunciation }) : null
        ]),
        avatar(p.photo, p.name)
      ]),
      el('div', { class: 'meta' }, [el('span', { class: 'nat', text: p.natTeam || p.nat || '—' }), el('span', { text: [p.age ? p.age + ' ani' : null, p.height ? p.height + ' cm' : null].filter(Boolean).join(' · ') }),
        p.loan ? el('span', { class: 'loan', title: loanText(p), text: 'ÎMPR.' }) : null]),
      numbers.length ? el('div', { class: 'nums' }, numbers) : null,
      say,
      foot
    ]);
    sayPaint[mine] = function () { paint(); fitSay(card); };
    paint();
    return draggable(card, { side: side, index: x.index }, labelOf(side, x));
  }
  function coachCard(side) {
    var c = d.teams[side].coach;
    if (!c || !has(c.name)) return null;
    return el('div', { class: 'coach ' + side, style: '--team:' + color(side) + ';--ink:' + ink(color(side)), onclick: function () { openCoach(side); } }, [
      el('div', {}, [el('span', { class: 'role', text: 'ANTRENOR' }), el('span', { class: 'last', text: coachShown(side) }), el('span', { class: 'dim', text: [c.age ? c.age + ' ani' : null, c.tenureFrom ? 'din ' + String(c.tenureFrom).slice(0, 4) : null].filter(Boolean).join(' · ') }), staffMarkText(side) ? el('span', { class: 'staff-marks', text: staffMarkText(side) }) : null]),
      avatar(c.photo, c.name)
    ]);
  }
  function pitch() {
    var box = el('div', { class: 'pitch' }, [
      el('div', { class: 'line half' }), el('div', { class: 'line circle' }), el('div', { class: 'line area l' }), el('div', { class: 'line area r' }), el('div', { class: 'line goal l' }), el('div', { class: 'line goal r' })
    ]);
    ['home', 'away'].forEach(function (side) {
      var xi = xiOf(side), at = spots(xi, formationOf(side));
      xi.forEach(function (x, i) { if (at[i]) box.appendChild(playerCard(side, x, at[i])); });
      var c = coachCard(side); if (c) box.appendChild(c);
    });
    var r = referee();
    if (has(r.name)) box.appendChild(el('div', { class: 'ref', onclick: function () { drawer(r.name, 'Arbitru' + (r.country ? ' · ' + r.country : ''), refereeBody()); } }, [
      el('span', { class: 'role', text: 'ARBITRU' }), el('span', { class: 'last', text: r.name })
    ]));
    return box;
  }
  function benchRow(side) {
    var row = el('div', { class: 'bench ' + side });
    nodes['bench-' + side] = row;
    benchOf(side).forEach(function (x) {
      row.appendChild(draggable(el('button', { class: 'chip', style: '--team:' + color(side) + ';--ink:' + ink(color(side)), 'data-id': x.p.apiId, 'data-side': side, 'data-key': keyOf(x.p), onclick: function (e) { if (!e.currentTarget._dragged) openPlayer(side, x); } }, [
        el('b', { text: x.number != null ? x.number : '·' }), el('span', { text: (isCaptain(side, x.p) ? 'Ⓒ ' : '') + (x.renamed || callName(side, x.p, x.number)) })
      ]), { side: side, key: keyOf(x.p) }, labelOf(side, x)));
    });
    return row;
  }
  function teamHead(side) {
    var t = d.teams[side], kind = lineupKind(side);
    var bits = [
      t.logo ? el('img', { class: 'crest', src: t.logo, alt: '' }) : null,
      el('div', { class: 'tn' }, [el('strong', { text: t.name }), el('span', { text: [formationOf(side), kind === 'confirmed' ? 'echipă oficială' : kind === 'predicted' ? 'echipă probabilă' : 'după minute jucate', teamChanged(side) ? 'modificată de tine' : null].filter(has).join(' · ') })]),
      el('button', { class: 'team-btn', title: 'Primul 11, sistemul de joc, banca', text: '✎ Echipa', onclick: function () { openTeam(side); } })
    ];
    return el('div', { class: 'team-head ' + side, style: '--team:' + color(side) }, side === 'home' ? bits : bits.reverse());
  }

  function paintLive() {
    xiCache = {};
    var f = live.fx, all = events();
    if (nodes.score) {
      var apiScore = !!(f && f.home_goals != null);
      var noted = all.filter(function (e) { return e.mine && (e.kind === 'goal' || e.kind === 'owngoal'); });
      var count = function (side) { return noted.filter(function (e) { return e.kind === 'goal' ? e.side === side : e.side !== side; }).length; };
      nodes.score.textContent = apiScore ? f.home_goals + ' : ' + f.away_goals : noted.length ? count('home') + ' : ' + count('away') : 'vs';
      var differs = apiScore && noted.length && (count('home') !== f.home_goals || count('away') !== f.away_goals);
      nodes.clock.textContent = clockText() + (differs ? ' · tu: ' + count('home') + '–' + count('away') : !apiScore && noted.length ? ' · scor notat de tine' : '');
      nodes.clock.className = 'clock' + (f && !f.finished && /^(1H|2H|ET|P|HT|BT|LIVE)$/.test(f.status) ? ' on' : '');
      ['home', 'away'].forEach(function (side) {
        // an own goal noted by the user sits on the player who scored it, so it belongs to the other side's list
        var scoredFor = function (e) { return e.mine && e.kind === 'owngoal' ? (e.side === 'home' ? 'away' : 'home') : e.side; };
        nodes['goals-' + side].textContent = all.filter(function (e) { return !e.removed && e.mine === !apiScore && (e.kind === 'goal' || e.kind === 'owngoal') && scoredFor(e) === side; })
          .map(function (e) { return (e.name ? shortOf(e.id, e.name) : '(neconfirmat)') + ' ' + minuteText(e) + (e.kind === 'owngoal' ? ' (ag)' : ''); }).join(', ');
      });
    }
    // marks on the cards and on the bench
    Object.keys(cardByPlayer).forEach(function (k) { cardByPlayer[k].textContent = ''; });
    [].forEach.call(board.querySelectorAll('.chip'), function (c) { c.classList.remove('on-pitch'); });
    var seen = {};
    all.forEach(function (e) {
      if (e.removed) return;
      function mark(id, name, text) {
        var node = null;
        ['home', 'away'].forEach(function (s) {
          xiOf(s).forEach(function (x) { if (!node && ((id != null && x.p.apiId === id) || (id == null && name && norm(x.p.name) === norm(name)))) node = cardByPlayer[s + ':' + (x.p.apiId != null ? x.p.apiId : x.p.name)]; });
        });
        // the same goal noted by the user and reported by the API is shown once
        var key = (id != null ? id : name) + '|' + text + '|' + e.minute;
        if (node && !seen[key]) { seen[key] = 1; node.appendChild(el('span', { class: e.mine ? 'mine' : null, text: text })); }
      }
      if (e.kind === 'sub') {
        mark(e.id, e.name, '▼' + minuteText(e));
        if (e.mine) mark(e.inId, e.inName, '▲' + minuteText(e));
        var chip = e.inId != null ? board.querySelector('.chip[data-id="' + e.inId + '"]') : null;
        if (chip) chip.classList.add('on-pitch');
      } else if (e.kind === 'goal' || e.kind === 'owngoal' || e.kind === 'yellow' || e.kind === 'red') mark(e.id, e.name, ICON[e.kind] + (e.kind === 'owngoal' ? 'ag' : ''));
    });
    // event list, newest first
    if (nodes.evCount) nodes.evCount.textContent = all.length ? String(all.length) : '';
    if (nodes.events) {
      nodes.events.textContent = '';
      if (!all.length) nodes.events.appendChild(el('div', { class: 'dim', text: f ? 'Niciun eveniment încă.' : 'Apar aici în timpul meciului.' }));
      all.slice().reverse().forEach(function (e) {
        nodes.events.appendChild(el('div', { class: 'ev' + (e.removed ? ' removed' : '') }, [
          el('i', { style: 'background:' + (e.side ? color(e.side) : '#666') }), el('b', { text: minuteText(e) }), el('span', { text: ICON[e.kind] || '•' }),
          el('span', { class: 'nm', text: e.kind === 'sub' ? '▲ ' + (e.inName ? shortOf(e.inId, e.inName) : '?') + '  ▼ ' + (e.name ? shortOf(e.id, e.name) : '?') : (e.name ? (e.kind === 'var' || e.staff ? e.name : shortOf(e.id, e.name)) : 'fără jucător, neconfirmat') }),
          e.removed ? el('em', { text: 'anulat' }) : e.mine ? el('button', { class: 'ev-del', text: 'tu ✕', title: 'Șterge ce ai notat', onclick: function () { if (e.kind === 'sub') setSlot(e.side, e.index, null, null); else removeNoted(e.key, e.eid); render(); toast('Șters din notițele tale.'); } }) : null
        ]));
      });
    }
    // timeline
    if (nodes.line) {
      nodes.line.textContent = '';
      var end = Math.max(95, (f && f.elapsed || 0) + 3);
      [0, 15, 30, 45, 60, 75, 90].forEach(function (m) { nodes.line.appendChild(el('span', { class: 'tick', style: 'left:' + (100 * m / end) + '%', text: m + "'" })); });
      if (f && f.elapsed != null) nodes.line.appendChild(el('span', { class: 'progress', style: 'width:' + (100 * Math.min(end, f.elapsed) / end) + '%' }));
      all.forEach(function (e) {
        if (e.minute == null || e.kind === 'var') return;
        nodes.line.appendChild(el('span', { class: 'dot ' + (e.side || '') + (e.removed ? ' removed' : ''), style: 'left:' + (100 * Math.min(end, e.minute + (e.extra || 0)) / end) + '%;--team:' + (e.side ? color(e.side) : '#888'),
          title: minuteText(e) + ' ' + (e.name || '') + (e.removed ? ' (anulat)' : ''), text: ICON[e.kind] }));
      });
    }
  }

  function render() {
    applyCardBg();
    var openPanel = board.querySelector('.drawer-back'), message = board.querySelector('.toast');
    var area = board.querySelector('textarea'), typing = area && document.activeElement === area ? [area.selectionStart, area.selectionEnd] : null;
    cardByPlayer = {}; sayPaint = {}; nodes = {}; xiCache = {};
    board.textContent = '';
    var comp = d.competition || {};
    nodes.score = el('div', { class: 'score', text: 'vs' });
    nodes.clock = el('div', { class: 'clock' });
    nodes['goals-home'] = el('div', { class: 'scorers home' });
    nodes['goals-away'] = el('div', { class: 'scorers away' });
    nodes.line = el('div', { class: 'line-track' });
    board.appendChild(el('nav', { class: 'menu' }, [
      el('a', { class: 'brand', href: 'index.html', title: 'Lista de meciuri' }, [el('strong', { text: 'GATA DE MECI' })]),
      el('div', { class: 'menu-items' }, MENU.map(function (m) { return el('button', { text: m[0], onclick: function () { drawer(m[0], d.teams.home.name + ' – ' + d.teams.away.name, m[1]()); } }); })),
      el('div', { class: 'menu-tools' }, [
        el('button', { title: 'Culoarea de fundal a cardurilor', text: '🎨', onclick: openColors }),
        el('button', { title: 'Micșorează', text: 'A−', onclick: function () { setZoom(-1); } }),
        el('button', { title: 'Mărește textul și cardurile (apoi derulezi)', text: 'A+', onclick: function () { setZoom(1); } }),
        el('button', { title: 'Reîncarcă datele', text: '↻', onclick: load }),
        el('button', { title: 'Ecran complet', text: '⛶', onclick: function () { if (document.fullscreenElement) document.exitFullscreen(); else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen(); } }),
        el('div', { class: 'switch', role: 'group', 'aria-label': 'Format' }, [
          el('button', { text: 'Clasic', title: 'Pagina clasică a meciului (reține alegerea)', onclick: function () { try { localStorage.setItem('mc:view', 'classic'); } catch (e) {} location.href = 'match.html?m=' + encodeURIComponent(slug); } }),
          el('button', { class: 'on', text: 'Carduri', 'aria-pressed': 'true', onclick: function () { try { localStorage.setItem('mc:view', 'cards'); } catch (e) {} } })
        ])
      ])
    ]));
    board.appendChild(el('div', { class: 'scorebar' }, [
      teamHead('home'), nodes['goals-home'],
      el('div', { class: 'center' }, [el('div', { class: 'comp', text: [comp.name, comp.round].filter(has).join(' · ') }), nodes.score, nodes.clock]),
      nodes['goals-away'], teamHead('away')
    ]));
    board.appendChild(el('div', { class: 'benches' }, [benchRow('home'), benchRow('away')]));
    board.appendChild(el('div', { class: 'main' }, [pitch(), dock()]));
    board.appendChild(el('div', { class: 'timeline' }, [el('span', { class: 'tl-label', text: 'CRONOLOGIE' }), nodes.line]));
    if (openPanel) board.appendChild(openPanel);
    if (message) board.appendChild(message);
    paintLive();
    fitAll();
    if (typing) { var again = board.querySelector('textarea'); again.focus(); again.setSelectionRange(typing[0], typing[1]); }
  }

  /* ---------- fit the canvas to the window ---------- */
  // Height is always 960; the width follows the window (1560..2200), so a wide screen gets a wider pitch, not bars.
  function fit() {
    var w = Math.round(Math.max(1560, Math.min(2200, H * window.innerWidth / Math.max(1, window.innerHeight))));
    var changed = Math.abs(w - W) > 24;
    if (changed) W = w;
    // the zoom is the user's: above 100 % the board is larger than the window and scrolls
    scale = Math.max(0.45, Math.min(window.innerWidth / W, window.innerHeight / H)) * zoom;
    board.style.width = W + 'px';
    board.style.transform = 'scale(' + scale + ')';
    board.classList.toggle('fits', zoom === 1);
    var st = document.getElementById('stage');
    st.style.width = (W * scale) + 'px';
    st.style.height = (H * scale) + 'px';
    return changed;
  }

  /* ---------- data ---------- */
  function inWindow() { var ko = fx && Date.parse(fx.kickoff); return !!ko && Date.now() > ko - 30 * 60000 && Date.now() < ko + 4 * 3600000; }
  function poll() {
    clearTimeout(live.timer);
    if (!fx || fx.eventId == null || !window.MC_COLLAB || !window.MC_COLLAB.fetchLive) return;
    var again = function () {
      if (inWindow() || (live.fx && !live.fx.finished)) live.timer = setTimeout(function () { if (document.hidden) again(); else poll(); }, 15000);
    };
    window.MC_COLLAB.fetchLive(fx.eventId).then(function (r) {
      if (r && r.ok) { live.fx = r.fixture; live.events = r.events || []; paintLive(); }
    }).catch(function () {}).then(again);
  }
  var syncing = false;
  function connect() {
    if (syncing || !window.MC_COLLAB || !window.MC_COLLAB.start) return;
    syncing = true;
    window.MC_COLLAB.start(slug, function () { return shared(); }, function (remote) {
      var st = remote || {};
      PRIVATE.forEach(function (k) { delete st[k]; });
      store('mc:' + slug, st);
      if (d) render();
    }, function () { if (d) render(); });   // own notes/corrections changed on another device
  }
  function message(text) { board.textContent = ''; board.appendChild(el('div', { class: 'loading' }, [text + ' ', el('a', { href: 'index.html', text: 'Lista de meciuri' })])); }
  function load() {
    if (!slug) { message('Lipsește meciul din adresă (cards.html?m=…).'); return; }
    Promise.all([
      fetch('data/fixtures.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : []; }),
      fetch('data/matches/' + encodeURIComponent(slug) + '.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })
    ]).then(function (res) {
      fx = res[0].filter(function (f) { return f.slug === slug; })[0] || null;
      d = res[1];
      if (!d) { message('Meciul nu are încă pachet.'); return; }
      document.title = d.teams.home.name + ' – ' + d.teams.away.name + ' · Carduri';
      render();
      connect();
      poll();
    }).catch(function () { message('Datele nu au putut fi citite.'); });
  }

  var resizeTimer = null;
  window.addEventListener('resize', function () { if (fit() && d) { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); } });
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeDrawer(); hidePop(); } });
  // something changed on the classic page in another tab (line-up, numbers, noted events): draw it again
  window.addEventListener('storage', function (e) { if (d && e.key && e.key.indexOf('mc:' + slug) === 0) render(); });
  fit();
  load();
  if (document.fonts) document.fonts.ready.then(fitAll);   // the line is measured again with the real font
})();
