// Run: node tests/coach-career.test.mjs
import assert from 'node:assert/strict';
import { parseManagerCareer, careerForPack } from '../scripts/lib/coach-career.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

// the shape of the infobox on en.wikipedia (Rui Vitória, 27 Dec 2026), playing years included
const WIKI = `{{Infobox football biography
| years1 = 2002–2003
| clubs1 = [[Alcochetense]]
| manager_years1 = 2002–2004
| manager_clubs1 = [[U.D. Vilafranquense|Vilafranquense]]
| manager_years2 = 2019–2020<ref>{{cite web |url=x |title=y}}</ref>
| manager_clubs2 = [[Al Nassr FC|Al Nassr]]
| manager_years3 = 2021
| manager_clubs3 = {{flagicon|RUS}} [[FC Spartak Moscow|Spartak Moscow]] (caretaker)
| manager_years10 = 2026–
|manager_clubs10 = [[Al Wasl F.C.|Al Wasl]]
}}`;

t('managing years and clubs are read, playing years are not', () => {
  assert.deepEqual(parseManagerCareer(WIKI).map((r) => [r.club, r.start, r.end]), [
    ['Vilafranquense', 2002, 2004], ['Al Nassr', 2019, 2020], ['Spartak Moscow', 2021, 2021], ['Al Wasl', 2026, null],
  ]);
  assert.equal(parseManagerCareer(WIKI)[2].role, 'interimar');
});

t('the older parameter names and two parameters on a line work too', () => {
  const got = parseManagerCareer('{{Infobox football biography | manageryears1 = 2024–present | managerclubs1 = [[Chelsea F.C.|Chelsea]] }}');
  assert.deepEqual(got.map((r) => [r.club, r.start, r.end]), [['Chelsea', 2024, null]]);
});

const entries = parseManagerCareer(WIKI);

t('the whole career, newest first, when the open spell is at the match team', () => {
  assert.deepEqual(careerForPack(entries, 'Al-Wasl FC', [{ club: 'Al-Wasl FC', period: '2026–prezent', note: null }]), [
    { club: 'Al Wasl', period: '2026–prezent', note: null },
    { club: 'Spartak Moscow', period: '2021', note: 'interimar' },
    { club: 'Al Nassr', period: '2019–2020', note: null },
    { club: 'Vilafranquense', period: '2002–2004', note: null },
  ]);
});

t('a page that does not have him at this team is not used (namesake or old page)', () => {
  assert.equal(careerForPack(entries, 'Al-Hilal', []), null);
  const city = parseManagerCareer('| manager_years1 = 2016–\n| manager_clubs1 = [[Manchester City F.C.|Manchester City]]');
  assert.equal(careerForPack(city, 'Manchester United', []), null);
  assert.equal(careerForPack(city, 'Manchester City', []).length, 1);
});

t('a team spelled another way is still the same team', () => {
  const b = parseManagerCareer('| manager_years1 = 2024–\n| manager_clubs1 = [[FC Bayern Munich|Bayern Munich]]');
  assert.equal(careerForPack(b, 'Bayern München', []).length, 1);
});

t('notes written by hand move to the matching spell, and a noted row Wikipedia lacks is kept', () => {
  const have = [
    { club: 'Al Nassr', period: '2019–2020', note: 'campion' },
    { club: 'Benfica', period: '2000–2001', note: 'antrenor secund' },
  ];
  const got = careerForPack(entries, 'Al Wasl', have);
  assert.equal(got.find((r) => r.club === 'Al Nassr').note, 'campion');
  assert.deepEqual(got[got.length - 1], { club: 'Benfica', period: '2000–2001', note: 'antrenor secund' });
  assert.equal(got.length, 5);
});

t('a noted career at least as long as Wikipedia is left alone, so a second run changes nothing', () => {
  const have = careerForPack(entries, 'Al Wasl', [{ club: 'Al Nassr', period: '2019–2020', note: 'campion' }]);
  assert.deepEqual(careerForPack(entries, 'Al Wasl', have), have);
});

t('youth and reserve spells Wikipedia leaves out stay; other unlisted rows do not', () => {
  const have = [
    { club: 'Al Wasl FC', period: '2026–prezent', note: null },
    { club: 'Benfica U19', period: '2005–2006', note: null },
    { club: 'Benfica II', period: '2003–2004', note: null },
    { club: 'Seixal', period: '2000–2001', note: null },
  ];
  const got = careerForPack(entries, 'Al Wasl', have);
  assert.deepEqual(got.map((r) => r.club), ['Al Wasl', 'Spartak Moscow', 'Al Nassr', 'Benfica U19', 'Benfica II', 'Vilafranquense']);
  assert.deepEqual(careerForPack(entries, 'Al Wasl', got), got);
});

console.log(n + ' tests passed');
