// Which RSS headlines belong on a team's "Top știri" panel. A news search matches the whole page, so without this the
// panel fills with betting tips and fixture lists about other clubs (seen on Farul - Arges, 17 Dec 2026).

const RO_COMPS = new Set(['Superliga', 'Liga 2', 'Cupa României']);
const RO_LOCALE = 'hl=ro&gl=RO&ceid=RO:ro';
const EN_LOCALE = 'hl=en-US&gl=US&ceid=US:en';

// words that are part of a registered name but not of the name in a headline
const PREFIXES = new Set(['fc', 'cf', 'afc', 'ac', 'as', 'sc', 'cs', 'sv', 'vfl', 'vfb', 'fsv', 'rb', 'fk', 'hnk', 'bsc',
  'spvgg', 'estac', '1', '04', '05', '07', '29', '96', '98', '1899', '1907', '1999']);

// how the press calls a club, when it is not the registered name (keys and values without diacritics)
const ALIASES = {
  'arges pitesti': ['arges'], 'farul constanta': ['farul'], 'universitatea craiova': ['u craiova'],
  'universitatea cluj': ['u cluj'], 'cfr 1907 cluj': ['cfr'], 'dinamo bucuresti': ['dinamo'],
  'petrolul ploiesti': ['petrolul'], 'corvinul hunedoara': ['corvinul'], 'sepsi osk sfantu gheorghe': ['sepsi'],
  'uta arad': ['uta'], 'csikszereda': ['miercurea ciuc'],
  'manchester united': ['man united', 'man utd'], 'manchester city': ['man city'], 'tottenham': ['spurs'],
  'nottingham forest': ['forest'], 'crystal palace': ['palace'], 'aston villa': ['villa'],
  'heart of midlothian': ['hearts'],
  'paris saint germain': ['psg', 'paris sg'], 'stade brestois 29': ['brest'],
  'barcelona': ['barca'], 'atletico madrid': ['atletico', 'atleti'], 'athletic club': ['athletic bilbao'],
  'real betis': ['betis'], 'real sociedad': ['sociedad'], 'celta vigo': ['celta'], 'rayo vallecano': ['rayo'],
  'deportivo la coruna': ['depor', 'deportivo coruna'],
  'borussia dortmund': ['dortmund', 'bvb'], 'borussia monchengladbach': ['gladbach', 'monchengladbach'],
  'bayern munchen': ['bayern'], 'bayer leverkusen': ['leverkusen'], 'eintracht frankfurt': ['frankfurt'],
  'hamburger sv': ['hamburg', 'hsv'], 'werder bremen': ['werder'], '1 fc koln': ['cologne'], 'dynamo dresden': ['dresden'],
  'juventus': ['juve'], 'sporting cp': ['sporting'], 'vitoria sc': ['vitoria guimaraes']
};

// what a Romanian club is searched as
const RO_SEARCH = {
  'arges pitesti': 'FC Argeș', 'farul constanta': 'Farul', 'cfr 1907 cluj': 'CFR Cluj', 'dinamo bucuresti': 'Dinamo',
  'petrolul ploiesti': 'Petrolul', 'corvinul hunedoara': 'Corvinul', 'sepsi osk sfantu gheorghe': 'Sepsi'
};

const JUNK_TITLE = /\b(predictions?|pronostics?|prognosis|betting|odds|jackpot|tips|ponturi|pariuri|cota zilei|biletul zilei|watch (online|live)|live ?stream(ing)?|how to watch|live score|league table|standings|match stats|stats and results|compositions)\b/i;
const JUNK_SOURCE = /sportsgambler|venas|apwin|wincomparator|bet club|footballpredictions|forebet|betexplorer|mozzart/i;
const OTHER_SQUAD = /\((w|women)\)|\bwomen'?s?\b|\bfeminin/i;

const words = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function namesOf(team) {
  const full = words(team);
  const short = full.split(' ').filter((w) => !PREFIXES.has(w)).join(' ');
  return [...new Set([short || full, ...(ALIASES[full] || [])])];
}

function mentions(title, team, comp) {
  const text = ` ${words(title)} `;
  // Romanian adds the article to the name: Farul -> Farului, Arges -> Argesului
  const ending = RO_COMPS.has(comp) ? '(ul|ului|ui)?' : '';
  return namesOf(team).some((name) => {
    // "rapid" is also an everyday word: only the capitalised club counts
    if (name === 'rapid') return /(^|[^\p{L}])Rapid(ul|ului)?(?![\p{L}])/u.test(title);
    return new RegExp(` ${name}${ending} `).test(text);
  });
}

export function relevantNews(item, team, comp) {
  const title = (item && item.title) || '';
  if (!title || JUNK_TITLE.test(title) || JUNK_SOURCE.test((item && item.source) || '') || OTHER_SQUAD.test(title)) return false;
  return mentions(title, team, comp);
}

export function googleNewsSearches(team, opponent, comp, days) {
  const isRo = RO_COMPS.has(comp);
  const name = (t) => (isRo && RO_SEARCH[words(t)]) || t;
  return {
    locale: isRo ? RO_LOCALE : EN_LOCALE,
    // the sport's name keeps a city or everyday-word club name (Nice, Strasbourg) from pulling in unrelated news
    queries: [`"${name(team)}" ${isRo ? 'fotbal' : 'football'} when:${days}d`, `"${name(team)}" "${name(opponent)}" when:7d`]
  };
}
