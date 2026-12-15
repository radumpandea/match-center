import assert from 'node:assert/strict';
import { CHANNELS, parseTitle, parsePlTitle, parseLaLiga, parseSerieA, parseUefaTitle, sim, findVideo, resolvePack } from '../scripts/lib/highlights.mjs';

// ---- titles (real ones from the two official channels) ----
assert.deepEqual(parseTitle('Rapid București vs UTA Arad 2 - 2 | REZUMAT'), { home: 'Rapid București', away: 'UTA Arad', hs: 2, as: 2 });
assert.deepEqual(parseTitle('RAPID - SLOBOZIA 4-1 | REZUMAT'), { home: 'RAPID', away: 'SLOBOZIA', hs: 4, as: 1 });
assert.deepEqual(parseTitle("OLYMPIQUE LYONNAIS - OLYMPIQUE DE MARSEILLE (1-2) | Week 14 - Ligue 1 McDonald's 26/27"),
  { home: 'OLYMPIQUE LYONNAIS', away: 'OLYMPIQUE DE MARSEILLE', hs: 1, as: 2 });
assert.deepEqual(parseTitle("PARIS SAINT-GERMAIN - PARIS FOOTBALL CLUB (2-0) | Week 14 - Ligue 1 McDonald's 26/27"),
  { home: 'PARIS SAINT-GERMAIN', away: 'PARIS FOOTBALL CLUB', hs: 2, as: 0 });
// not a match video
assert.equal(parseTitle('Gol Alexandru Dobre vs UTA Arad - Etapa 19 #superliga #football'), null);
assert.equal(parseTitle("Highlights Week 14 | Ligue 1 McDonald's 26/27"), null);
assert.equal(parseTitle("All goals Week 14 | Ligue 1 McDonald's 26/27"), null);
assert.equal(parseTitle('Always in style 🤸 #football #ligue1'), null);

// Liga 2 (Prima Sport's channel): "REZUMAT | A - B 1-1 | Liga 2, Etapa 17, 2026-2027"
assert.deepEqual(parseTitle('REZUMAT | Poli Timișoara - CSM Slatina 1-1 | Liga 2, Etapa 17, 2026-2027'), { home: 'Poli Timișoara', away: 'CSM Slatina', hs: 1, as: 1 });
assert.deepEqual(parseTitle('REZUMAT | Metalul Buzău - CSM Reșița 5-0 | Liga 2, Etapa 17, 2026-2027'), { home: 'Metalul Buzău', away: 'CSM Reșița', hs: 5, as: 0 });
const liga2 = CHANNELS.find((c) => c.key === 'liga2');
assert.ok(liga2.accept('REZUMAT | CS Afumați - FC Bihor 0-1 | Liga 2, Etapa 17, 2026-2027'));
// the same channel's SuperLiga and other videos are not taken (Superliga comes from the league's own channel)
assert.ok(!liga2.accept('REZUMAT | Rapid - UTA 2-2 | Etapa 19, SuperLiga, 2026 - 2027'));
assert.ok(!liga2.accept('GOOOL! Oțelul - Petrolul 1-0. Pedro Nuno deschide scorul din lovitură de la 11 metri'));
// the league channel's own titles are unaffected by the leading-REZUMAT rule
assert.equal(CHANNELS.find((c) => c.key === 'superliga').accept('Rapid București vs UTA Arad 2 - 2 | REZUMAT'), true);

