/* Gata de meci — tactics page (tactica.html?m=<slug>).

   For each team of the match: the starting XI of its last 3 results, drawn from the API-Football grid
   ("row:column", row 1 = goalkeeper, columns counted from the team's own left), the formation it started
   with, and the substitutions written out as text.

   The substitutions are deliberately NOT drawn: the source gives who came on for whom and when, not where
   the team lined up afterwards, so a drawing after the changes would show something nobody verified.
   Without a grid (a result stored before the grid was kept) the XI is laid out from the formation and the
   order of the list, and the card says so. */
(function () {
  'use strict';
  var I = window.MC_I18N;
  var t = I.t;
  var slug = (new URLSearchParams(location.search).get('m') || '').trim();
  var doc = null, loaded = false;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  function shortDay(key) {
    return new Date(key + 'T12:00:00Z').toLocaleDateString(I.localeTag(), { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  }

  // the three most recent results of a team that have a starting XI, newest first
  function latest(team) {
    var rows = (team && team.form && team.form.recent) || [];
    return rows.filter(function (r) { return r && r.lineups && r.lineups.us && r.lineups.us.length; })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })
      .slice(0, 3);
  }

  // x/y (percent of the pitch) for every player; y = 0 is the opponent's goal, the goalkeeper is at the bottom
  function layout(xi, formation) {
    var gridOf = function (p) { var m = /^(\d+):(\d+)$/.exec(p.grid || ''); return m ? { r: +m[1], c: +m[2] } : null; };
    var rows = {}, exact = xi.length === 11 && xi.every(function (p) { return gridOf(p); });
    if (exact) {
      xi.forEach(function (p) { var g = gridOf(p); (rows[g.r] = rows[g.r] || []).push({ p: p, c: g.c }); });
    } else {
      // no grid: lines from the formation ("4-3-3" -> 1,4,3,3), listed right to left, drawn left to right
      var counts = [1].concat(String(formation || '').split('-').map(function (x) { return parseInt(x, 10) || 0; }).filter(Boolean));
      if (counts.reduce(function (a, b) { return a + b; }, 0) !== xi.length) counts = null;
      if (!counts) return null;
      var at = 0;
      counts.forEach(function (n, i) {
        var line = xi.slice(at, at + n).reverse();
        rows[i + 1] = line.map(function (p, j) { return { p: p, c: j + 1 }; });
        at += n;
      });
    }
    var keys = Object.keys(rows).map(Number).sort(function (a, b) { return a - b; });
    var out = [];
    keys.forEach(function (r, idx) {
      var line = rows[r].sort(function (a, b) { return a.c - b.c; });
      var y = keys.length === 1 ? 50 : 90 - idx * (76 / (keys.length - 1));
      line.forEach(function (e, j) { out.push({ p: e.p, x: (j + 1) / (line.length + 1) * 100, y: y, gk: r === keys[0] }); });
    });
    return { spots: out, exact: exact };
  }

  function surname(name) {
    var s = String(name || '').trim();
    var parts = s.split(/\s+/);
    if (parts.length > 1 && /^[A-ZÀ-Ý]\.$/.test(parts[0])) return parts.slice(1).join(' ');
    return parts.length > 2 ? parts.slice(-2).join(' ') : s;
  }

  function pitch(l) {
    var p = el('div', { 'class': 'pitch', role: 'img' }, [el('div', { 'class': 'box top' }), el('div', { 'class': 'box bot' })]);
    l.spots.forEach(function (s) {
      var node = el('div', { 'class': 'pl' + (s.gk ? ' gk' : ''), style: 'left:' + s.x.toFixed(1) + '%;top:' + s.y.toFixed(1) + '%' }, [
        el('div', { 'class': 'dot', text: s.p.number != null ? String(s.p.number) : '' }),
        el('div', { 'class': 'nm', text: surname(s.p.name) })
      ]);
      p.appendChild(node);
    });
    return p;
  }

  function subsList(r) {
    var subs = (r.events || []).filter(function (e) { return e.type === 'sub' && e.side === 'us'; })
      .sort(function (a, b) { return (a.minute || 0) - (b.minute || 0); });
    var box = el('div', { 'class': 'subs' }, [el('h3', { text: t('tac.subs') })]);
    if (!subs.length) { box.appendChild(el('div', { 'class': 'none', text: t('tac.noSubs') })); return box; }
    var ul = el('ul');
    subs.forEach(function (e) {
      var li = el('li');
      li.appendChild(el('span', { 'class': 'min', text: (e.minute != null ? e.minute + '\u2019' : '') }));
      li.appendChild(document.createTextNode(t('tac.sub', { 'in': e.playerIn || '?', out: e.playerOut || '?' })));
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  function card(r) {
    var l = layout(r.lineups.us, r.formation && r.formation.us);
    var where = r.homeAway === 'H' ? t('tac.home') : t('tac.away');
    var kids = [
      el('div', { 'class': 'card-head' }, [
        el('div', { 'class': 'card-t' }, [
          el('span', { 'class': 'res ' + (r.result || ''), text: r.result || '' }),
          el('span', { text: t('tac.vs') + ' ' + r.opp + ' ' + r.score })
        ]),
        el('div', { 'class': 'card-s', text: [shortDay(r.date), where, r.comp].filter(Boolean).join(' · ') })
      ]),
      el('div', { 'class': 'card-f' }, [
        r.formation && r.formation.us ? el('span', { 'class': 'fm', text: r.formation.us }) : null,
        r.formation && r.formation.opp ? el('span', { text: t('tac.oppFormation', { f: r.formation.opp }) }) : null
      ])
    ];
    if (l) {
      kids.push(pitch(l));
      if (!l.exact) kids.push(el('div', { 'class': 'approx', text: t('tac.noGrid') }));
    } else {
      kids.push(el('div', { 'class': 'approx', text: t('tac.noLayout') }));
    }
    kids.push(subsList(r));
    return el('div', { 'class': 'card' }, kids);
  }

  function team(side) {
    var tm = doc.teams[side];
    var rows = latest(tm);
    var sec = el('section', { 'class': 'team' }, [el('h2', { text: tm.name })]);
    if (!rows.length) { sec.appendChild(el('div', { 'class': 'approx', text: t('tac.none') })); return sec; }
    sec.appendChild(el('div', { 'class': 'cards' }, rows.map(card)));
    return sec;
  }

  function render() {
    document.title = 'Gata de meci — ' + t('tac.title');
    document.getElementById('pageTitle').textContent = t('tac.title');
    var back = document.getElementById('backLink');
    back.textContent = slug ? t('tac.backMatch') : t('tac.back');
    back.href = slug ? 'match.html?m=' + encodeURIComponent(slug) : 'index.html';
    var host = document.getElementById('content');
    host.innerHTML = '';
    var empty = document.getElementById('empty');
    var intro = document.getElementById('pageIntro');
    var foot = document.getElementById('foot');
    intro.textContent = t('tac.intro');
    foot.textContent = '';
    if (!loaded) { empty.hidden = true; return; }
    if (!doc || !doc.teams) { empty.hidden = false; empty.textContent = t(slug ? 'tac.loadError' : 'tac.noMatch'); return; }
    empty.hidden = true;
    var comp = doc.competition || {};
    var head = doc.teams.home.name + ' – ' + doc.teams.away.name;
    document.getElementById('pageTitle').textContent = t('tac.title') + ': ' + head;
    intro.textContent = [comp.name, comp.round].filter(Boolean).join(' · ') + (comp.name || comp.round ? ' — ' : '') + t('tac.intro');
    host.appendChild(team('home'));
    host.appendChild(team('away'));
    foot.textContent = t('tac.footer');
    var donateUrl = (window.PM_CONFIG && window.PM_CONFIG.donateUrl) || '';
    if (donateUrl.indexOf('https://') === 0) foot.textContent += ' ' + t('donate.note');
  }

  function init() {
    document.getElementById('langSwitchHost').appendChild(I.switcherEl(render));
    document.getElementById('themeSwitchHost').appendChild(window.MC_THEME.toggleEl());
    window.addEventListener('mc-lang-changed', render);
    var donateUrl = (window.PM_CONFIG && window.PM_CONFIG.donateUrl) || '';
    if (donateUrl.indexOf('https://') === 0) {
      var donate = document.getElementById('donateLink');
      donate.hidden = false; donate.href = donateUrl;
      donate.textContent = '☕ ' + t('donate.button'); donate.title = t('donate.note');
    }
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) { loaded = true; render(); return; }
    render();
    fetch('data/matches/' + slug + '.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      .then(function (j) { doc = j; loaded = true; render(); });
  }
  init();
})();
