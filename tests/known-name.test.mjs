import assert from 'node:assert/strict';
import { knownNameOf } from '../scripts/lib/known-name.mjs';

const wiki = (t) => [{ name: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${t}` }];
// the civil name ends with his mother's surname; the article has the name he is known by
assert.equal(knownNameOf('Diego Pablo Simeone González', wiki('Diego_Simeone')), 'Diego Simeone');
assert.equal(knownNameOf('Mauricio Roberto Pochettino Trossero', wiki('Mauricio_Pochettino')), 'Mauricio Pochettino');
assert.equal(knownNameOf('Beñat San José', wiki('Be%C3%B1at_San_Jos%C3%A9')), 'Beñat San José');
assert.equal(knownNameOf('Nicholas Anthony Montgomery', wiki('Nick_Montgomery')), 'Nick Montgomery');
// a disambiguation suffix is dropped
assert.equal(knownNameOf('Daniel Moustapha Thioune', wiki('Daniel_Thioune_(football_manager)')), 'Daniel Thioune');
// an article about somebody else (its surname is not in the civil name) never renames him
assert.equal(knownNameOf('Diego Pablo Simeone González', wiki('Carlo_Ancelotti')), null);
assert.equal(knownNameOf('Diego Pablo Simeone González', []), null);
assert.equal(knownNameOf('Diego Pablo Simeone González', [{ url: 'https://example.com/x' }]), null);

console.log('known-name: all good');
