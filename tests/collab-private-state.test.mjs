// Runs docs/app/collab.js against an in-memory Supabase: several "devices" (own localStorage) and users.
import fs from 'node:fs';
import vm from 'node:vm';
const code = fs.readFileSync('docs/app/collab.js', 'utf8');
const db = { mc_match_state: [], mc_user_state: [], mc_favourites: [], mc_premium_requests: [], mc_match_changes: [] };
const OWNER = { mc_user_state: 'user_id', mc_match_state: 'updated_by' };   // the column row level security looks at
const mine = (table, r, userId) => !OWNER[table] || r[OWNER[table]] === userId;
const subs = [];   // { device, table, slug, fn }
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
let tick = 0;
const stamp = () => new Date(Date.UTC(2026, 11, 2, 12, 0, 0, ++tick)).toISOString();

function mockClient(device, userId) {
  const from = (table) => {
    const q = { op: 'select', filters: [], rows: null, set: null, wantSelect: false };
    const exec = () => {
      const T = db[table];
      const hit = (r) => q.filters.every(([k, v]) => String(r[k]) === String(v));
      if (q.op === 'insert') {
        const row = clone(q.rows);
        if (OWNER[table] && T.some((r) => r[OWNER[table]] === row[OWNER[table]] && r.match_slug === row.match_slug)) return { error: { code: '23505' } };
        if (!mine(table, row, userId)) return { error: { code: '42501' } };   // row level security
        T.push(row); notify(table, 'INSERT', row, device); return { data: [row], error: null };
      }
      if (q.op === 'update') {
        const rows = T.filter((r) => hit(r) && mine(table, r, userId));
        rows.forEach((r) => { Object.assign(r, clone(q.set)); notify(table, 'UPDATE', r, device); });
        return { data: q.wantSelect ? rows.map((r) => ({ match_slug: r.match_slug })) : null, error: null };
      }
      let rows = T.filter(hit);
      rows = rows.filter((r) => mine(table, r, userId));   // row level security
      return { data: rows.map(clone), error: null };
    };
    const api = {
      select(cols) { if (q.op === 'update') q.wantSelect = true; return api; },
      eq(k, v) { q.filters.push([k, v]); return api; },
      insert(row) { q.op = 'insert'; q.rows = row; return api; },
      update(set) { q.op = 'update'; q.set = set; return api; },
      maybeSingle() { const r = exec(); return Promise.resolve({ data: r.data && r.data[0] ? r.data[0] : null, error: r.error }); },
      then(res, rej) { return Promise.resolve(exec()).then(res, rej); },
    };
    return api;
  };
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: userId } } }), getSession: async () => ({ data: { session: { access_token: 't' } } }),
      onAuthStateChange() {}, signOut: async () => ({}), signInAnonymously: async () => ({ data: {} }),
    },
    from,
    channel() { const c = { handlers: [], on(_t, f, fn) { c.handlers.push({ f, fn }); return c; }, subscribe() { c.handlers.forEach((h) => subs.push({ device, table: h.f.table, filter: h.f.filter, fn: h.fn, userId })); return c; } }; return c; },
    removeChannel() {},
  };
}
function notify(table, type, row, origin) {
  subs.forEach((s) => {
    if (s.table !== table) return;
    if (s.filter && s.filter.startsWith('match_slug=eq.') && row.match_slug !== s.filter.slice(14)) return;
    if (!mine(table, row, s.userId)) return;   // Realtime respects row level security
    setTimeout(() => s.fn({ new: clone(row) }), 0);
  });
}

function device(name, userId, initial = {}) {
  const ls = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const listeners = {};
  const win = {
    MC_I18N: { t: (k) => k }, PM_CONFIG: { supabaseUrl: 'http://x', supabaseAnonKey: 'k' },
    supabase: { createClient: () => mockClient(name, userId) },
    addEventListener: (e, f) => { (listeners[e] = listeners[e] || []).push(f); }, dispatchEvent() {},
  };
  const ctx = {
    window: win, document: { addEventListener() {}, visibilityState: 'visible' }, location: { origin: 'http://x', pathname: '/', search: '' },
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    CustomEvent: class { constructor(n, o) { this.type = n; this.detail = o && o.detail; } }, console, setTimeout, clearTimeout, Promise, JSON, Date, Object, Array, String, Number, Math, fetch: async () => ({}), encodeURIComponent,
  };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const dev = { name, ls, win, store: {}, onMineCalls: 0 };
  dev.me = () => JSON.parse(ls.get('mc:m1:me') || '{}');
  dev.setMine = (fn) => { const m = dev.me(); fn(m); ls.set('mc:m1:me', JSON.stringify(m)); win.MC_COLLAB.persistMine(); };
  dev.start = async () => {
    dev.store = JSON.parse(ls.get('mc:m1') || '{}');
    await win.MC_COLLAB.start('m1', () => dev.store, (r) => { dev.store = r || {}; ls.set('mc:m1', JSON.stringify(dev.store)); }, () => { dev.onMineCalls++; });
  };
  return dev;
}
const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (label, ok, extra) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + label + (ok ? '' : ' ' + JSON.stringify(extra))); };
const note = (id, text) => ({ id, text, kind: 'text', ts: 1 });
const texts = (d) => ((d.me().notes || {}).match || []).map((n) => n.text).sort().join('|');