// ---- name similarity: our API-Football names vs the channel's names ----
const same = [
  ['Oţelul', 'Oțelul Galați'], ['Rapid', 'Rapid București'], ['CFR 1907 Cluj', 'CFR Cluj'], ['Arges Pitesti', 'FC Argeș'],
  ['Csikszereda', 'FK Csikszereda'], ['Sepsi OSK Sfantu Gheorghe', 'Sepsi OSK'], ['Universitatea Craiova', 'U Craiova 1948'],
  ['Dinamo Bucuresti', 'Dinamo București'], ['Farul Constanta', 'Farul Constanța'], ['FC Botosani', 'FC Botoșani'],
  ['Paris Saint Germain', 'PARIS SAINT-GERMAIN'], ['Paris FC', 'PARIS FOOTBALL CLUB'], ['Lyon', 'OLYMPIQUE LYONNAIS'],
  ['Marseille', 'OLYMPIQUE DE MARSEILLE'], ['Stade Brestois 29', 'Brest'], ['Estac Troyes', 'ESTAC TROYES'], ['Rennes', 'STADE RENNAIS'],
  // Liga 2: the channel's short names vs ours
  ['FC Politehnica Timisoara', 'Poli Timișoara'], ['CSA Steaua Bucureşti', 'Steaua'], ['CS Dinamo București', 'CS Dinamo'],
  ['Bihor Oradea', 'FC Bihor'], ['Viitorul Şelimbăr', 'Șelimbăr'], ['Dumbrăviţa', 'CSC Dumbrăvița'], ['Slatina', 'CSM Slatina'],
  ['CSM Ramnicu Valcea', 'SCM Râmnicu Vâlcea'], ['CSM Satu Mare', 'CSM Olimpia Satu Mare'], ['CS Afumati', 'CS Afumați'],
  ['Popești-Leordeni', 'SC Popești-Leordeni'], ['Chindia Targoviste', 'Chindia Târgoviște'], ['Metaloglobus', 'Metaloglobus'],
  ['Strasbourg', 'RC STRASBOURG ALSACE'], ['Le Havre', 'LE HAVRE AC'], ['Le Mans', 'LE MANS FC'], ['Lille', 'LOSC LILLE']
];
for (const [a, b] of same) assert.ok(sim(a, b) >= 0.5, `${a} ~ ${b}: ${sim(a, b)}`);
const different = [
  ['Metalul Buzău', 'Metaloglobus'], ['CSM Slatina', 'Chindia Târgoviște'], ['Gloria Bistrița', 'CSM Reșița'],
  ['Unirea Slobozia', 'Viitorul Șelimbăr'], ['CS Dinamo București', 'CSA Steaua Bucureşti'],
  ['Paris Saint Germain', 'PARIS FOOTBALL CLUB'], ['Paris FC', 'PARIS SAINT-GERMAIN'], ['CFR 1907 Cluj', 'Universitatea Cluj'],
  ['Dinamo Bucuresti', 'Rapid București'], ['Le Havre', 'Le Mans'], ['Universitatea Craiova', 'Universitatea Cluj']
];
for (const [a, b] of different) assert.ok(sim(a, b) < 0.5, `${a} !~ ${b}: ${sim(a, b)}`);

// ---- finding the video of a form-guide entry ----
const videos = [
  { id: 'rapid-uta', pub: '2026-12-13T21:30:00Z', ch: 'superliga', home: 'Rapid București', away: 'UTA Arad', hs: 2, as: 2 },
  { id: 'otelul-petrolul', pub: '2026-12-14T19:00:00Z', ch: 'superliga', home: 'Oțelul Galați', away: 'Petrolul Ploiești', hs: 1, as: 0 },
  { id: 'ucluj-cfr', pub: '2026-12-10T20:00:00Z', ch: 'superliga', home: 'Universitatea Cluj', away: 'CFR Cluj', hs: 2, as: 0 },
  { id: 'psg-pfc', pub: '2026-12-13T22:00:00Z', ch: 'ligue1', home: 'PARIS SAINT-GERMAIN', away: 'PARIS FOOTBALL CLUB', hs: 2, as: 0 },
  { id: 'lyon-om', pub: '2026-12-13T23:00:00Z', ch: 'ligue1', home: 'OLYMPIQUE LYONNAIS', away: 'OLYMPIQUE DE MARSEILLE', hs: 1, as: 2 }
];
videos.push({ id: 'poli-slatina', pub: '2026-12-13T20:00:00Z', ch: 'liga2', home: 'Poli Timișoara', away: 'CSM Slatina', hs: 1, as: 1 },
  { id: 'steaua-slobozia', pub: '2026-12-02T20:00:00Z', ch: 'liga2', home: 'Steaua', away: 'Unirea Slobozia', hs: 0, as: 1 });
const find = (team, e, ch) => (findVideo(videos, team, e, ch) || {}).id || null;

assert.equal(find('Rapid', { date: '2026-12-13', opp: 'Uta Arad', homeAway: 'H', score: '2-2' }, 'superliga'), 'rapid-uta');
assert.equal(find('Uta Arad', { date: '2026-12-13', opp: 'Rapid', homeAway: 'A', score: '2-2' }, 'superliga'), 'rapid-uta');
// score is "this team first": Oțelul at home 1-0; Petrolul away lost 0-1
assert.equal(find('Oţelul', { date: '2026-12-14', opp: 'Petrolul Ploiesti', homeAway: 'H', score: '1-0' }, 'superliga'), 'otelul-petrolul');
assert.equal(find('Petrolul Ploiesti', { date: '2026-12-14', opp: 'Oţelul', homeAway: 'A', score: '0-1' }, 'superliga'), 'otelul-petrolul');
// the same match seen from the wrong side of the score must not match
assert.equal(find('Petrolul Ploiesti', { date: '2026-12-14', opp: 'Oţelul', homeAway: 'A', score: '1-0' }, 'superliga'), null);
// wrong home/away flag with an asymmetric score: no video
assert.equal(find('Oţelul', { date: '2026-12-14', opp: 'Petrolul Ploiesti', homeAway: 'A', score: '1-0' }, 'superliga'), null);
// Cluj vs Cluj: the two clubs must not be confused
assert.equal(find('CFR 1907 Cluj', { date: '2026-12-10', opp: 'Universitatea Cluj', homeAway: 'A', score: '0-2' }, 'superliga'), 'ucluj-cfr');
assert.equal(find('Universitatea Cluj', { date: '2026-12-10', opp: 'CFR 1907 Cluj', homeAway: 'H', score: '2-0' }, 'superliga'), 'ucluj-cfr');
assert.equal(find('CFR 1907 Cluj', { date: '2026-12-10', opp: 'Universitatea Craiova', homeAway: 'A', score: '0-2' }, 'superliga'), null);
// PSG and Paris FC
assert.equal(find('Paris Saint Germain', { date: '2026-12-13', opp: 'Paris FC', homeAway: 'H', score: '2-0' }, 'ligue1'), 'psg-pfc');
assert.equal(find('Paris FC', { date: '2026-12-13', opp: 'Paris Saint Germain', homeAway: 'A', score: '0-2' }, 'ligue1'), 'psg-pfc');
// another competition's channel is never used
assert.equal(find('Paris Saint Germain', { date: '2026-12-13', opp: 'Paris FC', homeAway: 'H', score: '2-0' }, 'superliga'), null);
// dates: too early / too late
assert.equal(find('Rapid', { date: '2026-12-01', opp: 'Uta Arad', homeAway: 'H', score: '2-2' }, 'superliga'), null);
assert.equal(find('Rapid', { date: '2026-12-13', opp: 'Uta Arad', homeAway: 'H', score: '2-1' }, 'superliga'), null);
// neutral ground: either orientation
assert.equal(find('Lyon', { date: '2026-12-13', opp: 'Marseille', homeAway: 'N', score: '1-2' }, 'ligue1'), 'lyon-om');

