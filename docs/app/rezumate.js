/* Gata de meci — summaries page (rezumate.html).

   Two views over the official YouTube match summaries that scripts/build-highlights.mjs indexes:
     - "next matches": for each upcoming fixture, the latest summaries of its two teams (the preparation view);
     - "all": every indexed summary, newest first.
   Data: data/summaries.json (every summary), data/highlights.json (which summaries belong to each pack's form
   guide, per side), data/fixtures.json (the fixtures).

   Privacy: nothing is requested from YouTube until the user clicks a summary; the player is
   youtube-nocookie.com. When the owner does not allow embedding, only the link to YouTube is offered. */
(function () {
  'use strict';
  var I = window.MC_I18N;
  var t = I.t;
  var TZ = 'Europe/Bucharest';

  var sumDoc = null, hlDoc = null, fixtures = [];
  var tab = 'next';       // 'next' | 'all'
  var chip = '';          // selected competition (next) or channel key (all); '' = all
  var query = '';
  var byId = {};
  var loaded = false;
  var slug = (new URLSearchParams(location.search).get('m') || '').trim();   // ?m=<slug>: only this match
  var packDoc = null;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'onclick') n.onclick = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }
  function dayKey(date) {            // yyyy-mm-dd in Romanian time
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  }
  function longDay(key) {            // key = yyyy-mm-dd
    return new Date(key + 'T12:00:00Z').toLocaleDateString(I.localeTag(), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
  }
  function shortDay(key) {
    return new Date(key + 'T12:00:00Z').toLocaleDateString(I.localeTag(), { timeZone: 'UTC', day: 'numeric', month: 'short' });
  }
  function scoreOf(v) { return v.hs == null ? 'v' : v.hs + '–' + v.as; }   // some club channels publish no score
  function titleOf(v) { return v.home + '  ' + scoreOf(v) + '  ' + v.away; }
  function channelName(key) { var c = sumDoc && sumDoc.channels && sumDoc.channels[key]; return c ? c.name : ''; }
  // the filter/badge label: the Premier League has one channel per club, shown as one group
  function groupOf(key) { var c = sumDoc && sumDoc.channels && sumDoc.channels[key]; return c ? (c.group || c.name) : ''; }

  // ----- player -----

  function openVideo(v) {
    var back = el('div', { 'class': 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    var canEmbed = v.emb !== false;
    var stage = el('div', { 'class': 'stage' });
    if (canEmbed) {
      stage.appendChild(el('iframe', {
        src: 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(v.id) + '?autoplay=1&rel=0',
        title: t('hl.title'), allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
        allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin'
      }));
    } else {
      stage.appendChild(el('p', { 'class': 'note', text: t('hl.noEmbed') }));
    }
    var ch = channelName(v.ch);
    var m = el('div', { 'class': 'modal', role: 'dialog', 'aria-modal': 'true' }, [
      el('div', { 'class': 'modal-head' }, [
        el('div', {}, [
          el('h2', { text: titleOf(v) }),
          el('div', { 'class': 'sub', text: shortDay(dayKey(new Date(v.pub))) + (ch ? ' · ' + ch : '') })
        ]),
        el('button', { 'class': 'modal-close', type: 'button', text: '✕', 'aria-label': 'close', onclick: close })
      ]),
      stage,
      el('div', { 'class': 'modal-foot' }, [
        el('a', { href: 'https://www.youtube.com/watch?v=' + encodeURIComponent(v.id), target: '_blank', rel: 'noopener noreferrer', text: t('hl.open') + ' ↗' }),
        ch ? el('span', { text: t('hl.source', { name: ch }) }) : null
      ])
    ]);
    back.appendChild(m);
    document.body.appendChild(back);
  }

  function row(v, sub) {
    return el('button', { 'class': 'vid', type: 'button', title: t('hl.title'), 'aria-label': t('hl.title') + ': ' + titleOf(v), onclick: function () { openVideo(v); } }, [
      el('span', { 'class': 'vid-ico', text: '▶' }),
      el('span', { 'class': 'vid-main' }, [
        el('span', { 'class': 'vid-t', text: titleOf(v) }),
        sub ? el('span', { 'class': 'vid-s', text: sub }) : null
      ])
    ]);
  }

  // ----- next matches -----

  function upcoming() {
    var today = dayKey(new Date());
    return fixtures.filter(function (f) {
      return f.date >= today && hlDoc.bySlug && hlDoc.bySlug[f.slug];
    }).sort(function (a, b) { return String(a.kickoff).localeCompare(String(b.kickoff)); });
  }

  // the latest two summaries of one side of a fixture (the form guide is newest first)
  function latestTwo(f, side) {
    var rows = (hlDoc.bySlug[f.slug] && hlDoc.bySlug[f.slug][side]) || [];
    var out = [];
    for (var i = 0; i < rows.length && out.length < 2; i++) {
      var v = byId[rows[i].id];
      if (v) out.push({ v: v, d: rows[i].d });
    }
    return out;
  }

  function teamCol(name, items) {
    var col = el('div', { 'class': 'fx-team' }, [el('h3', { text: name })]);
    if (!items.length) col.appendChild(el('div', { 'class': 'none', text: t('sum.none') }));
    items.forEach(function (it) { col.appendChild(row(it.v, shortDay(it.d))); });
    return col;
  }

  function renderNext(host) {
    var list = upcoming();
    var comps = [];
    list.forEach(function (f) { if (comps.indexOf(f.comp) < 0) comps.push(f.comp); });
    drawChips(comps.map(function (c) { return { key: c, label: c }; }));
    var q = norm(query);
    list = list.filter(function (f) {
      return (!chip || f.comp === chip) && (!q || norm(f.home).indexOf(q) >= 0 || norm(f.away).indexOf(q) >= 0);
    });
    var lastDay = '';
    list.forEach(function (f) {
      if (f.date !== lastDay) { host.appendChild(el('div', { 'class': 'day', text: longDay(f.date) })); lastDay = f.date; }
      host.appendChild(el('div', { 'class': 'fx' }, [
        el('div', { 'class': 'fx-head' }, [
          el('a', { 'class': 'fx-title', href: 'match.html?m=' + encodeURIComponent(f.slug), text: f.home + ' – ' + f.away }),
          el('span', { 'class': 'fx-meta', text: [f.comp, f.round, f.ko].filter(Boolean).join(' · ') })
        ]),
        el('div', { 'class': 'fx-cols' }, [teamCol(f.home, latestTwo(f, 'home')), teamCol(f.away, latestTwo(f, 'away'))])
      ]));
    });
    return list.length;
  }

  // ----- all summaries -----

  function renderAll(host) {
    var groups = [];
    Object.keys(sumDoc.channels || {}).forEach(function (k) { var g = groupOf(k); if (g && groups.indexOf(g) < 0) groups.push(g); });
    drawChips(groups.map(function (g) { return { key: g, label: g }; }));
    var q = norm(query);
    // a match can be on both clubs' channels (Premier League) and in a normal and an extended cut (some with a score, some without): list it once
    var kept = {}, keep = {};
    sumDoc.videos.forEach(function (v) {
      var k = [v.home, v.away].join('|'), at = Date.parse(v.pub), arr = kept[k] || (kept[k] = []);
      var dup = arr.filter(function (o) { return Math.abs(Date.parse(o.pub) - at) < 6 * 864e5; })[0];
      if (!dup) { arr.push(v); keep[v.id] = 1; return; }
      if (dup.x && !v.x) { delete keep[dup.id]; arr[arr.indexOf(dup)] = v; keep[v.id] = 1; }
    });
    var list = sumDoc.videos.filter(function (v) {
      return keep[v.id] && (!chip || groupOf(v.ch) === chip) && (!q || norm(v.home).indexOf(q) >= 0 || norm(v.away).indexOf(q) >= 0);
    });
    var lastDay = '', box = null;
    list.forEach(function (v) {
      var d = dayKey(new Date(v.pub));
      if (d !== lastDay) {
        host.appendChild(el('div', { 'class': 'day', text: longDay(d) }));
        box = el('div', { 'class': 'list' });
        host.appendChild(box);
        lastDay = d;
      }
      var r = row(v, null);
      if (groups.length > 1) r.appendChild(el('span', { 'class': 'vid-b', text: groupOf(v.ch) }));
      box.appendChild(r);
    });
    return list.length;
  }

  // ----- one match (?m=slug): every summary of the form guide of both teams, newest first -----

  function renderMatch(host) {
    drawChips([]);
    var rows = hlDoc.bySlug && hlDoc.bySlug[slug];
    var tm = packDoc && packDoc.teams;
    var fx = fixtures.filter(function (f) { return f.slug === slug; })[0] || {};
    var names = { home: (tm && tm.home && tm.home.name) || fx.home || '', away: (tm && tm.away && tm.away.name) || fx.away || '' };
    function items(side) {
      var out = [], seen = {};
      ((rows && rows[side]) || []).forEach(function (e) {
        if (seen[e.id] || !byId[e.id]) return;
        seen[e.id] = 1;
        out.push({ v: byId[e.id], d: e.d });
      });
      return out;
    }
    var a = items('home'), b = items('away');
    var comp = (packDoc && packDoc.competition) || {};
    var kick = (packDoc && packDoc.kickoff) || fx.kickoff || '';
    var when = kick ? shortDay(dayKey(new Date(kick))) : '';
    document.getElementById('pageTitle').textContent = names.home && names.away ? names.home + ' – ' + names.away : t('sum.title');
    document.getElementById('pageIntro').textContent = [comp.name || fx.comp, comp.round || fx.round, when].filter(Boolean).join(' · ') + (a.length + b.length ? ' — ' + t('sum.matchIntro') : '');
    if (!a.length && !b.length) return 0;
    host.appendChild(el('div', { 'class': 'fx' }, [el('div', { 'class': 'fx-cols' }, [teamCol(names.home, a), teamCol(names.away, b)])]));
    return a.length + b.length;
  }

  // ----- chrome -----

  function drawChips(items) {
    var host = document.getElementById('chips');
    host.innerHTML = '';
    if (items.length < 2) { chip = ''; return; }
    if (chip && !items.some(function (i) { return i.key === chip; })) chip = '';
    host.appendChild(el('button', { 'class': 'chip' + (chip ? '' : ' on'), type: 'button', text: t('sum.all'), onclick: function () { chip = ''; render(); } }));
    items.forEach(function (i) {
      host.appendChild(el('button', { 'class': 'chip' + (chip === i.key ? ' on' : ''), type: 'button', text: i.label, onclick: function () { chip = i.key; render(); } }));
    });
  }

  function drawTabs() {
    var host = document.getElementById('tabs');
    host.innerHTML = '';
    [['next', t('sum.tabNext')], ['all', t('sum.tabAll')]].forEach(function (p) {
      host.appendChild(el('button', {
        'class': 'tab', type: 'button', role: 'tab', 'aria-selected': tab === p[0] ? 'true' : 'false', text: p[1],
        onclick: function () { tab = p[0]; chip = ''; render(); }
      }));
    });
  }

  function render() {
    document.title = 'Gata de meci — ' + t('sum.title');
    document.getElementById('pageTitle').textContent = t('sum.title');
    document.getElementById('pageIntro').textContent = t('sum.intro');
    var back = document.getElementById('backLink');
    back.textContent = slug ? t('sum.backMatch') : t('sum.back');
    back.href = slug ? 'match.html?m=' + encodeURIComponent(slug) : 'index.html';
    document.getElementById('tabs').hidden = !!slug;
    document.querySelector('.filters').hidden = !!slug;
    document.getElementById('query').placeholder = t('sum.search');
    if (!slug) drawTabs();
    var host = document.getElementById('content');
    host.innerHTML = '';
    var empty = document.getElementById('empty');
    var foot = document.getElementById('foot');
    if (!loaded) { empty.hidden = true; return; }
    if (!sumDoc || !hlDoc) {
      empty.hidden = false; empty.textContent = t('sum.loadError');
      return;
    }
    var n = slug ? renderMatch(host) : tab === 'next' ? renderNext(host) : renderAll(host);
    empty.hidden = n > 0;
    empty.textContent = slug ? t('sum.emptyMatch') : t('sum.empty');
    var when = sumDoc.updated ? new Date(sumDoc.updated).toLocaleString(I.localeTag(), { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    foot.textContent = t('sum.footer') + (when ? ' ' + t('sum.updated', { when: when }) : '');
    var donateUrl = (window.PM_CONFIG && window.PM_CONFIG.donateUrl) || '';
    if (donateUrl.indexOf('https://') === 0) foot.textContent += ' ' + t('donate.note');
  }

  function getJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }

  function init() {
    document.getElementById('langSwitchHost').appendChild(I.switcherEl(render));
    document.getElementById('themeSwitchHost').appendChild(window.MC_THEME.toggleEl());
    window.addEventListener('mc-lang-changed', render);
    var q = document.getElementById('query');
    q.addEventListener('input', function () { query = q.value; render(); });
    var donateUrl = (window.PM_CONFIG && window.PM_CONFIG.donateUrl) || '';
    if (donateUrl.indexOf('https://') === 0) {
      var donate = document.getElementById('donateLink');
      donate.hidden = false; donate.href = donateUrl;
      donate.textContent = '☕ ' + t('donate.button'); donate.title = t('donate.note');
    }
    Promise.all([getJson('data/summaries.json'), getJson('data/highlights.json'), getJson('data/fixtures.json'),
      slug && /^[a-z0-9-]+$/.test(slug) ? getJson('data/matches/' + slug + '.json') : Promise.resolve(null)]).then(function (r) {
      sumDoc = r[0]; hlDoc = r[1]; fixtures = Array.isArray(r[2]) ? r[2] : []; packDoc = r[3];
      if (sumDoc && Array.isArray(sumDoc.videos)) sumDoc.videos.forEach(function (v) { byId[v.id] = v; });
      else sumDoc = null;
      loaded = true;
      render();
    });
    render();
  }
  init();
})();
