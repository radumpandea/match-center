// Country names as API-Football spells them -> 3-letter code. One table for citizenship, birth country, a club's
// country and, above all, the NATIONAL TEAM rows of players/teams: a country missing here means the national team a
// player represents is not recognised and the pitch shows his citizenship instead.

// "Rep. Of Ireland", "Bosnia & Herzegovina", "Guinea-Bissau", "Côte d'Ivoire" all find their entry.
export const nationKey = (name) => String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, 'and').replace(/’/g, "'").replace(/\./g, '').replace(/[-\s]+/g, ' ').trim();

const TABLE = {
  // Europe
  'england': 'ENG', 'scotland': 'SCO', 'wales': 'WAL', 'northern ireland': 'NIR',
  'ireland': 'IRL', 'republic of ireland': 'IRL', 'rep of ireland': 'IRL', 'france': 'FRA', 'spain': 'ESP',
  'italy': 'ITA', 'germany': 'GER', 'portugal': 'POR', 'netherlands': 'NED',
  'belgium': 'BEL', 'switzerland': 'SUI', 'austria': 'AUT', 'denmark': 'DEN',
  'sweden': 'SWE', 'norway': 'NOR', 'finland': 'FIN', 'iceland': 'ISL', 'faroe islands': 'FRO',
  'poland': 'POL', 'czech republic': 'CZE', 'czechia': 'CZE', 'slovakia': 'SVK',
  'hungary': 'HUN', 'romania': 'ROU', 'bulgaria': 'BUL', 'serbia': 'SRB',
  'croatia': 'CRO', 'slovenia': 'SVN', 'bosnia and herzegovina': 'BIH', 'bosnia herzegovina': 'BIH', 'bosnia': 'BIH',
  'north macedonia': 'MKD', 'macedonia': 'MKD', 'fyr macedonia': 'MKD', 'montenegro': 'MNE',
  'albania': 'ALB', 'kosovo': 'KVX', 'greece': 'GRE', 'turkey': 'TUR', 'turkiye': 'TUR',
  'ukraine': 'UKR', 'russia': 'RUS', 'belarus': 'BLR', 'georgia': 'GEO', 'armenia': 'ARM', 'azerbaijan': 'AZE',
  'cyprus': 'CYP', 'israel': 'ISR', 'luxembourg': 'LUX', 'malta': 'MLT', 'moldova': 'MDA', 'estonia': 'EST',
  'latvia': 'LVA', 'lithuania': 'LTU', 'kazakhstan': 'KAZ', 'liechtenstein': 'LIE', 'andorra': 'AND',
  'san marino': 'SMR', 'gibraltar': 'GIB',
  // South, North and Central America, Caribbean
  'brazil': 'BRA', 'argentina': 'ARG', 'uruguay': 'URU', 'colombia': 'COL', 'chile': 'CHI', 'paraguay': 'PAR',
  'peru': 'PER', 'ecuador': 'ECU', 'bolivia': 'BOL', 'venezuela': 'VEN', 'mexico': 'MEX', 'usa': 'USA',
  'united states': 'USA', 'canada': 'CAN', 'costa rica': 'CRC', 'jamaica': 'JAM', 'honduras': 'HON', 'panama': 'PAN',
  'guatemala': 'GUA', 'el salvador': 'SLV', 'nicaragua': 'NCA', 'haiti': 'HAI', 'cuba': 'CUB',
  'dominican republic': 'DOM', 'curacao': 'CUW', 'suriname': 'SUR', 'guyana': 'GUY', 'guadeloupe': 'GLP',
  'martinique': 'MTQ', 'french guiana': 'GUF', 'trinidad and tobago': 'TRI', 'grenada': 'GRN', 'bermuda': 'BER',
  'antigua and barbuda': 'ATG', 'st kitts and nevis': 'SKN', 'saint kitts and nevis': 'SKN', 'montserrat': 'MSR',
  'saint lucia': 'LCA', 'st lucia': 'LCA', 'barbados': 'BRB', 'aruba': 'ARU',
  // Africa
  'nigeria': 'NGA', 'ghana': 'GHA', 'senegal': 'SEN', 'ivory coast': 'CIV', "cote d'ivoire": 'CIV',
  'cameroon': 'CMR', 'mali': 'MLI', 'morocco': 'MAR', 'algeria': 'ALG', 'tunisia': 'TUN', 'egypt': 'EGY',
  'south africa': 'RSA', 'dr congo': 'COD', 'congo dr': 'COD', 'congo': 'CGO', 'guinea': 'GUI',
  'guinea bissau': 'GNB', 'equatorial guinea': 'EQG', 'burkina faso': 'BFA', 'gabon': 'GAB', 'zambia': 'ZAM',
  'zimbabwe': 'ZIM', 'angola': 'ANG', 'cape verde': 'CPV', 'cape verde islands': 'CPV', 'gambia': 'GAM',
  'togo': 'TOG', 'benin': 'BEN', 'kenya': 'KEN', 'comoros': 'COM', 'mauritania': 'MTN', 'madagascar': 'MAD',
  'mozambique': 'MOZ', 'liberia': 'LBR', 'sierra leone': 'SLE', 'central african republic': 'CTA', 'chad': 'CHA',
  'niger': 'NIG', 'burundi': 'BDI', 'rwanda': 'RWA', 'uganda': 'UGA', 'tanzania': 'TAN', 'libya': 'LBY',
  'sudan': 'SDN', 'south sudan': 'SSD', 'namibia': 'NAM', 'malawi': 'MWI', 'botswana': 'BOT', 'ethiopia': 'ETH',
  'eritrea': 'ERI', 'somalia': 'SOM', 'mauritius': 'MRI', 'sao tome and principe': 'STP', 'lesotho': 'LES',
  'eswatini': 'SWZ', 'seychelles': 'SEY', 'djibouti': 'DJI',
  // Asia and Oceania
  'japan': 'JPN', 'south korea': 'KOR', 'korea republic': 'KOR', 'north korea': 'PRK', 'china': 'CHN',
  'china pr': 'CHN', 'australia': 'AUS', 'new zealand': 'NZL', 'iran': 'IRN', 'iraq': 'IRQ', 'saudi arabia': 'KSA',
  'qatar': 'QAT', 'united arab emirates': 'UAE', 'uzbekistan': 'UZB', 'india': 'IND', 'jordan': 'JOR',
  'syria': 'SYR', 'lebanon': 'LBN', 'palestine': 'PLE', 'oman': 'OMA', 'kuwait': 'KUW', 'bahrain': 'BHR',
  'yemen': 'YEM', 'afghanistan': 'AFG', 'pakistan': 'PAK', 'bangladesh': 'BAN', 'indonesia': 'IDN',
  'philippines': 'PHI', 'thailand': 'THA', 'vietnam': 'VIE', 'malaysia': 'MAS', 'singapore': 'SGP',
  'hong kong': 'HKG', 'tajikistan': 'TJK', 'kyrgyzstan': 'KGZ', 'turkmenistan': 'TKM', 'new caledonia': 'NCL',
  'fiji': 'FIJ', 'tahiti': 'TAH',
};

export const isCountryName = (name) => nationKey(name) in TABLE;

// Unmapped names fall back to the first three letters.
export function cc3(name) {
  if (!name) return null;
  const k = nationKey(name);
  return TABLE[k] || (k.length >= 3 ? k.slice(0, 3).toUpperCase() : null);
}