// ---- a whole pack ----
const pack = {
  teams: {
    home: { name: 'Rapid', form: { recent: [
      { date: '2026-12-13', opp: 'Uta Arad', homeAway: 'H', comp: 'Liga I', score: '2-2' },
      { date: '2026-12-13', opp: 'Uta Arad', homeAway: 'H', comp: 'Cupa României', score: '2-2' },   // other competition
      { date: '2026-11-01', opp: 'Farul Constanta', homeAway: 'A', comp: 'Liga I', score: '1-0' } // no video
    ] } },
    away: { name: 'Lyon', form: { recent: [{ date: '2026-12-13', opp: 'Marseille', homeAway: 'H', comp: 'Ligue 1', score: '1-2' }] } }
  }
};
assert.deepEqual(resolvePack(pack, videos), {
  home: [{ d: '2026-12-13', s: '2-2', id: 'rapid-uta', ch: 'superliga' }],
  away: [{ d: '2026-12-13', s: '1-2', id: 'lyon-om', ch: 'ligue1' }]
});
assert.deepEqual(resolvePack({}, videos), { home: [], away: [] });


// Liga 2
assert.equal(find('FC Politehnica Timisoara', { date: '2026-12-12', opp: 'Slatina', homeAway: 'H', score: '1-1' }, 'liga2'), 'poli-slatina');
assert.equal(find('Slatina', { date: '2026-12-12', opp: 'FC Politehnica Timisoara', homeAway: 'A', score: '1-1' }, 'liga2'), 'poli-slatina');
assert.equal(find('CSA Steaua Bucureşti', { date: '2026-12-01', opp: 'Unirea Slobozia', homeAway: 'H', score: '0-1' }, 'liga2'), 'steaua-slobozia');
assert.equal(find('CSA Steaua Bucureşti', { date: '2026-12-01', opp: 'Unirea Slobozia', homeAway: 'H', score: '1-0' }, 'liga2'), null);

