/* Streaks and the scorer card, computed from what a pack already holds (form.recent, season numbers) and today's
   goals. No requests. Everything here may be read out on air, so whatever cannot be checked is left out:
     - a player is counted only when the name in a match event fits exactly one squad player;
     - a match whose goal events do not add up to its score (a shoot-out stored as goals, a missing event) ends the
       list used for scorers;
     - a run that fills the whole list is marked "open": it is at least that long;
     - the season total is given only when the numbers are certainly from before today's match and include the last
       one played.
   Used by app/match.js; tested by tests/streaks.test.mjs. */
(function (root) {
  'use strict';

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  // "c ronaldo" fits "cristiano ronaldo"
  function fits(short, full) {
    var m = /^([a-z]) (.+)$/.exec(short);
    return !!m && full.charAt(0) === m[1] && full.slice(-(m[2].length + 1)) === ' ' + m[2];
  }

  function matcher(squad) {
    var list = (squad || []).map(function (p) { return { p: p, n: norm(p.name) }; });
    return function (name) {
      var want = norm(name);
      if (!want) return null;
      var hits = list.filter(function (x) { return x.n === want; });
      if (!hits.length) hits = list.filter(function (x) { return fits(want, x.n) || fits(x.n, want); });
      return hits.length === 1 ? hits[0].p : null;
    };
  }

  // the matches played before the day of this one, newest first
  function before(recent, kickoff) {
    var day = String(kickoff || '').slice(0, 10);
    return (recent || []).filter(function (m) { return m && m.date && (!day || m.date < day); });
  }

  function goalsOf(m) {
    var p = /^\s*(\d+)\s*-\s*(\d+)/.exec(String(m.score || ''));
    return p ? { us: +p[1], them: +p[2] } : null;
  }

  function run(list, ok) {
    var n = 0;
    while (n < list.length && ok(list[n])) n++;
    return n;
  }

  var RESULT = {
    wins: function (g) { return g.us > g.them; },
    unbeaten: function (g) { return g.us >= g.them; },
    losses: function (g) { return g.us < g.them; },
    winless: function (g) { return g.us <= g.them; }
  };
  var GOALS = {
    scored: function (g) { return g.us > 0; },
    blank: function (g) { return g.us === 0; },
    cleanSheets: function (g) { return g.them === 0; },
    conceded: function (g) { return g.them > 0; }
  };

  // venue: 'H' or 'A', where this team plays today
  function teamStreaks(recent, venue) {
    var out = [];
    function collect(list, at, min) {
      var scores = list.map(goalsOf);
      var len = function (test) { return run(scores, function (g) { return !!g && test(g); }); };
      var add = function (kind, n) {
        var s = { kind: kind, n: n, open: n === list.length };
        if (at) s.venue = at;
        out.push(s);
      };
      var wins = len(RESULT.wins), unbeaten = len(RESULT.unbeaten), losses = len(RESULT.losses), winless = len(RESULT.winless);
      if (wins >= 3) add('wins', wins);
      if (unbeaten >= min && unbeaten > wins) add('unbeaten', unbeaten);
      if (losses >= 3) add('losses', losses);
      if (winless >= 3 && winless > losses) add('winless', winless);
      if (at) return;
      [['scored', 5], ['blank', 2], ['cleanSheets', 2], ['conceded', 5]].forEach(function (k) {
        var n = len(GOALS[k[0]]);
        if (n >= k[1]) add(k[0], n);
      });
    }
    var all = recent || [];
    collect(all, null, 5);
    if (venue === 'H' || venue === 'A') collect(all.filter(function (m) { return m.homeAway === venue; }), venue, 3);
    return out;
  }

  function reliable(m) {
    var g = goalsOf(m);
    if (!g) return false;
    var count = function (side) {
      return (m.events || []).filter(function (e) { return e.side === side && (e.type === 'goal' || e.type === 'owngoal'); }).length;
    };
    return count('us') === g.us && count('opp') === g.them;
  }
  function reliableList(recent) {
    var list = recent || [];
    return list.slice(0, run(list, reliable));
  }

  // for every squad player: his goals in each match of the list
  function scorers(list, squad) {
    var find = matcher(squad), byPlayer = new Map();
    list.forEach(function (m, i) {
      (m.events || []).forEach(function (e) {
        if (e.side !== 'us' || e.type !== 'goal') return;
        var p = find(e.player);
        if (!p) return;
        if (!byPlayer.has(p)) byPlayer.set(p, list.map(function () { return 0; }));
        byPlayer.get(p)[i]++;
      });
    });
    return byPlayer;
  }
  function tally(player, per) {
    var inRow = run(per, function (x) { return x > 0; });
    return { player: player, inRow: inRow, open: inRow === per.length, goals: per.reduce(function (a, b) { return a + b; }, 0), matches: per.length };
  }

  function playerStreaks(recent, squad) {
    var out = [];
    scorers(reliableList(recent), squad).forEach(function (per, player) {
      var s = tally(player, per);
      if (s.inRow >= 2 || s.goals >= 3) out.push(s);
    });
    return out.sort(function (a, b) { return b.inRow - a.inRow || b.goals - a.goals; });
  }

  // o: { player, squad, recent (form.recent), kickoff, statsAt, today (his goals in this match) }
  function scorerCard(o) {
    var past = before(o.recent, o.kickoff), list = reliableList(past);
    var per = null;
    scorers(list, o.squad).forEach(function (counts, p) {
      if (p === o.player || (o.player.apiId != null && p.apiId === o.player.apiId)) per = counts;
    });
    var s = tally(o.player, per || list.map(function () { return 0; }));
    var st = o.player.stats, day = String(o.kickoff || '').slice(0, 10);
    var fresh = !!(st && st.sameComp && st.goals != null && o.statsAt && o.statsAt <= day && past.length && past[0].date < o.statsAt);
    return {
      today: o.today,
      season: fresh ? st.goals + o.today : null,
      run: s.inRow >= 1 ? { n: s.inRow + 1, open: s.open } : null,
      window: { goals: s.goals + o.today, matches: s.matches + 1 }
    };
  }

  // manual: goals the user logged; live: goals from the live feed. Both [{ key, minute }] and both describe the same
  // match, so per player the longer of the two is taken rather than the sum. Latest scorer first.
  function todayGoals(manual, live) {
    var by = new Map();
    [manual || [], live || []].forEach(function (list, source) {
      list.forEach(function (g) {
        if (!by.has(g.key)) by.set(g.key, [[], []]);
        by.get(g.key)[source].push(g.minute);
      });
    });
    var out = [];
    by.forEach(function (both, key) {
      var minutes = (both[1].length > both[0].length ? both[1] : both[0]).slice()
        .sort(function (a, b) { return (a || 0) - (b || 0); });
      out.push({ key: key, goals: minutes.length, minutes: minutes });
    });
    var last = function (x) { return x.minutes[x.minutes.length - 1] || 0; };
    return out.sort(function (a, b) { return last(b) - last(a); });
  }

  root.MC_STREAKS = { matcher: matcher, before: before, teamStreaks: teamStreaks, playerStreaks: playerStreaks, scorerCard: scorerCard, todayGoals: todayGoals };
})(typeof window !== 'undefined' ? window : globalThis);
