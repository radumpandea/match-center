import assert from 'node:assert/strict';
import { CHANNELS, parseTitle, sim, findVideo, resolvePack } from '../scripts/lib/highlights.mjs';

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
console.log('highlights: all good');