// ---- Premier League: club channels, free-form titles (real ones) ----
const pl = (t, o) => parsePlTitle(t, o);
const P = (home, away, hs, as, x = false) => ({ home, away, hs, as, x });
assert.deepEqual(pl('ODEGAARD, HAVERTZ & BRUNO SEND US SIX POINTS CLEAR | HIGHLIGHTS | Arsenal vs Bournemouth (4-1) '), P('Arsenal', 'Bournemouth', 4, 1));
assert.deepEqual(pl('EXTENDED HIGHLIGHTS | 50 ARSENAL GOALS FOR ODEGAARD | Arsenal vs Bournemouth (4-1) l PL'), P('Arsenal', 'Bournemouth', 4, 1, true));
assert.deepEqual(pl('GABRIEL SCORES EQUALISER IN NORTH LONDON DERBY | HIGHLIGHTS | Tottenham vs Arsenal (1-1) | PL'), P('Tottenham', 'Arsenal', 1, 1));
assert.deepEqual(pl('BRIAN MADJO WITH THE WINNER | Aston Villa 2-1 Everton | Premier League Highlights'), P('Aston Villa', 'Everton', 2, 1));
assert.deepEqual(pl('Havertz, Odegaard and Guimarães score for Gunners in defeat | Arsenal 4-1 AFC Bournemouth'), P('Arsenal', 'Bournemouth', 4, 1));
assert.deepEqual(pl('Manchester City 3-3 Chelsea | HIGHLIGHTS - Extended | Premier League 26/27'), P('Manchester City', 'Chelsea', 3, 3, true));
assert.deepEqual(pl('EXTENDED HIGHLIGHTS | MATETA BRACE ⚽️🇫🇷 | Crystal Palace 2 - 1 Manchester United | Premier League'), P('Crystal Palace', 'Manchester United', 2, 1, true));
assert.deepEqual(pl('UNBEATEN At Home At Christmas! 🔥 Hull City 2-0 Tottenham Hotspur | Premier League Highlights'), P('Hull City', 'Tottenham', 2, 0));
assert.deepEqual(pl('HIGHLIGHTS | Man City 3-3 Chelsea | City fight back twice in six-goal thriller'), P('Manchester City', 'Chelsea', 3, 3));
assert.deepEqual(pl('Crystal Palace 2-1 Man Utd | Extended Highlights'), P('Crystal Palace', 'Manchester United', 2, 1, true));
assert.deepEqual(pl('Sunderland 2-2 Nottingham Forest | Premier League | Highlights 📺'), P('Sunderland', 'Nottingham Forest', 2, 2));
assert.deepEqual(pl('Nottingham Forest 0-0 Brighton & Hove Albion | Premier League | Highlights 📺'), P('Nottingham Forest', 'Brighton', 0, 0));
assert.deepEqual(pl('Highlights: Liverpool 0-0 Leeds United | Premier League Draw at Anfield'), P('Liverpool', 'Leeds', 0, 0));
assert.deepEqual(pl('Tottenham 1-1 Fulham | Premier League Highlights'), P('Tottenham', 'Fulham', 1, 1));
assert.deepEqual(pl("Marmoush's first goal! | Spurs 3-1 Coventry City | Premier League Highlights"), P('Tottenham', 'Coventry', 3, 1));
assert.deepEqual(pl('Sunderland AFC 2-2 Nottingham Forest | Extended Premier League Highlights'), P('Sunderland', 'Nottingham Forest', 2, 2, true));
// Newcastle: no dash, "United" is part of the name
assert.deepEqual(pl('Ipswich Town 0 Newcastle United 3 | Premier League Highlights'), P('Ipswich', 'Newcastle', 0, 3));
assert.deepEqual(pl('Newcastle United 2 Manchester United 1 | EXTENDED Premier League Highlights'), P('Newcastle', 'Manchester United', 2, 1, true));
// Ipswich: "TOWN" is the club, only on its own channel
assert.deepEqual(pl('HIGHLIGHTS | TOWN 0 NEWCASTLE 3', { town: true }), P('Ipswich', 'Newcastle', 0, 3));
assert.deepEqual(pl('HIGHLIGHTS | MAN CITY 3 TOWN 2', { town: true }), P('Manchester City', 'Ipswich', 3, 2));
assert.deepEqual(pl('HIGHLIGHTS | SPURS 2 TOWN 0', { town: true }), P('Tottenham', 'Ipswich', 2, 0));
assert.equal(pl('HIGHLIGHTS | Grimsby Town v Brighton | FA Youth Cup', { noScore: true }), null);
assert.equal(pl('HIGHLIGHTS | TOWN 0 NEWCASTLE 3'), null);          // "town" means nothing on another club's channel
// no score in the title: only for the channels that publish them, and only as a Premier League match
const noScore = { noScore: true };
assert.deepEqual(pl('HIGHLIGHTS | Brighton v Everton | Premier League', noScore), P('Brighton', 'Everton', null, null));
assert.deepEqual(pl('EXTENDED HIGHLIGHTS | Brighton v Everton | Premier League', noScore), P('Brighton', 'Everton', null, null, true));
assert.deepEqual(pl('BRIGHTON v EVERTON | Premier League highlights', noScore), P('Brighton', 'Everton', null, null));
assert.deepEqual(pl('Everton v Coventry City | Premier League highlights ▶️🔵', noScore), P('Everton', 'Coventry', null, null));
assert.deepEqual(pl('HIGHLIGHTS | Chelsea v Brighton  | Premier League', noScore), P('Chelsea', 'Brighton', null, null));
assert.equal(pl('BRIGHTON v EVERTON | Premier League highlights'), null);                       // not on a channel that allows it
assert.equal(pl('EVERTON v NEWCASTLE | Carabao Cup highlights', noScore), null);               // other competition
assert.equal(pl('HIGHLIGHTS | Brighton v Everton | FA Youth Cup', noScore), null);
assert.equal(pl('Aston Villa knock Coventry for SIX 🔥 | Coventry City v Aston Villa | Highlights'), null);   // no score, no "Premier League"
assert.equal(pl('HIGHLIGHTS | Brighton v Everton', noScore), null);                            // no "Premier League" in the title
// not the club's own men's league match
assert.equal(pl('Aston Villa 0-5 Man Utd U21s | Highlights | Premier League 2 | The Academy'), null);
assert.equal(pl('Cobham Next Gen vs Wolves U21 | HIGHLIGHTS | Premier League 2 | 2026-27'), null);
assert.equal(pl('Sunderland AFC U21s 4 - 2 Ipswich U21s | PL2 Highlights'), null);
assert.equal(pl('Coventry City 1-3 Aston Villa | Carabao Cup Extended Highlights'), null);
assert.equal(pl('Hull City 2-0 Tottenham Hotspur | Sergej Jakirović\'s Post-Match Reaction'), null);
assert.equal(pl('Fernandez-Pardo shines against Ipswich 🇧🇪✨ Match Cam 🎥 Ipswich 0 Newcastle United 3'), null);
assert.equal(pl('OLISE MASTERCLASS 🪄🔥  | Crystal Palace 4-0 Manchester United | Classic Premier League Highlights'), null);
assert.equal(pl('Durham Women 1-2 Nottingham Forest Women | Barclays WSL2 Highlights'), null);
assert.equal(pl('Chelsea 0-3 PSG (AGG 2-8) | HIGHLIGHTS | Champions League 2025/26'), null);
assert.equal(pl('Highlights | Man Utd 1-1 RB Leipzig | UEFA Champions League'), null);
assert.equal(pl('Jagiellonia Białystok 2-2 Crystal Palace | UEFA Europa League Highlights'), null);
assert.equal(pl('WEST LONDON IS RED & WHITE! 🐝 Brentford BEAT Fulham 2-0! | MATCH HIGHLIGHTS'), null);   // no way to tell who was at home
assert.equal(pl('50 ARSENAL GOALS! Every Martin Odegaard Goal For The Gunners'), null);

