// API-Football's own data holds some names double-encoded: the UTF-8 bytes of one letter were read as
// Latin-1 ("JoÃ£o" for João). Often only one letter of a name is hit ("Iván RodrÃ­guez"), so
// it is not our decoding (fetch().json() reads the whole response as UTF-8). The second byte is still there,
// usually as an invisible control character, so the letter comes back exactly -- as long as this runs before
// anything copies the name by hand and loses that byte ("N. Äelik" can no longer be repaired by rule).
//
// Shared by the Node scripts (through decodeText() in scripts/lib/enrich-pack.mjs) and the Edge Functions.

// Only the pairs that cannot be real text: Latin letters (lead C3-C5), the Romanian Ș ș Ț ț (C8 98-9B) and
// curly quotes / dashes (E2 80 9x). "Åråsen", "Èric" and «JOSÉ» do not match.
const PAIR = /[Ã-Å][\u0080-¿]|È[\u0098-\u009B]|â\u0080[\u0090-\u009F]/g;
// A correct letter followed by a leftover copy of its own second byte: "N. Kovač \u008D".
const STRAY = /(\p{L}) ?([\u0080-\u009F])/gu;

const utf8 = new TextDecoder();
const encoder = new TextEncoder();

export function fixMojibake(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(PAIR, (m) => utf8.decode(Uint8Array.from(m, (c) => c.charCodeAt(0))))
    .replace(STRAY, (m, letter, ctl) => (encoder.encode(letter).at(-1) === ctl.charCodeAt(0) ? letter : m));
}

// The same for every string of a parsed API response, in place (URLs are left alone). Returns its argument.
export function fixMojibakeDeep(o) {
  if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'string') { if (!/^https?:\/\//i.test(v)) o[k] = fixMojibake(v); }
      else fixMojibakeDeep(v);
    }
  }
  return o;
}
