// The name a coach is known by: API-Football gives the civil one ("Diego Pablo Simeone González", whose last word is
// his mother's surname). The title of his Wikipedia article ("Diego Simeone") is the known one. Taken only when the
// article's surname is part of the civil name, so a different person's article can never rename him.
const norm = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
export function knownNameOf(civil, sources) {
  const url = (sources || []).map((x) => x && x.url).find((u) => /wikipedia\.org\/wiki\//.test(u || ''));
  if (!url) return null;
  let title;
  try { title = decodeURIComponent(url.split('/wiki/')[1] || '').replace(/_/g, ' ').replace(/\s*\(.*\)\s*$/, '').trim(); } catch { return null; }
  const w = title.split(/\s+/).filter(Boolean);
  if (w.length < 2) return null;
  let i = w.length - 1;
  while (i > 1 && /^(van|von|der|den|de|da|do|dos|di|del|le|la|el|al|ben|ter)$/i.test(w[i - 1])) i--;
  const surname = norm(w.slice(i).join(' ')).split(' ').filter(Boolean);
  const civilWords = norm(civil).split(' ');
  return surname.length && surname.every((x) => civilWords.includes(x)) ? title : null;
}