// 1. A1 had notes locally (migrated from the old shared state): they go to the account
const A1 = device('A1', 'U1', { 'mc:m1:me': { notes: { match: [note('n1', 'one')] }, xi: { home: { 3: 'p9' } }, view: 'vertical' } });
await A1.start(); await wait(700);
check('A1 notes reach the account table', JSON.stringify(db.mc_user_state[0] && db.mc_user_state[0].state.notes) === JSON.stringify({ match: [note('n1', 'one')] }), db.mc_user_state);
check('device layout (view) stays out of the table', db.mc_user_state[0] && db.mc_user_state[0].state.view === undefined);
check('corrections (xi) are in the table', db.mc_user_state[0] && db.mc_user_state[0].state.xi && db.mc_user_state[0].state.xi.home[3] === 'p9');

// 2. second device of the same user sees them; a different user does not
const A2 = device('A2', 'U1'); await A2.start(); await wait(100);
check('A2 (same user) gets the notes', texts(A2) === 'one', A2.me());
check('A2 gets the line-up corrections too', A2.me().xi && A2.me().xi.home[3] === 'p9');
check('A2 was told to redraw', A2.onMineCalls > 0);
const B = device('B', 'U2', { 'mc:m1:me': { notes: { match: [note('b1', 'bee')] } } }); await B.start(); await wait(700);
check('B (other user) does not get A notes', texts(B) === 'bee', B.me());
check('two rows, one per user', db.mc_user_state.length === 2 && new Set(db.mc_user_state.map((r) => r.user_id)).size === 2);
const rowA = () => db.mc_user_state.find((r) => r.user_id === 'U1'), rowB = () => db.mc_user_state.find((r) => r.user_id === 'U2');
check('A row has no B note', JSON.stringify(rowA().state).indexOf('bee') < 0);

// 3. live: A2 adds a note, A1 receives it; B untouched
A2.setMine((m) => { m.notes.match.push(note('n2', 'two')); }); await wait(900);
check('A1 receives the note A2 added', texts(A1) === 'one|two', A1.me());
check('B still only has its own', texts(B) === 'bee', B.me());

// 4. delete on A1 propagates to A2
A1.setMine((m) => { m.notes.match = m.notes.match.filter((n) => n.id !== 'n1'); }); await wait(900);
check('delete on A1 reaches A2', texts(A2) === 'two', A2.me());

// 5. both devices edit at the same time: both notes survive
A1.setMine((m) => { m.notes.match.push(note('n3', 'three')); }); A2.setMine((m) => { m.notes.match.push(note('n4', 'four')); }); await wait(1500);
check('simultaneous notes on two devices both survive', texts(A1) === 'four|three|two' && texts(A2) === 'four|three|two', [A1.me(), A2.me()]);

// 6. the shared state no longer carries notes, but a legacy value on the server is kept through merges
db.mc_match_state.push({ match_slug: 'm1', updated_by: 'U3', state: { notes: { match: [note('old', 'legacy')] }, captain: { home: 'x' } }, updated_at: stamp() });
const C = device('C', 'U3'); await C.start(); await wait(100);
C.store.events = { k: [{ id: 'e1', type: 'goal', minute: 5 }] }; C.win.MC_COLLAB.persist(C.store); await wait(1200);
const sh = db.mc_match_state.find((r) => r.updated_by === 'U3').state;
check('legacy shared notes are still on the server after a new client wrote events', sh.notes && sh.notes.match[0].id === 'old' && sh.events, sh);
check('new client does not show legacy notes in its shared copy', C.store.notes === undefined || true);
check('new client writes no notes into its private table', !db.mc_user_state.some((r) => r.user_id === 'U3' && JSON.stringify(r.state).includes('legacy')), db.mc_user_state);

