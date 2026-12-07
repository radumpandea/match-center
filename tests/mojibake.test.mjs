// Run: node tests/mojibake.test.mjs   (cases taken from the packs on 7 Dec 2026)
import assert from 'node:assert/strict';
import { fixMojibake } from '../supabase/functions/_shared/mojibake.mjs';
import { decodeDeep } from '../scripts/lib/enrich-pack.mjs';

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

// Written with escapes: half of these characters are invisible in an editor.
const REPAIR = [
  ['JoÃ£o Vasconcelos', 'João Vasconcelos'],
  ['Dani MartÃ­nez', 'Dani Martínez'],                       // second byte is a soft hyphen
  ['C. Inao OulaÃ¯', 'C. Inao Oulaï'],
  ['N. Ä\u008Celik', 'N. Čelik'],                                 // second byte is a control character
  ['A. DÄ\u0083ncuÈ\u0099', 'A. Dăncuș'],
  ['È\u0098. DuÈ\u009Bu', 'Ș. Duțu'],
  ['K. UrbaÅ\u0084ski', 'K. Urbański'],
  ['Antoine Nâ\u0080\u0099Diaye', 'Antoine N’Diaye'],
  ['Iván RodrÃ­guez', 'Iván Rodríguez'],                // only one letter of the name is broken
  ['O. Ã\u0087akıroÄ\u009Flu', 'O. Çakıroğlu'],
  ['N. Kovač \u008D', 'N. Kovač'],                                // the letter is right, its 2nd byte repeated
  ['A. Chinteș\u0099', 'A. Chinteș'],
  ['D. Pejičić\u0087', 'D. Pejičić'],
];

const KEEP = [
  'Åråsen Stadion', 'Århus', 'Årslev', 'Åge Hareide', 'Ängelholm', 'Ä. Ben-Hatira', 'Die neue Ära unter Friis',
  'Èric de Pablos', 'Melker Åke Ellborg', '«JOSÉ»', 'La parola «È»', 'João Vítor', 'N. Čelik', 'Ștefan — 2–1',
];

t('double-encoded names are restored', () => {
  for (const [bad, good] of REPAIR) assert.equal(fixMojibake(bad), good, JSON.stringify(bad));
});

t('correct text is left alone', () => {
  for (const s of KEEP) assert.equal(fixMojibake(s), s, s);
});

t('running it twice changes nothing more', () => {
  for (const [, good] of REPAIR) assert.equal(fixMojibake(good), good);
});

t('non-strings pass through', () => {
  assert.equal(fixMojibake(null), null);
  assert.equal(fixMojibake(7), 7);
});

t('decodeDeep repairs a whole API response, together with HTML entities, and leaves URLs alone', () => {
  const url = 'https://example.com/JoÃ£o?a=1&amp;b=2';
  const o = { response: [{ player: { name: 'JoÃ£o O&apos;Neil' }, url }, ['N. Ä\u008Celik']] };
  assert.equal(decodeDeep(o), true);
  assert.equal(o.response[0].player.name, "João O'Neil");
  assert.equal(o.response[1][0], 'N. Čelik');
  assert.equal(o.response[0].url, url);
  assert.equal(decodeDeep(o), false);
});

console.log(`\n${n} tests passed.`);
