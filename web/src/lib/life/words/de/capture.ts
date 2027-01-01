import type { Grammar } from '../grammar';

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

const PARTS = ['früh', 'morgen', 'vormittag', 'mittag', 'nachmittag', 'abend', 'nacht'];
/** `freitag`, `freitagabend`, `freitag abend` */
const withParts = (...names: string[]): string[] => names.flatMap((name) => [name, ...PARTS.flatMap((part) => [`${name}${part}`, `${name} ${part}`])]);

export const grammar: Grammar = {
  note: ['notiz', 'notiz:', 'idee:'],
  habit: ['gewohnheit', 'gewohnheit:'],

  everyDay: ['jeden tag', 'täglich', 'tägl.'],
  everyMorning: ['jeden morgen'],
  everyEvening: ['jeden abend'],

  spent: ['ausgegeben', 'bezahlt', 'gezahlt'],
  money: { EUR: ['euro', 'eur'], GBP: ['pfund'], CHF: ['franken', 'chf', 'sfr', 'fr.'], other: ['dollar'] },
  categories: {
    food: [
      'kaffee',
      'cappuccino',
      'latte',
      '_tee_',
      'frühstück',
      'brunch',
      'mittagessen',
      'abendessen',
      '_essen_',
      'mensa',
      'kantine',
      'brot',
      'brötchen',
      'brezel',
      'kuchen',
      'bäcker',
      'einkauf',
      'lebensmittel',
      'supermarkt',
      'wochenmarkt',
      'getränke',
      'pizza',
      'döner',
      'sushi',
      'snack',
      '_eis_',
      'restaurant',
      '_café_',
      '_aldi_',
      '_lidl_',
      '_rewe_',
      'edeka',
      '_fisch', 'lachs', 'thunfisch', 'garnelen', 'hähnchen', 'hühnchen', 'fleisch', '_hack_', 'wurst', 'würst', 'schinken', '_speck_', 'käse', '_milch', 'joghurt', '_quark', '_sahne', '_butter_', '_eier_', '_reis_', 'nudel', 'pasta_', 'spaghetti', '_mehl_', 'zucker', 'soße', 'sauce', 'kartoffel', 'tomate', 'gurke', 'karotte', 'möhre', 'zwiebel', 'knoblauch', 'salat', 'banane', '_apfel', 'äpfel', '_orangen', 'zitrone', 'erdbeer', '_beeren', 'melone', 'trauben', 'nüsse', 'schokolade', 'süßigkeit', 'keks', 'chips_', 'nachtisch', 'dessert', '_saft', '_säfte', 'limo_', 'limonade', '_cola_', 'wasser kasten', 'mineralwasser', '_sekt_', 'cocktail', 'suppe_', 'suppen', 'sandwich', 'pommes', 'currywurst', 'schnitzel', 'metzger', 'fleischer', 'croissant', 'müsli', 'smoothie', '_mensa', '_penny_', '_netto_', '_kaufland_', '_norma_', 'lieferando', '_wolt_', 'uber eats', 'flink_', 'mcdonald', '_kfc_', 'starbucks', 'burger king'
    ],
    home: ['miete', 'strom', 'heizung', 'nebenkosten', 'internet', 'wlan', 'handyvertrag', 'handyrechnung', 'rundfunk', 'möbel', 'ikea', 'pflanze', 'putzmittel', 'waschmittel', 'grundsteuer', 'hausgeld', '_kredit', 'heizöl', 'wasserrechnung', 'müllgebühr', '_gez_', 'waschpulver', 'spülmittel', 'toilettenpapier', 'klopapier', 'küchenrolle', 'glühbirne', '_lampe', 'batterien', 'vorhäng', 'gardine', 'bettwäsche', 'kissen', '_decke_', 'handtuch', 'handtücher', '_pfanne', '_topf_', '_töpfe_', 'wasserkocher', 'staubsauger', 'kühlschrank', 'waschmaschine', 'werkzeug', 'klempner', 'elektriker', 'handwerker', '_obi_', 'bauhaus', 'hornbach', '_toom_', 'jysk', 'xxxlutz', 'telekom', 'vodafone', '_o2_', 'hundefutter', 'katzenfutter', 'tierarzt', '_blumen'],
    travel: ['_bahn', '_u-bahn_', '_s-bahn_', '_db_', '_zug_', 'zugticket', '_bus_', '_tram_', 'fahrkarte', 'monatskarte', 'deutschlandticket', 'taxi', '_uber_', 'benzin', 'tanken', 'sprit', 'parken', 'parkhaus', '_flug', '_s-bahn', '_u-bahn', '_bvg_', '_mvg_', '_öpnv_', 'flixbus', 'blablacar', '_roller_', 'e-scooter', 'fahrrad', '_tier_', '_lime_', '_bolt_', 'diesel', 'tankstelle', '_aral_', '_shell_', 'autowäsche', 'waschanlage', '_reifen', 'werkstatt', '_tüv_', 'autoversicherung', 'kfz-versicherung', 'knöllchen', 'strafzettel', 'bußgeld', '_maut', 'vignette', 'hotel', 'airbnb', 'booking', 'flughafen', '_visum', '_fähre', 'lufthansa', 'ryanair', 'eurowings'],
    style: ['kleid', 'schuhe', 'stiefel', 'sneaker', 'hose', 'jeans', 'jacke', 'mantel', '_pulli', 'pullover', 'shirt', 'bluse', '_rock_', 'socken', 'tasche_', 'sandalen', 'hausschuhe', 'unterwäsche', '_bh_', 'strumpfhose', '_mütze', '_schal_', 'handschuhe', 'gürtel', 'sonnenbrille', 'armbanduhr', 'ohrring', '_ring_', 'armband', '_kette_', 'halskette', 'schmuck', 'anzug_', '_shorts', 'hoodie', 'leggings', 'rucksack', 'geldbeutel', 'portemonnaie', 'reinigung textil', 'schneider', 'zara', 'h&m', '_c&a_', 'zalando', 'vinted', 'deichmann', 'uniqlo', 'primark', 'decathlon'],
    care: ['friseur', 'frisör', 'apotheke', '_arzt', 'ärztin', 'zahnarzt', 'kosmetik', 'maniküre', 'nägel', 'creme', 'shampoo', 'drogerie', '_dm_', 'rossmann', 'massage', 'therapie', 'fitness', 'yoga', 'sauna', 'zahnpasta', 'zahnbürste', 'zahnreinigung', 'tabletten', 'vitamin', 'krankenhaus', 'klinik', 'praxisgebühr', 'physio', 'osteopath', 'optiker', 'kontaktlinsen', 'barbier', 'barber', 'pediküre', 'waxing', 'sonnenstudio', 'solarium', 'schwimmbad', '_freibad', '_trainer_', 'duschgel', '_seife_', '_binden_', 'tampons', 'rasierer', 'rasierklingen', 'parfüm', 'parfum', 'makeup', 'make-up', 'lippenstift', 'mascara', 'sonnencreme', 'douglas', 'sephora']
  },

  today: ['heute', 'heute früh', 'heute morgen', 'heute vormittag', 'heute mittag', 'heute nachmittag'],
  tonight: ['heute abend', 'heute nacht'],
  tomorrow: ['morgen'],
  dayAfterTomorrow: ['übermorgen'],
  partsOfDay: PARTS,

  weekdays: [
    withParts('sonntag'),
    withParts('montag'),
    withParts('dienstag'),
    withParts('mittwoch'),
    withParts('donnerstag'),
    withParts('freitag'),
    withParts('samstag', 'sonnabend')
  ],
  weekdaysRepeated: [['sonntags'], ['montags'], ['dienstags'], ['mittwochs'], ['donnerstags'], ['freitags'], ['samstags', 'sonnabends']],
  weekdaysShort: [['so', 'so.'], ['mo', 'mo.'], ['di', 'di.'], ['mi', 'mi.'], ['do', 'do.'], ['fr', 'fr.'], ['sa', 'sa.']],
  beforeWeekday: ['am', 'diesen', 'nächsten', 'kommenden', 'am nächsten', 'am kommenden', 'bis', 'ab'],
  every: ['jeden'],

  months: [
    ['januar', 'jänner', 'jan', 'jan.'],
    ['februar', 'feb', 'feb.', 'febr.'],
    ['märz', 'maerz', 'mär', 'mär.', 'mrz'],
    ['april', 'apr', 'apr.'],
    ['mai'],
    ['juni', 'jun', 'jun.'],
    ['juli', 'jul', 'jul.'],
    ['august', 'aug', 'aug.'],
    ['september', 'sep', 'sep.', 'sept', 'sept.'],
    ['oktober', 'okt', 'okt.'],
    ['november', 'nov', 'nov.'],
    ['dezember', 'dez', 'dez.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['am', 'den', 'bis', 'bis zum', 'ab', 'ab dem', 'zum'],
  ordinals: ['.'],
  shortDates: false,
  ofMonth: [],

  at: ['um', 'ab', 'gegen'],
  oclock: ['uhr', 'h'],
  hourWords: [],
  halfTo: ['halb'],
  am: ['morgens', 'früh', 'uhr morgens', 'uhr früh', 'uhr in der früh', 'uhr vormittags', 'uhr nachts'],
  pm: ['nachmittags', 'abends', 'uhr mittags', 'uhr nachmittags', 'uhr abends'],
  noon: ['mittags', '12 uhr mittags'],
  afterHour: ['mit', 'bei', 'beim', 'in', 'im', 'am', 'zum', 'zur', 'und', 'auf'],
  evening: ['abend', 'abends', 'nacht', ...WEEKDAYS.map((day) => `${day.toLowerCase()}abend`), 'abendessen', 'abendbrot', 'kino', 'film', 'konzert', 'theater', 'oper', 'party', 'feierabend'],

  birthday: ['geburtstag'],
  /** No `an`, `auf` or `ab`: a verb may end in them, `Mama ruft an`. */
  looseEnd: ['am', 'um', 'für', 'bis', 'im'],
  beforeAccount: ['von', 'vom', 'mit', 'aus', 'auf', 'per', 'über', 'der', 'dem', 'den', 'die', 'meiner', 'meinem', 'meine', 'mein'],
  /** None: `zum Arzt` and `am See lesen` begin with one for a reason. */
  looseStart: [],
  beforeThing: ['für', 'auf'],

  pictures: {
    japan: ['japan', 'kyoto', 'tokio', 'tokyo', 'osaka', 'fuji', 'nara', 'sapporo'],
    paris: ['paris', 'frankreich', 'lyon', 'provence'],
    london: ['london', 'england', 'großbritannien', 'schottland', 'irland', 'edinburgh'],
    italy: ['italien', 'rom', 'venedig', 'florenz', 'mailand', 'neapel', 'sizilien', 'toskana', 'gardasee', 'südtirol'],
    newyork: ['new york', 'usa', 'amerika', 'chicago', 'boston', 'miami', 'san francisco', 'singapur', 'dubai', 'städtetrip'],
    africa: ['afrika', 'safari', 'kenia', 'tansania', 'sansibar', 'namibia', 'marokko', 'südafrika'],
    egypt: ['ägypten', 'kairo', 'gizeh', 'luxor', 'petra', 'jordanien'],
    greece: ['griechenland', 'santorin', 'athen', 'kreta', 'mykonos', 'rhodos', 'korfu', 'lissabon', 'portugal'],
    beach: ['strand', 'meer', 'ostsee', 'nordsee', 'insel', 'ozean', 'urlaub', 'sommer', 'surfen', 'bali', 'hawaii', 'malediven', 'thailand', 'phuket', 'spanien', 'mallorca', 'ibiza', 'barcelona', 'mexiko', 'karibik'],
    mountains: ['berge', 'alpen', 'wander', 'camping', 'zelten', 'ski', 'snowboard', 'schweiz', 'österreich', 'norwegen', 'island', 'nepal', 'kanada', 'patagonien'],
    balloons: ['reise', 'ferien', 'ausflug', 'türkei', 'kappadokien', 'istanbul'],
    birthday: ['geburtstag', 'jahrestag', 'jubiläum'],
    wedding: ['hochzeit', 'trauung', 'verlobung', 'flitterwochen', 'braut'],
    party: ['party', 'silvester', 'neujahr', 'feier', 'fest', 'festival', 'feuerwerk', 'klassentreffen'],
    christmas: ['weihnacht', 'heiligabend', 'advent', 'nikolaus', 'winter', 'schnee'],
    concert: ['konzert', 'theater', 'oper', 'ballett', 'musical', 'tour'],
    baby: ['baby', 'geburt', 'taufe'],
    home: ['umzug', 'einzug', 'wohnung', 'zuhause', 'einweihung', 'renovier', 'atelier'],
    study: ['abschluss', 'prüfung', 'abitur', 'klausur', 'examen', 'uni', 'bachelor', 'master', 'schule'],
    race: ['wettkampf', 'marathon', 'triathlon', 'turnier', 'spiel', 'lauf', 'match']
  },

  nameless: { plan: 'Etwas Schönes', expense: 'Ausgabe', habit: 'Neue Gewohnheit' },
  weekly: (name, weekday) => `${name}, jeden ${WEEKDAYS[weekday]}`
};