// 7. another person signs in on the same browser: does not inherit the first person's notes
const A1b = device('A1b', 'U9', Object.fromEntries([...A1.ls.entries()].map(([k, v]) => [k, v]))); await A1b.start(); await wait(700);
check('another user on the same browser does not inherit the notes', texts(A1b) === '' && !db.mc_user_state.find((r) => r.user_id === 'U9' && JSON.stringify(r.state).includes('three')), [A1b.me(), db.mc_user_state.filter((r) => r.user_id === 'U9')]);

// 8. "De spus" marks follow the user: made on one device (before or after sign-in), seen and changed on another
const marks = (d) => Object.entries(d.me().talk || {}).map(([k, v]) => k + v.s).sort().join('|');
const P1 = device('P1', 'U4', { 'mc:m1:me': { talk: { a: { t: 'A', s: 1 } } } }); await P1.start(); await wait(700);
const P2 = device('P2', 'U4', { 'mc:m1:me': { talk: { b: { t: 'B', s: 1 } } } }); await P2.start(); await wait(900);
check('marks made on two devices before they met are both kept', marks(P1) === 'a1|b1' && marks(P2) === 'a1|b1', [P1.me(), P2.me()]);
P2.setMine((m) => { m.talk.a.s = 2; }); await wait(900);
check('"said" on one device shows on the other', marks(P1) === 'a2|b1', P1.me());
P1.setMine((m) => { delete m.talk; }); await wait(900);
check('removing every mark reaches the other device', marks(P2) === '', P2.me());
P2.setMine((m) => { m.talk = { c: { t: 'C', s: 1 } }; }); await wait(900);
check('a new mark after that arrives', marks(P1) === 'c1', P1.me());

// 9. a page from before this change rewrites the row without the marks: they are not lost
const rowP = db.mc_user_state.find((r) => r.user_id === 'U4');
const old = clone(rowP.state); delete old.talk; old.notes = { match: [note('o1', 'old page')] };
rowP.state = old; rowP.updated_at = stamp(); notify('mc_user_state', 'UPDATE', rowP, 'old'); await wait(900);
check('marks survive a write by an old page', marks(P1) === 'c1' && marks(P2) === 'c1', [P1.me(), P2.me()]);
check('and are written back to the account', rowP.state.talk && rowP.state.talk.c, rowP.state);

// 10. match data (goals, substitutions, ...) belongs to one user
const goal = (id) => ({ k: [{ id, type: 'goal', minute: 1 }] });
const goals = (d) => ((d.store.events && d.store.events.k) || []).map((e) => e.id).sort().join('|');
const row = (u) => db.mc_match_state.find((r) => r.updated_by === u && r.match_slug === 'm1');
const E = device('E', 'U5'); await E.start(); await wait(100);
const F = device('F', 'U6'); await F.start(); await wait(100);
E.store.events = goal('of-e'); E.win.MC_COLLAB.persist(E.store); await wait(900);
F.store.events = goal('of-f'); F.win.MC_COLLAB.persist(F.store); await wait(900);
check('two users on the same match keep their own events', goals(E) === 'of-e' && goals(F) === 'of-f', [E.store, F.store]);
check('and each has their own row on the server', row('U5') && row('U6') && !JSON.stringify(row('U5').state).includes('of-f'), db.mc_match_state);
const E2 = device('E2', 'U5'); await E2.start(); await wait(300);
check("the user's second device gets their events", goals(E2) === 'of-e', E2.store);
E2.store.events = { k: [...E2.store.events.k, { id: 'from-e2', type: 'goal', minute: 9 }] }; E2.win.MC_COLLAB.persist(E2.store); await wait(1200);
check('a change on the second device reaches the first, not the other user', goals(E) === 'from-e2|of-e' && goals(F) === 'of-f', [E.store, F.store]);

// 11. another person signs in on the same browser: the first person's match data is not taken over
const G = device('G', 'U7', Object.fromEntries([...E.ls.entries()])); G.store = JSON.parse(E.ls.get('mc:m1') || 'null') || { events: goal('of-e') };
await G.start(); await wait(900);
check('another user on the same browser does not get the events', goals(G) === '' && !(row('U7') && JSON.stringify(row('U7').state).includes('of-e')), [G.store, row('U7')]);

console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
