import assert from 'node:assert/strict';
import { relevantNews, googleNewsSearches } from '../scripts/lib/news.mjs';

const ro = (title, team, source = 'Digi Sport') => relevantNews({ title, source }, team, 'Superliga');
const en = (title, team, comp, source = 'BBC Sport') => relevantNews({ title, source }, team, comp);

// ---- what was on the Farul - Arges page on 17 Dec 2026 ----
assert.equal(ro('Capelli Sport Stadion: capacity, Hb Køge (w) home record and match stats | All Football', 'Farul Constanta'), false);
assert.equal(ro('CFR Cluj vs Corvinul Hunedoara Prediction, Betting Tips, Lineups & Odds | 18 Dec 2026', 'Farul Constanta', 'Sportsgambler'), false);
assert.equal(ro('Ksh20M free Mozzart Jackpot predictions today,17/12/2026', 'Farul Constanta', 'Venas News'), false);
assert.equal(ro('Farul Constanta vs Arges - Watch Online for Free', 'Farul Constanta', 'APWin'), false);
assert.equal(ro('Csikszereda vs Farul Constanța compositions - Superliga 2026/27', 'Farul Constanta', 'BeSoccer Livescore'), false);
assert.equal(ro('Universitatea Craiova vs FC Copenhagen: ponturi și cote la pariuri', 'Universitatea Craiova'), false);

// ---- real headlines, short names and Romanian endings ----
assert.equal(ro('Denis Alibec, prima reacție în scandalul de la Farul Constanța!', 'Farul Constanta'), true);
assert.equal(ro('Superliga: FCSB câștigă meciul cu Farul', 'Farul Constanta'), true);
assert.equal(ro('Antrenorul Farului anunță schimbări', 'Farul Constanta'), true);
assert.equal(ro('FC Argeș, spre primul transfer al iernii!', 'Arges Pitesti'), true);
assert.equal(ro('Atacantul Argeșului, operat', 'Arges Pitesti'), true);
assert.equal(ro('Meciul FC Argeș - Universitatea Craiova, reprogramat', 'Arges Pitesti'), true);
assert.equal(ro('FC Argeș - U Craiova, reprogramat!', 'Universitatea Craiova'), true);
assert.equal(ro('CFR-ul rămâne fără căpitan', 'CFR 1907 Cluj'), true);
assert.equal(ro('Rapidul revine la antrenamente', 'Rapid'), true);
assert.equal(ro('Transfer rapid pentru Petrolul', 'Rapid'), false);        // the adjective, not the club
assert.equal(ro('U Cluj pierde un titular', 'CFR 1907 Cluj'), false);

assert.equal(en('Man Utd agree fee for midfielder', 'Manchester United', 'Premier League'), true);
assert.equal(en('Manchester City confirm injury', 'Manchester United', 'Premier League'), false);
assert.equal(en('Barça lose defender for a month', 'Barcelona', 'LaLiga'), true);
assert.equal(en('PSG win again', 'Paris Saint Germain', 'Ligue 1'), true);
assert.equal(en('Dortmund coach under pressure', 'Borussia Dortmund', 'Bundesliga'), true);
assert.equal(en('Real Madrid news: two return to training', 'Real Sociedad', 'LaLiga'), false);
assert.equal(en('Arsenal Women sign forward', 'Arsenal', 'Premier League'), false);

// ---- searches: Romanian clubs are searched in the Romanian edition, under the name the press uses ----
const s = googleNewsSearches('Arges Pitesti', 'Farul Constanta', 'Superliga', 4);
assert.equal(s.locale, 'hl=ro&gl=RO&ceid=RO:ro');
assert.deepEqual(s.queries, ['"FC Argeș" fotbal when:4d', '"FC Argeș" "Farul" when:7d']);
const e = googleNewsSearches('Arsenal', 'Chelsea', 'Premier League', 4);
assert.equal(e.locale, 'hl=en-US&gl=US&ceid=US:en');
assert.deepEqual(e.queries, ['"Arsenal" football when:4d', '"Arsenal" "Chelsea" when:7d']);

console.log('news: all good');
