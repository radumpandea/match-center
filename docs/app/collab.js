/* Optional collaboration layer for the static GitHub Pages app.
   It deliberately degrades to localStorage if Supabase is not configured. */
(function () {
  'use strict';
  var t = window.MC_I18N.t;
  var cfg = window.PM_CONFIG || {};
  var enabled = !!(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase);
  var client = enabled ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;
  var user = null, name = '', activeSlug = '', timer = null, onRemote = null, getLocal = null;
  var favs = {};
  var PREMIUM_PER_WEEK = 4;   // matches the mc_premium_cap trigger in supabase/premium-requests.sql
  var premium = null;         // slug -> Monday of the week it was asked; null until read (or if it cannot be)

  function localName() { return localStorage.getItem('mc:displayName') || ''; }
  function setLocalName(v) { localStorage.setItem('mc:displayName', v); }
  function cleanName(v) { return String(v || '').trim().replace(/\s+/g, ' ').slice(0, 40); }
  function configured() { return enabled; }
  function json(v) { try { return JSON.stringify(v || {}); } catch (e) { return '{}'; } }
  function emit() { window.dispatchEvent(new CustomEvent('mc-collab', { detail: status() })); }
  function status() { return { configured: enabled, online: !!user, guest: !!(user && user.is_anonymous), name: name, favourites: Object.keys(favs), premium: premiumStatus() }; }

  /* ---------- premium packs, asked for with their own button ---------- */
  function thisWeek() {   // the Monday of the current week, Europe/Bucharest, as the database counts it
    var d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' }) + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  }
  // null when there is nothing to offer: not signed in, a guest, or the list could not be read.
  function premiumStatus() {
    if (!user || user.is_anonymous || !premium) return null;
    var week = thisWeek();
    var used = Object.keys(premium).filter(function (s) { return premium[s] === week; }).length;
    return { asked: Object.keys(premium), left: Math.max(0, PREMIUM_PER_WEEK - used), limit: PREMIUM_PER_WEEK };
  }
  async function loadPremium() {
    if (!user || user.is_anonymous) { premium = null; return; }
    try {
      var res = await client.from('mc_premium_requests').select('match_slug,week').eq('user_id', user.id);
      if (res.error) return;
      premium = {};
      (res.data || []).forEach(function (r) { premium[r.match_slug] = r.week; });
      emit();
    } catch (e) {}
  }
  async function requestPremium(slug) {
    if (!enabled) throw new Error(t('collab.notConfigured'));
    await ensureUser();
    if (!user || user.is_anonymous) throw new Error(t('premium.loginRequired'));
    var ins = await client.from('mc_premium_requests').insert({ user_id: user.id, match_slug: slug, week: thisWeek() });
    if (ins.error) {
      if (ins.error.hint === 'weekly_limit') { await loadPremium(); throw new Error(t('collab.weeklyLimit')); }
      if (ins.error.code !== '23505') throw ins.error;
    }
    if (!premium) premium = {};
    if (!premium[slug]) premium[slug] = thisWeek();
    emit();
  }

  // Guest access: until GUEST_UNTIL nobody needs the e-mail link, a visitor without a session gets an anonymous one and
  // what they note is saved and shared like for anyone signed in. Needs "Allow anonymous sign-ins" in Supabase Auth;
  // while that is off the attempt is refused and the site behaves as before. After the time is up no new guest session
  // is made and existing ones are signed out. Favourites stay for e-mail accounts (supabase/guests.sql).
  var GUEST_UNTIL = Date.parse('2026-11-29T06:00:00+02:00');
  var guestTried = null;
  function guestOpen() { return Date.now() < GUEST_UNTIL; }
  function signInGuest() {
    if (!guestTried) {
      guestTried = client.auth.signInAnonymously().then(function (r) { return (r && r.data && r.data.user) || null; }).catch(function () { return null; });
    }
    return guestTried;
  }

  async function ensureUser() {
    if (!enabled) return null;
    var got = await client.auth.getUser();
    user = got.data && got.data.user;
    if (user && user.is_anonymous && !guestOpen()) { await client.auth.signOut(); user = null; }
    if (!user && guestOpen() && client.auth.signInAnonymously) user = await signInGuest();
    try { var sess = await client.auth.getSession(); token = (sess.data && sess.data.session && sess.data.session.access_token) || ''; } catch (e) { token = ''; }
    name = localName() || (user && user.user_metadata && user.user_metadata.display_name) || (user && user.email ? user.email.split('@')[0] : '');
    emit();
    return user;
  }

  /* ---------- the sign-in e-mail ----------
     Supabase limits how many e-mails the whole project may send in an hour, so a few impatient clicks block everybody.
     One request a minute per browser (kept across reloads), and its refusals said in the reader's language. */
  var LINK_PAUSE_MS = 60000, LINK_KEY = 'mc:magicLinkAt', linkSentAt = 0;
  function linkWait() {   // seconds until the next request is allowed
    var at = linkSentAt;
    try { at = Math.max(at, Number(localStorage.getItem(LINK_KEY)) || 0); } catch (e) {}
    var left = at + LINK_PAUSE_MS - Date.now();
    return left > 0 && left <= LINK_PAUSE_MS ? Math.ceil(left / 1000) : 0;
  }
  function linkUsed() { linkSentAt = Date.now(); try { localStorage.setItem(LINK_KEY, String(linkSentAt)); } catch (e) {} }
  function linkError(error) {
    var code = String((error && error.code) || ''), text = String((error && error.message) || '');
    if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(text)) return new Error(t('collab.emailRateLimit'));
    if (code === 'over_request_rate_limit' || /for security purposes|rate limit|too many requests/i.test(text)) return new Error(t('collab.requestRateLimit'));
    if (code === 'email_address_not_authorized' || /not authorized/i.test(text)) return new Error(t('collab.emailNotAuthorized'));
    return error;
  }
  // Keeps a "send the link" button disabled, with a countdown, while the pause runs.
  function lockLinkButton(button) {
    if (!button) return;
    clearTimeout(button._linkTimer);
    if (!button.getAttribute('data-label')) button.setAttribute('data-label', button.textContent);
    var s = linkWait();
    button.disabled = s > 0;
    button.textContent = s > 0 ? t('collab.resendIn', { s: s }) : button.getAttribute('data-label');
    if (s > 0) button._linkTimer = setTimeout(function () { lockLinkButton(button); }, 1000);
  }

  async function sendMagicLink(email) {
    if (!enabled) throw new Error(t('collab.notConfigured'));
    var clean = String(email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error(t('collab.invalidEmail'));
    var wait = linkWait();
    if (wait) throw new Error(t('collab.resendIn', { s: wait }));
    linkUsed();   // before the request: a second click while it is on its way must not send another
    var res = await client.auth.signInWithOtp({
      email: clean,
      // Keep the exact match query too: returning to match.html without ?m=
      // would discard the screen the user was working on after authentication.
      options: { emailRedirectTo: location.origin + location.pathname + location.search }
    });
    if (res.error) throw linkError(res.error);
    return clean;
  }

  async function signOut() {
    if (!enabled) return;
    var res = await client.auth.signOut();
    if (res.error) throw res.error;
    user = null; favs = {}; premium = null; name = ''; synced = false; psynced = false; token = ''; emit();
  }

  function changedAreas(before, after) {
    var a = before || {}, b = after || {};
    var keys = ['notes', 'lineup', 'xi', 'subs', 'bench', 'events', 'captain', 'pnum', 'panelExtra', 'manual', 'discColors', 'view', 'panelOrder', 'confirmed', 'apiLineup'];
    return keys.filter(function (k) { return canon(a[k]) !== canon(b[k]); }).map(function (k) { return t('collab.change.' + k); });
  }

  async function loadFavourites() {
    if (!user) return;
    var res = await client.from('mc_favourites').select('match_slug').eq('user_id', user.id);
    if (res.error) return;
    favs = {};
    (res.data || []).forEach(function (r) { favs[r.match_slug] = true; });
    emit();
  }

  /* ---------- match state: three-way merge sync ----------
     The match state (events, substitutions, captain, ...) is one jsonb document
     per user and match (mc_match_state, supabase/public-launch.sql: updated_by
     is the owner; nobody else reads it). Writing this device's copy over it
     would erase whatever another device of the same user saved in the meantime,
     so every write is a merge of
       base   = the server state this device last saw (also kept in localStorage),
       local  = what is on this screen now,
       remote = what the server holds right now.
     Lists of {id, ...} items (notes, events) merge item by item: an item added
     on either side is kept, an item deleted on this side is deleted. */
  var BASE_KEY = function (slug) { return 'mc:' + slug + ':base'; };
  var base = {}, lastAt = null, token = '';
  var synced = false, dirty = false, writing = false, again = false, pendingLog = false;
  var retryTimer = null, lastPull = 0, attachedGlobal = false, startTries = 0;

  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    return JSON.stringify(v);
  }
  function same(a, b) { return canon(a) === canon(b); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isIdList(a) { return Array.isArray(a) && a.every(function (x) { return isObj(x) && typeof x.id === 'string'; }); }
  function byId(list) { var m = {}; list.forEach(function (x) { m[x.id] = x; }); return m; }

  function mergeLists(b, l, r) {
    var bm = byId(b), lm = byId(l), seen = {}, out = [];
    r.forEach(function (it) {
      seen[it.id] = true;
      if (bm[it.id] && !lm[it.id]) return;                    // deleted on this device
      out.push(lm[it.id] ? merge3(bm[it.id], lm[it.id], it) : it);
    });
    l.forEach(function (it) { if (!seen[it.id] && !bm[it.id]) out.push(it); });   // added on this device (if the server dropped it, it was deleted there)
    return out;
  }
  function merge3(b, l, r) {
    if (same(l, b)) return r;                                 // untouched here: the server's value
    if (same(r, b) || same(l, r)) return l;                   // untouched on the server: ours
    if (isObj(l) && isObj(r)) {
      var bb = isObj(b) ? b : {}, out = {}, keys = {};
      [l, r].forEach(function (o) { Object.keys(o).forEach(function (k) { keys[k] = true; }); });
      Object.keys(keys).forEach(function (k) {
        var v = merge3(bb[k], l[k], r[k]);
        if (v !== undefined) out[k] = v;
      });
      return out;
    }
    if (isIdList(l) && isIdList(r)) return mergeLists(isIdList(b) ? b : [], l, r);
    return l;                                                 // both changed the same value: this device wins
  }

  // Keys that used to be shared and are now private to each browser (the notes). This device never writes them, but an
  // older page that is still open may keep using them, so whatever the server holds for them is carried through every
  // merge untouched: a new page must not erase the notes of an old one.
  var LEGACY = ['notes'];
  function localNow(ref) {
    var out = clone((function () { var v = getLocal ? getLocal() : null; return v && typeof v === 'object' ? v : {}; })());
    if (ref) LEGACY.forEach(function (k) { if (ref[k] !== undefined) out[k] = clone(ref[k]); else delete out[k]; });
    return out;
  }
  function saveBase() { try { localStorage.setItem(BASE_KEY(activeSlug), JSON.stringify(base)); } catch (e) {} }
  function loadBase() { try { return JSON.parse(localStorage.getItem(BASE_KEY(activeSlug))) || {}; } catch (e) { return {}; } }
  function isEmpty(v) { return !v || !Object.keys(v).length; }
  function applyToScreen(merged, by) {
    var now = localNow(merged);
    if (!same(merged, now) && onRemote) onRemote(clone(merged), by);
  }
  function scheduleFlush(ms, log) {
    dirty = true; if (log) pendingLog = true;
    clearTimeout(timer); timer = setTimeout(flush, ms);
  }

  function stateQuery() { return client.from('mc_match_state').select('state,updated_at').eq('match_slug', activeSlug).eq('updated_by', user.id).maybeSingle(); }
  // This browser's copy of a match belongs to whoever synced it last: another person signing in here must not get it.
  function dropOtherUsersCopy(slug) {
    var owner = null;
    try { owner = localStorage.getItem('mc:' + slug + ':meuser'); } catch (e) {}
    if (!owner || owner === user.id) return;
    try { localStorage.removeItem(BASE_KEY(slug)); } catch (e) {}
    if (onRemote) onRemote({});
  }

  // Reads the server copy and folds it into the screen (and queues a write if
  // this device holds something the server does not).
  async function pull() {
    var res = await stateQuery();
    if (res.error) throw res.error;
    var remote = res.data ? (res.data.state || {}) : null;
    var local = localNow(remote);
    var merged = remote ? merge3(base, local, remote) : local;
    base = clone(remote || {}); saveBase();
    lastAt = res.data ? res.data.updated_at : null;
    applyToScreen(merged);
    if (!isEmpty(merged) && !same(merged, remote || {})) scheduleFlush(0, false);
    lastPull = Date.now();
  }

  async function flush() {
    if (!enabled || !user || !activeSlug || !synced) return;
    if (writing) { again = true; return; }
    writing = true; clearTimeout(timer); clearTimeout(retryTimer);
    var log = pendingLog; pendingLog = false;
    try {
      for (var attempt = 0; attempt < 4; attempt++) {
        var cur = await stateQuery();
        if (cur.error) throw cur.error;
        var remote = cur.data ? (cur.data.state || {}) : null;
        var local = localNow(remote);
        var merged = remote ? merge3(base, local, remote) : local;
        if (remote ? same(merged, remote) : isEmpty(merged)) {      // nothing to write
          base = clone(remote || {}); saveBase(); lastAt = cur.data ? cur.data.updated_at : null;
          applyToScreen(merged); dirty = false; return;
        }
        var now = new Date().toISOString();
        var row = { match_slug: activeSlug, state: merged, updated_by: user.id, updated_by_name: name, updated_at: now };
        var res;
        if (!cur.data) res = await client.from('mc_match_state').insert(row);
        else {
          var q = client.from('mc_match_state').update(row).eq('match_slug', activeSlug).eq('updated_by', user.id);
          if (attempt < 3) q = q.eq('updated_at', cur.data.updated_at);   // only if nobody wrote in between
          res = await q.select('match_slug');
        }
        if (res.error) { if (!cur.data && res.error.code === '23505') continue; throw res.error; }
        if (cur.data && !(res.data && res.data.length)) continue;          // somebody wrote in between: merge again
        var areas = changedAreas(remote || {}, merged);
        if (log && areas.length) {
          await client.from('mc_match_changes').insert({ match_slug: activeSlug, user_id: user.id, display_name: name, summary: t('collab.changedSummary', { areas: areas.join(', ') }), changed_at: now });
        }
        base = clone(merged); saveBase(); lastAt = now;
        // keep what was typed while the request was in flight
        var typed = localNow(merged);
        applyToScreen(merge3(local, typed, merged));
        dirty = !same(typed, merged);
        return;
      }
    } catch (e) {
      console.warn(t('collab.syncFailed'), e);
      dirty = true; pendingLog = pendingLog || log;
      retryTimer = setTimeout(flush, 10000);
    } finally {
      writing = false;
      if (again) { again = false; scheduleFlush(0, false); }
    }
  }

  /* ---------- what one user keeps for himself: notes and corrections ----------
     Stored in mc_user_state, one row per user and match that only its owner can read (row level security), so two
     people on the same match never see each other's notes, and each person finds his own on every device he signs in
     on. The same three-way merge as above, against the copy of this browser (mc:<slug>:me, only the keys below: how the
     match is laid out on this screen stays on the device). */
  var MINE_KEYS = ['notes', 'talk', 'xi', 'bench', 'formation', 'lineup', 'pname', 'confirmed', 'apiLineup', 'refCrew'];
  var pbase = {}, plastAt = null, psynced = false, pdirty = false, pwriting = false, pagain = false;
  var ptimer = null, pretry = null, plastPull = 0, onMine = null, pchannel = null;
  function meKey() { return 'mc:' + activeSlug + ':me'; }
  function readMe() { try { return JSON.parse(localStorage.getItem(meKey())) || {}; } catch (e) { return {}; } }
  function mineNow() {
    var m = readMe(), out = {};
    MINE_KEYS.forEach(function (k) { if (m[k] !== undefined) out[k] = clone(m[k]); });
    // The "De spus" marks (talk) are never dropped as a key: with every mark removed they are sent as {} ...
    if (out.talk === undefined && pbase.talk !== undefined) out.talk = {};
    return out;
  }
  // ... so a row without them was written by a page opened before the marks were synced, and is not a removal
  function keepTalk(row) {
    if (!row || row.talk !== undefined || pbase.talk === undefined) return row;
    var out = clone(row); out.talk = clone(pbase.talk); return out;
  }
  function loadPBase() { try { return JSON.parse(localStorage.getItem('mc:' + activeSlug + ':mebase')) || {}; } catch (e) { return {}; } }
  function savePBase() { try { localStorage.setItem('mc:' + activeSlug + ':mebase', JSON.stringify(pbase)); } catch (e) {} }
  function applyMine(merged) {
    if (same(merged, mineNow())) return;
    var m = readMe();
    MINE_KEYS.forEach(function (k) { if (merged[k] === undefined) delete m[k]; else m[k] = clone(merged[k]); });
    try { localStorage.setItem(meKey(), JSON.stringify(m)); } catch (e) {}
    if (onMine) onMine();
  }
  function scheduleMine(ms) { pdirty = true; clearTimeout(ptimer); ptimer = setTimeout(flushMine, ms); }
  function mineQuery() { return client.from('mc_user_state').select('state,updated_at').eq('match_slug', activeSlug).eq('user_id', user.id).maybeSingle(); }

  async function pullMine() {
    var res = await mineQuery();
    if (res.error) throw res.error;
    var remote = res.data ? (res.data.state || {}) : null, local = mineNow();
    var merged = remote ? merge3(pbase, local, keepTalk(remote)) : local;
    pbase = clone(remote || {}); savePBase(); plastAt = res.data ? res.data.updated_at : null;
    applyMine(merged);
    if (!isEmpty(merged) && !same(merged, remote || {})) scheduleMine(0);
    plastPull = Date.now();
  }

  async function flushMine() {
    if (!enabled || !user || !activeSlug || !psynced) return;
    if (pwriting) { pagain = true; return; }
    pwriting = true; clearTimeout(ptimer); clearTimeout(pretry);
    try {
      for (var attempt = 0; attempt < 4; attempt++) {
        var cur = await mineQuery();
        if (cur.error) throw cur.error;
        var remote = cur.data ? (cur.data.state || {}) : null, local = mineNow();
        var merged = remote ? merge3(pbase, local, keepTalk(remote)) : local;
        if (remote ? same(merged, remote) : isEmpty(merged)) {
          pbase = clone(remote || {}); savePBase(); plastAt = cur.data ? cur.data.updated_at : null;
          applyMine(merged); pdirty = false; return;
        }
        var now = new Date().toISOString(), res;
        if (!cur.data) res = await client.from('mc_user_state').insert({ user_id: user.id, match_slug: activeSlug, state: merged, updated_at: now });
        else {
          var q = client.from('mc_user_state').update({ state: merged, updated_at: now }).eq('match_slug', activeSlug).eq('user_id', user.id);
          if (attempt < 3) q = q.eq('updated_at', cur.data.updated_at);
          res = await q.select('match_slug');
        }
        if (res.error) { if (!cur.data && res.error.code === '23505') continue; throw res.error; }
        if (cur.data && !(res.data && res.data.length)) continue;          // another device wrote in between: merge again
        pbase = clone(merged); savePBase(); plastAt = now;
        var typed = mineNow();
        applyMine(merge3(local, typed, merged));
        pdirty = !same(typed, merged);
        return;
      }
    } catch (e) {
      console.warn(t('collab.syncFailed'), e);
      pdirty = true; pretry = setTimeout(flushMine, 10000);
    } finally {
      pwriting = false;
      if (pagain) { pagain = false; scheduleMine(0); }
    }
  }

  // Called by the pages after they changed the browser copy.
  function persistMine() {
    if (!enabled || !user || !psynced) return;
    if (same(mineNow(), pbase)) return;
    scheduleMine(500);
  }
  function refreshMine() {
    if (!psynced || pwriting || Date.now() - plastPull < 5000) return;
    pullMine().catch(function (e) { console.warn(t('collab.syncFailed'), e); });
  }
  function flushMineOnExit() {
    if (!pdirty || !psynced || !user || !token || !plastAt || !activeSlug) return;
    var local = mineNow();
    if (same(local, pbase)) return;
    var body = JSON.stringify({ state: local, updated_at: new Date().toISOString() });
    if (body.length > 60000) return;
    try {
      fetch(cfg.supabaseUrl + '/rest/v1/mc_user_state?match_slug=eq.' + encodeURIComponent(activeSlug) + '&user_id=eq.' + encodeURIComponent(user.id) + '&updated_at=eq.' + encodeURIComponent(plastAt), {
        method: 'PATCH', keepalive: true,
        headers: { apikey: cfg.supabaseAnonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: body
      });
    } catch (e) { /* the next load merges it */ }
  }

  async function startMine(slug) {
    // This browser's copy belongs to whoever synced it last: another person signing in here must not inherit it.
    var ownerKey = 'mc:' + slug + ':meuser', owner = null;
    try { owner = localStorage.getItem(ownerKey); } catch (e) {}
    pbase = loadPBase();
    if (owner && owner !== user.id) {
      var m = readMe(); MINE_KEYS.forEach(function (k) { delete m[k]; });
      try { localStorage.setItem(meKey(), JSON.stringify(m)); } catch (e) {}
      pbase = {}; if (onMine) onMine();
    }
    try { localStorage.setItem(ownerKey, user.id); } catch (e) {}
    await pullMine();
    psynced = true;
    if (pchannel) { try { client.removeChannel(pchannel); } catch (e) {} }
    pchannel = client.channel('mc-user-' + slug)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mc_user_state', filter: 'match_slug=eq.' + slug }, function (payload) {
        var row = payload.new, st = row && row.state;
        if (!st || !psynced || row.user_id !== user.id) return;
        if (same(st, pbase)) return;                       // the echo of our own write
        plastAt = row.updated_at;
        var merged = merge3(pbase, mineNow(), keepTalk(st));
        pbase = clone(st); savePBase();
        applyMine(merged);
        if (!same(merged, st)) scheduleMine(500);
      }).subscribe();
  }

  function persist(state) {
    if (!enabled || !user || !synced) return;
    if (same(localNow(base), base)) return;
    scheduleFlush(500, true);
  }

  // The tab is going away: a normal request may never finish, so send the
  // state in a keep-alive request that only applies if nobody wrote since.
  function flushOnExit() {
    if (!dirty || !synced || !user || !token || !lastAt || !activeSlug) return;
    var local = localNow(base);
    if (same(local, base)) return;
    var body = JSON.stringify({ state: local, updated_by: user.id, updated_by_name: name, updated_at: new Date().toISOString() });
    if (body.length > 60000) return;
    try {
      fetch(cfg.supabaseUrl + '/rest/v1/mc_match_state?match_slug=eq.' + encodeURIComponent(activeSlug) + '&updated_by=eq.' + encodeURIComponent(user.id) + '&updated_at=eq.' + encodeURIComponent(lastAt), {
        method: 'PATCH', keepalive: true,
        headers: { apikey: cfg.supabaseAnonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: body
      });
    } catch (e) { /* the next load merges it */ }
  }

  function attachGlobal() {
    if (attachedGlobal) return;
    attachedGlobal = true;
    document.addEventListener('visibilitychange', function () {
      if (!synced) return;
      if (document.visibilityState === 'hidden') { if (dirty) flush(); if (pdirty) flushMine(); }
      else { refresh(); refreshMine(); }
    });
    window.addEventListener('pagehide', function () { flushOnExit(); flushMineOnExit(); });
    window.addEventListener('online', function () { if (synced) { if (dirty) flush(); refresh(); } if (psynced) { if (pdirty) flushMine(); refreshMine(); } });
    window.addEventListener('focus', function () { if (synced) refresh(); refreshMine(); });
    client.auth.onAuthStateChange(function (ev, session) { token = (session && session.access_token) || ''; });
  }
  // Another device of the same account may have saved while
  // this tab sat in the background or offline.
  function refresh() {
    if (!synced || writing || Date.now() - lastPull < 5000) return;
    pull().catch(function (e) { console.warn(t('collab.syncFailed'), e); });
  }

  async function start(slug, localState, remoteCallback, mineCallback) {
    activeSlug = slug; onRemote = remoteCallback; onMine = mineCallback || null;
    getLocal = typeof localState === 'function' ? localState : function () { return localState; };
    if (!enabled) { emit(); return; }
    try {
      await ensureUser();
      if (!user) { emit(); return; }
      dropOtherUsersCopy(slug);
      base = loadBase();
      await loadFavourites();
      await pull();
      synced = true;
      attachGlobal();
      try { await startMine(slug); } catch (e) { console.warn('Gata de meci: private notes are not synced.', e); }
      client.channel('mc-state-' + slug)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'mc_match_state', filter: 'match_slug=eq.' + slug }, function (payload) {
          var st = payload.new && payload.new.state;
          if (!st || !synced || payload.new.updated_by !== user.id) return;
          if (same(st, base)) return;                    // the echo of our own write
          lastAt = payload.new.updated_at;
          var merged = merge3(base, localNow(st), st);
          base = clone(st); saveBase();
          applyToScreen(merged, payload.new.updated_by);
          if (!same(merged, st)) scheduleFlush(500, false);
        }).subscribe();
    } catch (e) {
      // Do not give up on sharing for the whole session after one failed
      // request: the local copy stays safe and the sync is tried again.
      console.warn('Gata de meci collaboration is unavailable.', e);
      if (++startTries <= 5) setTimeout(function () { start(slug, localState, remoteCallback); }, 5000 * startTries);
      else { enabled = false; emit(); }
    }
  }

  async function setName(value) {
    name = cleanName(value) || t('collab.defaultUser'); setLocalName(name); emit();
    if (user && activeSlug) {
      await client.from('mc_match_state').update({ updated_by_name: name }).eq('match_slug', activeSlug).eq('updated_by', user.id);
    }
  }

  function isFavourite(slug) {
    if (!enabled) {
      try { return !!JSON.parse(localStorage.getItem('mc:favourites') || '{}')[slug]; } catch (e) { return false; }
    }
    return !!favs[slug];
  }
  // `staleSlugs` (optional): the caller's own list of the user's currently
  // favourited slugs whose match has already been played -- callers know
  // this (they have fixtures.json's kickoff times), this module doesn't.
  // Adding a new favourite prunes those first instead of counting them
  // against FAV_LIMIT forever: a played match never gets un-favourited by
  // itself otherwise, so once someone hit 4 they could never favourite
  // anything again, even with nothing upcoming left in the list.
  async function toggleFavourite(slug) {
    if (!enabled) {
      var local = JSON.parse(localStorage.getItem('mc:favourites') || '{}');
      local[slug] = !local[slug]; localStorage.setItem('mc:favourites', JSON.stringify(local)); return !!local[slug];
    }
    await ensureUser();
    if (!user) throw new Error(t('collab.loginRequired'));
    if (user.is_anonymous) throw new Error(t('collab.guestNoFavourites'));
    if (favs[slug]) {
      var del = await client.from('mc_favourites').delete().eq('user_id', user.id).eq('match_slug', slug);
      if (del.error) throw del.error;
      delete favs[slug];
    } else {
      var ins = await client.from('mc_favourites').insert({ user_id: user.id, match_slug: slug });
      if (ins.error) throw ins.error;
      favs[slug] = true;
    }
    emit(); return !!favs[slug];
  }

  async function changes(slug) {
    if (!enabled) return [];
    var res = await client.from('mc_match_changes').select('display_name,summary,changed_at').eq('match_slug', slug).order('changed_at', { ascending: false }).limit(20);
    return res.error ? [] : (res.data || []);
  }

  async function ready() {
    if (!enabled) { emit(); return; }
    try { await ensureUser(); if (user) { await loadFavourites(); await loadPremium(); } } catch (e) { enabled = false; emit(); }
  }

  // Canonical cross-match entity (team/player/coach/referee), keyed by
  // `entityKey` -- 'af:<API-Football id>' for team/player/coach, or
  // 'name:<surname>[-<first-initial>]' for referees (API-Football gives no
  // referee id, so the surname is the closest thing to a stable identity —
  // see scripts/sync-referee-entities.mjs). See docs/supabase.sql,
  // mc_entities. Public read, no login required, since it replaces facts
  // that used to be copy-pasted into every match file that mentions the same
  // real person. Returns null on any failure (not configured, row missing,
  // offline) so callers keep using their embedded match-file copy as the
  // fallback — this is a read-through enhancement, never a hard dependency.
  async function getEntity(kind, entityKey) {
    if (!enabled || !entityKey) return null;
    try {
      var res = await client.from('mc_entities').select('base,overrides')
        .eq('kind', kind).eq('entity_key', entityKey).maybeSingle();
      if (res.error || !res.data) return null;
      var merged = Object.assign({}, res.data.base || {}, res.data.overrides || {});
      if (typeof merged.name === 'string') merged.name = decodeEntityText(merged.name);
      return merged;
    } catch (e) { return null; }
  }

  // Batched version of getEntity() -- one round trip for many keys (e.g. an
  // entire squad's worth of player entity keys) instead of one query per
  // player. Returns a map of entityKey -> merged entity (base || overrides);
  // keys with no row or that fail are simply absent from the map, same
  // fallback contract as getEntity().
  var ENTITY_CHARS = { apos: "'", quot: '"', amp: '&', lt: '<', gt: '>', nbsp: ' ' };
  function decodeEntityText(s) {
    return String(s).replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (m, n) { return String.fromCodePoint(parseInt(n, 10)); })
      .replace(/&(apos|quot|amp|lt|gt|nbsp);/g, function (m, n) { return ENTITY_CHARS[n]; });
  }

  async function getEntities(kind, entityKeys) {
    var keys = Array.from(new Set((entityKeys || []).filter(Boolean)));
    if (!enabled || !keys.length) return {};
    try {
      var res = await client.from('mc_entities').select('entity_key,base,overrides')
        .eq('kind', kind).in('entity_key', keys);
      if (res.error || !res.data) return {};
      var out = {};
      res.data.forEach(function (row) {
        var ov = Object.assign({}, row.overrides || {});
        // A player's display name is a private, per-user choice (see
        // match.js `mine.pname`); a shared `name` override written before that
        // change must not reach other users, so only the API name counts.
        if (kind === 'player') delete ov.name;
        var merged = Object.assign({}, row.base || {}, ov);
        // names synced while the API still sent HTML entities ("L. O&apos;Nien") are decoded on read
        if (typeof merged.name === 'string') merged.name = decodeEntityText(merged.name);
        out[row.entity_key] = merged;
      });
      return out;
    } catch (e) { return {}; }
  }

  // Only the accounts in mc_admins may write (supabase/public-launch.sql); for everybody else this does nothing and
  // their correction stays in their own copy of the match.
  // Writes ONE field of the shared `overrides` layer of an mc_entities row
  // (kind: 'coach' | 'player', entityKey: 'af:<id>') -- a user correction that
  // every match reading that entity picks up (getEntity/getEntities merge
  // base || overrides). value null/'' removes the override. Needs a signed-in
  // user (RLS: authenticated users update/insert). Logged to mc_entity_changes.
  // Resolves { ok } and never throws: callers treat it as best-effort.
  async function setEntityOverride(kind, entityKey, field, value, apiId) {
    if (!enabled || !user || !entityKey) return { ok: false, reason: 'offline' };
    try {
      var cur = await client.from('mc_entities').select('base,overrides').eq('kind', kind).eq('entity_key', entityKey).maybeSingle();
      if (cur.error) throw cur.error;
      var now = new Date().toISOString();
      var overrides = Object.assign({}, (cur.data && cur.data.overrides) || {});
      var clear = value == null || value === '';
      var oldVal = overrides[field] !== undefined ? overrides[field] : (((cur.data && cur.data.base) || {})[field]);
      if (clear) delete overrides[field]; else overrides[field] = value;
      var res = cur.data
        ? await client.from('mc_entities').update({ overrides: overrides, updated_by: user.id, updated_by_name: name, updated_at: now }).eq('kind', kind).eq('entity_key', entityKey)
        : await client.from('mc_entities').insert({ kind: kind, entity_key: entityKey, api_id: apiId == null ? null : apiId, base: {}, overrides: overrides, updated_by: user.id, updated_by_name: name, updated_at: now });
      if (res.error) throw res.error;
      await client.from('mc_entity_changes').insert({ kind: kind, entity_key: entityKey, field: field, old_value: oldVal === undefined ? null : oldVal, new_value: clear ? null : value, user_id: user.id, display_name: name || t('collab.defaultUser'), changed_at: now });
      return { ok: true };
    } catch (e) {
      console.warn('Could not save the shared ' + kind + ' ' + field + '.', e);
      return { ok: false, reason: 'error' };
    }
  }

  // Asks the `api-lineups` Edge Function (supabase/functions/api-lineups) for the
  // official lineups of one API-Football fixture. The function holds the API
  // key, so it never reaches the browser, and only answers signed-in users.
  // Resolves { ok: true, data } or { ok: false, reason } and never throws:
  // not_configured | not_signed_in | not_deployed | error.
  // `fallback` ({ kickoff, home, away, homeId, awayId }) lets the function ask ESPN instead when
  // API-Football cannot answer (daily limit used up, outage) or has not published yet.
  async function fetchApiLineups(fixtureId, fallback) {
    if (!enabled) return { ok: false, reason: 'not_configured' };
    if (!user) await ensureUser();
    if (!user) return { ok: false, reason: 'not_signed_in' };
    try {
      var res = await client.functions.invoke('api-lineups', { body: { fixture: fixtureId, fallback: fallback || undefined } });
      if (res.error) {
        var status = res.error.context && res.error.context.status;
        return { ok: false, reason: status === 404 ? 'not_deployed' : status === 401 ? 'not_signed_in' : 'error' };
      }
      return { ok: true, data: res.data };
    } catch (e) { return { ok: false, reason: 'error' }; }
  }

  // Live score + events of one API-Football fixture, written every ~30 s by the live-poll function (supabase/live.sql).
  // Public data: read with the anon key, no sign-in needed. Resolves { ok, fixture, events } (fixture null = nothing
  // recorded for it) or { ok: false, reason } and never throws.
  async function fetchLive(fixtureId) {
    if (!enabled) return { ok: false, reason: 'not_configured' };
    try {
      var fx = await client.from('mc_live_fixtures').select('*').eq('fixture_id', fixtureId).maybeSingle();
      if (fx.error) return { ok: false, reason: 'error' };
      if (!fx.data) return { ok: true, fixture: null, events: [] };
      var ev = await client.from('mc_live_events').select('*').eq('fixture_id', fixtureId).order('minute', { ascending: true, nullsFirst: false }).order('extra', { ascending: true, nullsFirst: true }).order('id', { ascending: true });
      if (ev.error) return { ok: false, reason: 'error' };
      return { ok: true, fixture: fx.data, events: ev.data || [] };
    } catch (e) { return { ok: false, reason: 'error' }; }
  }

  // Asks the database to start the delegation job for this match (supabase/delegations.sql). { ok, reason }
  async function requestDelegations(slug) {
    if (!enabled) return { ok: false, reason: 'not_configured' };
    if (!user) await ensureUser();
    if (!user) return { ok: false, reason: 'not_signed_in' };
    try {
      var res = await client.rpc('mc_request_delegations', { p_slug: slug });
      if (res.error) return { ok: false, reason: res.error.code === 'PGRST202' ? 'not_deployed' : 'error' };
      return res.data && typeof res.data === 'object' ? res.data : { ok: false, reason: 'error' };
    } catch (e) { return { ok: false, reason: 'error' }; }
  }

  window.MC_COLLAB = { configured: configured, ready: ready, start: start, persist: persist, persistMine: persistMine, setName: setName, sendMagicLink: sendMagicLink, signOut: signOut, status: status, isFavourite: isFavourite, toggleFavourite: toggleFavourite, loadFavourites: loadFavourites, requestPremium: requestPremium, changes: changes, getEntity: getEntity, getEntities: getEntities, setEntityOverride: setEntityOverride, fetchApiLineups: fetchApiLineups, requestDelegations: requestDelegations, fetchLive: fetchLive, lockLinkButton: lockLinkButton };
})();