// the channels themselves
const plChannels = CHANNELS.filter((c) => c.club);
assert.equal(plChannels.length, 20);
assert.ok(plChannels.every((c) => c.comps[0] === 'Premier League' && /^UC[\w-]{22}$/.test(c.channelId)));
assert.equal(new Set(plChannels.map((c) => c.key)).size, 20);
const bha = CHANNELS.find((c) => c.key === 'pl-brighton'), ips = CHANNELS.find((c) => c.key === 'pl-ipswich'), mun = CHANNELS.find((c) => c.key === 'pl-manchester-united');
assert.ok(bha && ips && mun);
assert.equal(bha.parse('HIGHLIGHTS | Brighton v Newcastle | Premier League').hs, null);
assert.equal(mun.parse('HIGHLIGHTS | Brighton v Newcastle | Premier League'), null);   // Man Utd's channel never takes unscored titles
assert.equal(ips.parse('HIGHLIGHTS | TOWN 2 VILLA 2').away, 'Aston Villa');

// finding the summary of a PL form-guide entry: own club channel only, score checked when there is one
const plv = [
  { id: 'ars-bou', pub: '2026-12-14T20:00:00Z', ch: 'pl-arsenal', home: 'Arsenal', away: 'Bournemouth', hs: 4, as: 1 },
  { id: 'ars-bou-x', pub: '2026-12-15T09:00:00Z', ch: 'pl-arsenal', home: 'Arsenal', away: 'Bournemouth', hs: 4, as: 1, x: 1 },
  { id: 'bou-ars', pub: '2026-12-14T20:30:00Z', ch: 'pl-bournemouth', home: 'Arsenal', away: 'Bournemouth', hs: 4, as: 1 },
  { id: 'bha-eve-x', pub: '2026-12-14T21:00:00Z', ch: 'pl-brighton', home: 'Brighton', away: 'Everton', hs: null, as: null, x: 1 },
  { id: 'bha-eve', pub: '2026-12-14T20:00:00Z', ch: 'pl-brighton', home: 'Brighton', away: 'Everton', hs: null, as: null },
  { id: 'eve-bha', pub: '2026-12-14T20:00:00Z', ch: 'pl-everton', home: 'Brighton', away: 'Everton', hs: null, as: null },
  { id: 'bha-new', pub: '2026-11-28T20:00:00Z', ch: 'pl-brighton', home: 'Brighton', away: 'Newcastle', hs: null, as: null }
];
const findPl = (team, e, ch) => (findVideo(plv, team, e, ch) || {}).id || null;
// the normal cut wins over the extended one
assert.equal(findPl('Arsenal', { date: '2026-12-13', opp: 'Bournemouth', homeAway: 'H', score: '4-1' }, 'pl-arsenal'), 'ars-bou');
// the score must still agree, in both directions
assert.equal(findPl('Arsenal', { date: '2026-12-13', opp: 'Bournemouth', homeAway: 'H', score: '4-2' }, 'pl-arsenal'), null);
assert.equal(findPl('Bournemouth', { date: '2026-12-13', opp: 'Arsenal', homeAway: 'A', score: '1-4' }, 'pl-bournemouth'), 'bou-ars');
assert.equal(findPl('Bournemouth', { date: '2026-12-13', opp: 'Arsenal', homeAway: 'A', score: '4-1' }, 'pl-bournemouth'), null);
// no score in the title: names, order and upload date decide
assert.equal(findPl('Brighton', { date: '2026-12-13', opp: 'Everton', homeAway: 'H', score: '1-0' }, 'pl-brighton'), 'bha-eve');
assert.equal(findPl('Everton', { date: '2026-12-13', opp: 'Brighton', homeAway: 'A', score: '0-1' }, 'pl-everton'), 'eve-bha');
assert.equal(findPl('Brighton', { date: '2026-12-13', opp: 'Everton', homeAway: 'A', score: '0-1' }, 'pl-brighton'), null);   // wrong ground
assert.equal(findPl('Brighton', { date: '2026-11-27', opp: 'Newcastle', homeAway: 'H', score: '2-2' }, 'pl-brighton'), 'bha-new');
assert.equal(findPl('Brighton', { date: '2026-11-10', opp: 'Newcastle', homeAway: 'H', score: '2-2' }, 'pl-brighton'), null);   // too early
assert.equal(findPl('Brighton', { date: '2026-12-13', opp: 'Chelsea', homeAway: 'H', score: '2-0' }, 'pl-brighton'), null);
// whole pack: each team uses its own club's channel
const plVideos = plv;
const plPack = { teams: {
  home: { name: 'Brighton', form: { recent: [
    { date: '2026-12-13', opp: 'Everton', homeAway: 'H', comp: 'Premier League', score: '1-0' },
    { date: '2026-12-13', opp: 'Everton', homeAway: 'H', comp: 'UEFA Europa League', score: '1-0' }] } },
  away: { name: 'Arsenal', form: { recent: [{ date: '2026-12-13', opp: 'Bournemouth', homeAway: 'H', comp: 'Premier League', score: '4-1' }] } }
} };
assert.deepEqual(resolvePack(plPack, plVideos), {
  home: [{ d: '2026-12-13', s: '1-0', id: 'bha-eve', ch: 'pl-brighton' }],
  away: [{ d: '2026-12-13', s: '4-1', id: 'ars-bou', ch: 'pl-arsenal' }]
});
// a club with no channel of its own gets nothing, even though the other club's channel carries the match
assert.deepEqual(resolvePack({ teams: { home: { name: 'Wolves', form: { recent: [{ date: '2026-12-13', opp: 'Arsenal', homeAway: 'A', comp: 'Premier League', score: '0-4' }] } }, away: {} } }, plVideos), { home: [], away: [] });

