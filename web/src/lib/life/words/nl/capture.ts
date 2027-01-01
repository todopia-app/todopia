import type { Grammar } from '../grammar';

const WEEKDAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const PARTS = ['ochtend', 'morgen', 'middag', 'avond', 'nacht'];
/** `vrijdag`, `vrijdagavond`, `vrijdag avond` */
const withParts = (name: string): string[] => [name, ...PARTS.flatMap((part) => [`${name}${part}`, `${name} ${part}`])];
/** `’s avonds`, `7 uur 's avonds`: with the apostrophe of a book and with that of a keyboard. */
const parts = (...names: string[]): string[] => names.flatMap((name) => ['’s', "'s", '‘s'].flatMap((s) => [`${s} ${name}`, `uur ${s} ${name}`, `u ${s} ${name}`]));

export const grammar: Grammar = {
  note: ['notitie', 'notitie:', 'idee:'],
  habit: ['gewoonte', 'gewoonte:'],

  everyDay: ['elke dag', 'iedere dag', 'dagelijks'],
  everyMorning: ['elke ochtend', 'iedere ochtend', 'elke morgen'],
  everyEvening: ['elke avond', 'iedere avond'],

  spent: ['uitgegeven', 'betaald'],
  money: { EUR: ['euro', 'eur'], GBP: ['pond'], CHF: ['frank', 'chf'], PLN: ['zloty'], other: ['dollar', 'kronen', 'kroon'] },
  categories: {
    food: [
      'koffie',
      'cappuccino',
      'latte',
      'matcha',
      '_thee_',
      'ontbijt',
      'lunch',
      'brunch',
      'avondeten',
      '_eten_',
      'diner',
      'boodschap',
      'supermarkt',
      '_markt_',
      'bakker',
      'brood',
      'croissant',
      'taart',
      'pizza',
      'sushi',
      'friet',
      'patat',
      '_ijs_',
      'ijsje',
      'snack',
      'fruit',
      'groente',
      'kaas',
      'restaurant',
      'borrel',
      'thuisbezorgd',
      '_ah_',
      'albert heijn',
      'jumbo',
      '_lidl_',
      '_aldi_',
      '_vis_', '_visje', 'zalm', 'tonijn', 'garnalen', '_kip_', 'kipfilet', '_vlees', 'biefstuk', 'gehakt', '_varken', 'worst', '_ham_', '_spek_', '_melk', 'yoghurt', '_kwark', 'slagroom', '_boter', '_eieren', '_ei_', '_rijst', '_pasta_', 'spaghetti', '_bloem_', '_suiker', '_saus', 'aardappel', 'tomaat', 'tomaten', 'komkommer', 'wortel', '_ui_', '_uien', 'knoflook', '_sla_', 'salade', 'banaan', 'bananen', '_appel', 'sinaasappel', 'citroen', 'aardbei', 'meloen', 'druiven', 'noten_', 'chocola', 'snoep', 'koekje', 'chips_', 'toetje', 'dessert', '_sap_', 'frisdrank', '_cola_', 'cocktail', '_soep', 'broodje', 'tosti', 'hamburger', 'kroket', 'frikandel', 'shoarma', 'kebab', 'pannenkoek', 'stroopwafel', 'smoothie', 'havermout', '_bier', '_wijn', 'slager', 'visboer', '_café_', '_cafe_', 'snackbar', 'kantine', '_dirk_', 'picnic', '_spar_', 'uber eats', 'deliveroo', 'too good to go', 'mcdonald', 'burger king', '_kfc_', 'starbucks', '_febo_'
    ],
    home: ['huur_', 'hypotheek', 'stroom', 'energie', '_gas_', 'waterrekening', 'internet', '_wifi_', 'telefoonrekening', 'verzekering', 'meubel', 'ikea', '_plant', 'schoonmaak', 'servicekosten', '_vve_', 'gemeentelijke belasting', 'gasrekening', 'vattenfall', 'eneco', '_essent_', '_ziggo_', '_kpn_', '_odido_', '_wasmiddel', 'afwasmiddel', 'wasverzachter', 'wc-papier', 'toiletpapier', 'keukenpapier', 'lampje', '_lamp_', 'gloeilamp', 'batterijen', 'gordijn', 'beddengoed', 'dekbed', '_kussen', '_deken_', 'handdoek', 'koekenpan', '_pan_', 'waterkoker', 'stofzuiger', 'koelkast', 'wasmachine', 'gereedschap', 'loodgieter', 'elektricien', 'klusjesman', '_verf_', '_gamma_', 'praxis', 'karwei', '_action_', '_jysk_', 'bloemen', 'hondenvoer', 'kattenvoer', 'dierenarts', 'dierenwinkel'],
    travel: ['trein', '_tram', '_bus_', 'metro', '_ov_', 'ov-', '_ns_', 'taxi', '_uber_', 'benzine', 'tanken', 'parkeren', '_vlucht', 'vliegticket', 'fietsenmaker', 'bandenplak', '_gvb_', '_ret_', 'flixbus', 'blablacar', '_bolt_', '_felyx_', '_deelscooter', '_fiets', 'swapfiets', '_diesel_', 'brandstof', 'tankstation', '_shell_', 'wasstraat', '_banden_', '_garage_', '_apk_', 'autoverzekering', 'wegenbelasting', '_boete', '_hotel', 'airbnb', 'booking', 'luchthaven', 'schiphol', '_visum', 'veerboot', '_klm_', 'transavia', 'ryanair', 'eurostar', 'parkeer'],
    style: ['kleren', 'kleding', 'schoenen', 'laarzen', 'sneakers', 'jurk', '_rok_', 'broek', 'jeans', '_jas_', '_trui_', 'shirt', 'blouse', 'sokken', '_tas_', 'sandalen', 'slippers', 'pantoffels', 'ondergoed', '_beha_', '_bh_', 'panty', '_muts_', '_pet_', '_sjaal', 'handschoenen', '_riem_', 'zonnebril', 'horloge', 'oorbel', '_ring_', 'armband', 'ketting', 'sieraden', '_pak_', 'hoodie', '_vest_', 'legging', 'rugzak', 'portemonnee', 'stomerij', 'kleermaker', '_zara_', '_h&m_', '_c&a_', 'zalando', 'vinted', 'primark', 'zeeman', 'decathlon', 'uniqlo'],
    care: ['kapper', 'apotheek', 'medicijn', 'huisarts', 'dokter', 'tandarts', 'nagels', 'manicure', '_crème_', '_creme_', 'shampoo', 'kruidvat', 'etos', 'massage', 'therap', 'sportschool', 'fitness', '_yoga', 'sauna', 'tandpasta', 'tandenborstel', 'mondhygiënist', '_pillen', 'vitamine', 'ziekenhuis', 'kliniek', 'fysio', 'opticien', 'lenzen_', 'barbier', 'pedicure', '_waxen', 'harsen', 'zonnebank', '_spa_', 'zwembad', 'personal trainer', 'pilates', 'deodorant', '_zeep', 'douchegel', 'maandverband', 'tampons', 'scheermes', 'parfum', 'make-up', 'lippenstift', 'mascara', 'zonnebrand', '_rituals_', 'sephora', 'douglas', 'trekpleister', 'psycholoog']
  },

  today: ['vandaag', 'vanochtend', 'vanmorgen', 'vanmiddag'],
  tonight: ['vanavond', 'vannacht'],
  tomorrow: ['morgen', 'morgenochtend', 'morgenvroeg', 'morgenmiddag', 'morgenavond'],
  dayAfterTomorrow: ['overmorgen'],
  partsOfDay: ['ochtend', 'vroeg', 'middag', 'avond'],

  weekdays: [withParts('zondag'), withParts('maandag'), withParts('dinsdag'), withParts('woensdag'), withParts('donderdag'), withParts('vrijdag'), withParts('zaterdag')],
  weekdaysRepeated: [['zondags'], ['maandags'], ['dinsdags'], ['woensdags'], ['donderdags'], ['vrijdags'], ['zaterdags']],
  weekdaysShort: [['zo', 'zo.'], ['ma', 'ma.'], ['di', 'di.'], ['wo', 'wo.'], ['do', 'do.'], ['vr', 'vr.'], ['za', 'za.']],
  beforeWeekday: ['op', 'aanstaande', 'volgende', 'komende', 'deze', 'vanaf', '’s', "'s", '‘s'],
  every: ['elke', 'iedere'],

  months: [
    ['januari', 'jan', 'jan.'],
    ['februari', 'feb', 'feb.', 'febr.'],
    ['maart', 'mrt', 'mrt.'],
    ['april', 'apr', 'apr.'],
    ['mei'],
    ['juni', 'jun', 'jun.'],
    ['juli', 'jul', 'jul.'],
    ['augustus', 'aug', 'aug.'],
    ['september', 'sep', 'sep.', 'sept', 'sept.'],
    ['oktober', 'okt', 'okt.'],
    ['november', 'nov', 'nov.'],
    ['december', 'dec', 'dec.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['op', 'voor', 'vóór', 'uiterlijk', 'tot', 'vanaf'],
  ordinals: ['e', 'de', 'ste'],
  shortDates: false,
  ofMonth: [],

  at: ['om', 'vanaf', 'rond'],
  oclock: [],
  /** ‘2 uur wandelen’ is how long, ‘om 2 uur wandelen’ is when. */
  hourWords: ['uur', 'u'],
  halfTo: ['half'],
  am: parts('ochtends', 'morgens', 'nachts'),
  pm: parts('middags', 'avonds'),
  noon: ['tussen de middag'],
  afterHour: ['met', 'bij', 'in', 'op', 'naar', 'en', 'thuis', 'online'],
  evening: ['avond', 'vanavond', 'morgenavond', ...WEEKDAYS.map((day) => `${day}avond`), 'avondeten', 'eten', 'diner', 'borrel', 'bios', 'bioscoop', 'film', 'concert', 'theater', 'feest', 'feestje', 'date'],

  birthday: ['verjaardag', 'jarig'],
  /** No ‘op’, ‘aan’ or ‘in’: a verb may end in them, ‘bel mama op’. */
  looseEnd: ['om', 'voor', 'tot', 'vanaf', 'rond'],
  beforeAccount: ['van', 'vanaf', 'met', 'uit', 'op', 'via', 'per', 'de', 'het', 'mijn'],
  /** None: ‘naar de bank’ and ‘in bad’ begin with one for a reason. */
  looseStart: [],
  beforeThing: ['voor', 'aan'],

  pictures: {
    japan: ['japan', 'kyoto', 'tokio', 'tokyo', 'osaka', 'fuji', 'nara'],
    paris: ['parijs', 'frankrijk', 'provence', 'normandië', 'lyon'],
    london: ['londen', 'engeland', 'groot-brittannië', 'schotland', 'ierland', 'edinburgh'],
    italy: ['italië', 'rome', 'venetië', 'florence', 'milaan', 'napels', 'sicilië', 'toscane', 'gardameer'],
    newyork: ['new york', 'usa', 'amerika', 'chicago', 'miami', 'singapore', 'dubai', 'stedentrip'],
    africa: ['afrika', 'safari', 'kenia', 'tanzania', 'zanzibar', 'namibië', 'marokko'],
    egypt: ['egypte', 'caïro', 'luxor', 'petra', 'jordanië'],
    greece: ['griekenland', 'santorini', 'athene', 'kreta', 'corfu', 'rhodos', 'kos', 'lissabon', 'portugal'],
    beach: ['strand', 'zee', 'zeeland', 'texel', 'terschelling', 'ameland', 'vlieland', 'scheveningen', 'eiland', 'zomer', 'vakantie', 'surfen', 'bali', 'indonesië', 'curaçao', 'aruba', 'thailand', 'spanje', 'mallorca', 'ibiza', 'barcelona', 'mexico'],
    mountains: ['bergen', 'alpen', 'ardennen', 'wandel', 'kamperen', 'camping', 'ski', 'wintersport', 'snowboard', 'zwitserland', 'oostenrijk', 'noorwegen', 'ijsland', 'nepal', 'canada', 'veluwe'],
    balloons: ['reis', 'uitje', 'weekendje', 'turkije', 'cappadocië', 'istanbul', 'berlijn', 'antwerpen', 'maastricht'],
    birthday: ['verjaardag', 'jarig', 'jubileum'],
    wedding: ['bruiloft', 'trouwen', 'trouwerij', 'trouwdag', 'huwelijk', 'verloving', 'vrijgezellen'],
    party: ['feest', 'oud en nieuw', 'nieuwjaar', 'koningsdag', 'carnaval', 'vuurwerk', 'reünie', 'borrel'],
    christmas: ['kerst', 'sinterklaas', 'pakjesavond', 'winter', 'sneeuw'],
    concert: ['concert', 'theater', 'opera', 'ballet', 'musical', 'festival', 'pinkpop', 'lowlands'],
    baby: ['baby', 'geboorte', 'bevalling', 'uitgerekend', 'kraam'],
    home: ['verhuiz', 'nieuw huis', 'appartement', 'sleutel', 'housewarming', 'verbouwing', 'atelier', 'huis'],
    study: ['diploma', 'examen', 'afstuderen', 'scriptie', 'tentamen', 'uitreiking', 'school'],
    race: ['wedstrijd', 'marathon', 'triatlon', 'toernooi', 'vierdaagse', 'hardloop', 'voetbal']
  },

  nameless: { plan: 'Iets leuks', expense: 'Uitgave', habit: 'Nieuwe gewoonte' },
  weekly: (name, weekday) => `${name}, elke ${WEEKDAYS[weekday]}`
};