// ---- La Liga, Serie A, UEFA competitions ----
assert.deepEqual(parseLaLiga('REAL MADRID 5 - 0 CA OSASUNA | HIGHLIGHTS LALIGA EA SPORTS'), { home: 'REAL MADRID', away: 'CA OSASUNA', hs: 5, as: 0 });
assert.deepEqual(parseLaLiga('MÁLAGA CF 0 - 6 FC BARCELONA | RESUMEN LALIGA EA SPORTS'), { home: 'MÁLAGA CF', away: 'FC BARCELONA', hs: 0, as: 6 });
assert.equal(parseLaLiga('FC BARCELONA 4-3 REAL MADRID 2024/25 | Extended Highlights'), null);
assert.equal(parseLaLiga('REAL MADRID 3 - 4 FC BARCELONA 2013/14 FULL MATCH'), null);
assert.equal(parseLaLiga('REFCAM FC Barcelona vs Real Madrid'), null);
assert.deepEqual(parseSerieA('Absolute Scenes in Turin | JUVENTUS-MONZA | HIGHLIGHTS | Serie A 2026/27'), { home: 'JUVENTUS', away: 'MONZA', hs: null, as: null, x: false });
assert.deepEqual(parseSerieA('NAPOLI-MILAN 1-1 | EXTENDED HIGHLIGHTS | SERIE A 2026/27'), { home: 'NAPOLI', away: 'MILAN', hs: 1, as: 1, x: true });
assert.deepEqual(parseSerieA('HELLAS VERONA-INTER | HIGHLIGHTS | Serie A 2026/27'), { home: 'HELLAS VERONA', away: 'INTER', hs: null, as: null, x: false });
assert.equal(parseSerieA('Mulattieri Sends Verona Through! | CAGLIARI-VERONA | HIGHLIGHTS | Coppa Italia Frecciarossa 2026/27'), null);
assert.equal(parseSerieA('ATALANTA-JUVENTUS 3-0 | HIGHLIGHTS | La Dea Through With Ease | Coppa Italia Frecciarossa 2025/26'), null);
const dazn = (x) => parseUefaTitle(x, ['UEFA Champions League'], /matchday|spieltag|hinspiel|r[uü]ckspiel|\bleg\b|round|play-?off|final|achtel|viertel|halb/i);
const rtl = (x) => parseUefaTitle(x, ['UEFA Europa League', 'UEFA Europa Conference League'], /highlights/i);
const C = 'UEFA Champions League';
assert.deepEqual(dazn('Wirtz goal not enough: Liverpool FC - FC Porto | Matchday 6 | UEFA Champions League | DAZN'), { home: 'Liverpool FC', away: 'FC Porto', hs: null, as: null, comp: C });
assert.deepEqual(dazn('Mbappé & Co. off to a flying start: Arsenal vs. Real Madrid | Matchday 6 | UEFA Champions League | DAZN Highlights'), { home: 'Arsenal', away: 'Real Madrid', hs: null, as: null, comp: C });
assert.deepEqual(dazn('Real Betis vs. Como 1907 | Matchday 6 | UEFA Champions League | DAZN Highlights'), { home: 'Real Betis', away: 'Como 1907', hs: null, as: null, comp: C });
assert.deepEqual(dazn('Traumtor! Messi trifft Guardiola mitten ins Herz: PSG - Man City 2:0 | UEFA Champions League | DAZN Finale'), { home: 'PSG', away: 'Man City', hs: 2, as: 0, comp: C });
assert.equal(dazn('Stunning Goal! Alvarez Silences the Bernabéu | UEFA Champions League | DAZN'), null);
assert.equal(dazn('Superstars vs. Rising Star: Paris Saint-Germain vs. Aston Villa | UEFA Super Cup | DAZN'), null);
assert.equal(dazn('Goal of the night: Arsenal vs. Real Madrid | UEFA Champions League | DAZN'), null);
assert.deepEqual(rtl('Brighton & Hove Albion vs. AS Monaco - Highlights | UEFA Conference League | RTL Sport'), { home: 'Brighton & Hove Albion', away: 'AS Monaco', hs: null, as: null, comp: 'UEFA Europa Conference League' });
assert.deepEqual(rtl('Samsunspor vs. Rayo Vallecano | Highlights | UEFA Conference League | RTL Sport'), { home: 'Samsunspor', away: 'Rayo Vallecano', hs: null, as: null, comp: 'UEFA Europa Conference League' });
assert.equal(rtl('AC Milan vs. AFC Sunderland - Highlights | UEFA Europa League | RTL Sport').comp, 'UEFA Europa League');
assert.equal(rtl('[Video Title] | [Format/League] | RTL Sport'), null);
assert.equal(rtl('Bayern vs. Leipzig - Highlights | Bundesliga | RTL Sport'), null);
const same2 = [
  ['Atletico Madrid', 'ATLÉTICO DE MADRID'], ['Barcelona', 'FC BARCELONA'], ['Osasuna', 'CA OSASUNA'], ['Espanyol', 'RCD ESPANYOL'], ['Celta Vigo', 'CELTA'],
  ['Racing Santander', 'R. RACING CLUB'], ['Deportivo La Coruna', 'RC DEPORTIVO'], ['Alaves', 'DEPORTIVO ALAVÉS'], ['Malaga', 'MÁLAGA CF'],
  ['Athletic Club', 'ATHLETIC CLUB'], ['Real Betis', 'REAL BETIS'], ['Rayo Vallecano', 'RAYO VALLECANO'],
  ['AC Milan', 'MILAN'], ['Inter', 'INTER'], ['Hellas Verona', 'VERONA'], ['AS Roma', 'ROMA'], ['Inter', 'Inter Milan'],
  ['Bayern München', 'FC Bayern'], ['Slavia Praha', 'Slavia Prague'], ['Paris Saint Germain', 'Paris Saint-Germain'], ['Paris Saint Germain', 'PSG'],
  ['Manchester City', 'Man City'], ['Manchester United', 'Man United'], ['Bodo/Glimt', 'Bodø/Glimt'], ['Club Brugge KV', 'Club Brugge'],
  ['Lask Linz', 'LASK'], ['Fenerbahçe', 'Fenerbahce Istanbul'], ['AEK Athens FC', 'AEK Athen'], ['Sparta Praha', 'Sparta Prag'],
  ['Omonia Nicosia', 'Omonia Nikosia'], ['Shakhtar Donetsk', 'Schachtar Donezk'], ['Hapoel Beer Sheva', "Hapoel Be'er Sheva"],
  ['Union St. Gilloise', 'Union Saint-Gilloise'], ['Red Bull Salzburg', 'FC Salzburg'], ['Plzen', 'Viktoria Plzen'], ['FK Crvena Zvezda', 'Red Star Belgrade'],
  ['FC Nordsjaelland', 'SC Nordsjælland'], ['FC Copenhagen', 'FC Kopenhagen'], ['1899 Hoffenheim', 'TSG Hoffenheim'], ['Universitatea Craiova', 'Universitatea Craiova']
];
for (const [a, b] of same2) assert.ok(sim(a, b) >= 0.5, `${a} ~ ${b}: ${sim(a, b)}`);
const diff2 = [['AC Milan', 'Inter Milan'], ['Inter', 'AC Milan'], ['Manchester City', 'Man United'], ['Real Madrid', 'Atletico Madrid'], ['Real Betis', 'Real Madrid'], ['Roma', 'Lazio']];
for (const [a, b] of diff2) assert.ok(sim(a, b) < 0.5, `${a} !~ ${b}: ${sim(a, b)}`);
for (const k of ['laliga', 'seriea', 'ucl', 'uel']) assert.ok(CHANNELS.find((c) => c.key === k), k);
// score-less Serie A and UEFA videos: names + home/away order + date; a scored extended cut wins when there is one
const ev = [
  { id: 'sa-nap-mil', pub: '2026-12-14T21:00:00Z', ch: 'seriea', home: 'NAPOLI', away: 'MILAN', hs: null, as: null },
  { id: 'sa-nap-mil-x', pub: '2026-12-15T09:00:00Z', ch: 'seriea', home: 'NAPOLI', away: 'MILAN', hs: 1, as: 1, x: 1 },
  { id: 'sa-int-mil', pub: '2026-12-14T21:00:00Z', ch: 'seriea', home: 'INTER MILAN', away: 'NAPOLI', hs: null, as: null },
  { id: 'cl-ars-rma', pub: '2026-12-10T22:00:00Z', ch: 'ucl', home: 'Arsenal', away: 'Real Madrid', hs: null, as: null, c: C },
  { id: 'rtl-bha-mon', pub: '2026-12-11T22:00:00Z', ch: 'uel', home: 'Brighton & Hove Albion', away: 'AS Monaco', hs: null, as: null, c: 'UEFA Europa Conference League' },
  { id: 'rtl-mil-sun', pub: '2026-12-11T22:00:00Z', ch: 'uel', home: 'AC Milan', away: 'AFC Sunderland', hs: null, as: null, c: 'UEFA Europa League' }
];
const fe = (team, e, ch) => (findVideo(ev, team, e, ch) || {}).id || null;
assert.equal(fe('Napoli', { date: '2026-12-14', opp: 'AC Milan', homeAway: 'H', comp: 'Serie A', score: '1-1' }, 'seriea'), 'sa-nap-mil-x');
assert.equal(fe('Napoli', { date: '2026-12-14', opp: 'AC Milan', homeAway: 'H', comp: 'Serie A', score: '2-1' }, 'seriea'), 'sa-nap-mil');   // extended cut disagrees on the score, the plain one has none
assert.equal(fe('AC Milan', { date: '2026-12-14', opp: 'Napoli', homeAway: 'A', comp: 'Serie A', score: '1-1' }, 'seriea'), 'sa-nap-mil-x');
assert.equal(fe('AC Milan', { date: '2026-12-14', opp: 'Napoli', homeAway: 'H', comp: 'Serie A', score: '1-1' }, 'seriea'), null);   // wrong ground
assert.equal(fe('Inter', { date: '2026-12-14', opp: 'Napoli', homeAway: 'H', comp: 'Serie A', score: '0-0' }, 'seriea'), 'sa-int-mil');
assert.equal(fe('Arsenal', { date: '2026-12-09', opp: 'Real Madrid', homeAway: 'H', comp: 'UEFA Champions League', score: '2-4' }, 'ucl'), 'cl-ars-rma');
assert.equal(fe('Real Madrid', { date: '2026-12-09', opp: 'Arsenal', homeAway: 'A', comp: 'UEFA Champions League', score: '4-2' }, 'ucl'), 'cl-ars-rma');
// RTL carries two competitions: a Europa League entry never takes a Conference League video
assert.equal(fe('Brighton', { date: '2026-12-11', opp: 'Monaco', homeAway: 'H', comp: 'UEFA Europa Conference League', score: '1-1' }, 'uel'), 'rtl-bha-mon');
assert.equal(fe('Brighton', { date: '2026-12-11', opp: 'Monaco', homeAway: 'H', comp: 'UEFA Europa League', score: '1-1' }, 'uel'), null);
assert.equal(fe('AC Milan', { date: '2026-12-11', opp: 'Sunderland', homeAway: 'H', comp: 'UEFA Europa League', score: '3-0' }, 'uel'), 'rtl-mil-sun');
// whole packs pick the right channel for each competition
const euPack = { teams: {
  home: { name: 'Napoli', form: { recent: [
    { date: '2026-12-14', opp: 'AC Milan', homeAway: 'H', comp: 'Serie A', score: '1-1' },
    { date: '2026-12-10', opp: 'Arsenal', homeAway: 'A', comp: 'UEFA Champions League', score: '2-4' }] } },
  away: { name: 'AC Milan', form: { recent: [{ date: '2026-12-11', opp: 'Sunderland', homeAway: 'H', comp: 'UEFA Europa League', score: '3-0' }] } }
} };
const euRes = resolvePack(euPack, ev);
assert.deepEqual(euRes.home.map((x) => x.id), ['sa-nap-mil-x']);       // Napoli did not host Arsenal in this fixture list
assert.deepEqual(euRes.away.map((x) => x.id), ['rtl-mil-sun']);
console.log('highlights: all good');
