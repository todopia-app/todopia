import type { Grammar } from '../grammar';

const REPEATED = ['sunnuntaisin', 'maanantaisin', 'tiistaisin', 'keskiviikkoisin', 'torstaisin', 'perjantaisin', 'lauantaisin'];

/** `perjantai`, `perjantaina`, `perjantaiksi`, `perjantai-iltana` */
const forms = (name: string): string[] => [name, `${name}na`, `${name}ksi`, ...['aamuna', 'iltana', 'iltapäivänä'].flatMap((part) => [`${name}${part}`, `${name}-${part}`])];
/** `helmikuuta`, `helmikuun`, `helmikuu`, `helmi` */
const month = (stem: string): string[] => [`${stem}kuuta`, `${stem}kuun`, `${stem}kuu`, stem];

export const grammar: Grammar = {
  note: ['muistiinpano', 'muistiinpano:', 'muistio:', 'muista:', 'idea:'],
  habit: ['rutiini', 'rutiini:', 'tapa:'],

  everyDay: ['joka päivä', 'päivittäin'],
  everyMorning: ['joka aamu', 'aamuisin'],
  everyEvening: ['joka ilta', 'iltaisin'],

  spent: ['maksoin', 'ostin', 'käytin'],
  money: { EUR: ['euroa', 'euro', 'eurolla', 'eur', 'e'], GBP: ['puntaa'], SEK: ['sek'], other: ['dollaria', 'kruunua', 'kr'] },
  categories: {
    food: ['kahvi', 'latte', '_tee_', 'aamupala', 'aamiainen', 'brunssi', 'lounas', 'illallinen', 'päivällinen', 'ruoka', 'ruoat', 'ruuat', 'elintarvik', 'ostokset', 'kauppakassi', 'torikassi', '_tori', 'k-market', 's-market', 'prisma', '_lidl_', 'alepa', 'leipomo', '_leip', '_pulla', '_kakku', 'jäätelö', 'karkki', 'pizza', 'sushi', 'kebab', 'burger', 'hampurilai', 'ravintola', 'nouto', 'wolt', 'foodora', '_olut', '_kalja', '_viini', '_alko_', 'juusto', 'hedelm', 'dumpling', '_kala_', 'kalaa', '_lohi', '_lohta', 'tonnikala', 'katkarap', '_kana_', '_kanaa', 'broiler', '_liha', 'jauheliha', 'nakki', 'nakit', 'makkara', 'kinkku', 'pekoni', '_maito', 'jogurtti', 'jugurtti', '_rahka', '_kerma', '_voi_', '_munat', '_munia', 'kananmun', '_riisi', '_pasta_', 'makaroni', 'spagetti', '_jauho', '_sokeri', 'kastike', '_peruna', 'tomaat', 'kurkku_', 'porkkana', 'sipuli', 'salaatti', 'banaani', 'omena', 'appelsiini', 'sitruuna', 'mansik', 'marjat', 'vesimeloni', 'viinirypäl', 'pähkin', 'suklaa', 'keksi', 'keksej', 'sipsi', 'sipsej', 'jälkiruo', '_mehu', 'limsa', 'limu_', '_kokis', 'kivennäisvesi', 'siideri', 'lonkero', '_keitto', '_keittoa', 'voileipä', 'ranskalais', '_puuro', 'kaurahiutal', 'smoothie', '_kaakao', 'donitsi', 'karjalanpiira', 'k-supermarket', 'citymarket', '_sale_', 'ruokakaup', 'supermarket', 'r-kioski', '_kahvila', 'hesburger', 'mcdonald', 'starbucks', 'bolt food', 'resq'],
    home: ['vuokra', 'sähkö', 'vesilasku', 'lämmitys', 'netti_', 'nettilasku', 'internet', 'wifi', 'puhelinlasku', 'vakuutus', 'huonekalu', '_ikea_', 'kasvi_', 'huonekasvi', 'pesuaine', 'siivous', '_maali', 'yhtiövastike', 'asuntolaina', 'hoitovastike', 'jätemaksu', 'pyykinpesu', 'tiskiaine', 'vessapaperi', 'wc-paperi', 'talouspaperi', 'lamppu', 'lampun', 'paristo', '_verho', 'lakanat', 'pussilakana', '_tyyny', '_peitto', 'pyyhkeet', 'pyyhe_', 'paistinpannu', 'kattila', 'vedenkeitin', 'imuri', 'jääkaappi', 'pesukone', 'työkalu', 'putkimies', 'sähkömies', 'remontti', '_jysk_', 'bauhaus', 'k-rauta', 'tokmanni', 'clas ohlson', '_elisa_', '_telia_', '_dna_', 'koiranruoka', 'kissanruoka', 'eläinlääk', '_kukat', 'kukkia'],
    travel: ['bussi', '_juna', 'metro', 'ratikka', 'raitiovaunu', '_hsl_', '_vr_', 'kuukausilippu', 'matkalippu', '_taksi', '_uber_', '_bolt_', 'bensa', 'polttoaine', 'lataus', 'pysäköinti', 'parkki', 'lento', 'lautta', 'laivalippu', 'pyörä', '_fillari', 'potkulauta', 'sähköpotku', '_voi scooter', '_tier_', 'diesel', '_neste_', '_abc-asema', 'autopesu', '_renkaat', 'rengas', 'autokorjaamo', 'katsastus', 'liikennevakuutus', 'kaskovakuutus', '_sakko', 'onnibus', 'hotelli', 'airbnb', 'booking', 'lentokenttä', '_viisumi', '_laiva', 'finnair', 'ryanair', 'tallink', 'viking line'],
    style: ['vaate', 'vaattee', 'kengät', 'kenkä', 'saappaat', 'tennarit', 'mekko', 'hame', '_paita', '_paidat', 'pusero', 'villapai', '_takki', '_housut', 'farkut', 'sukat', 'sukka', 'laukku', 'korvakoru', 'sandaalit', 'tohvelit', 'alusvaat', 'rintaliivi', 'sukkahousu', '_pipo', '_hattu', '_lippis', 'kaulahuivi', '_hanskat', '_käsineet', '_vyö_', 'aurinkolasit', 'rannekello', 'sormus', 'rannekoru', '_korut', '_koru_', '_puku_', 'shortsit', 'huppari', '_reppu', 'lompakko', 'pesula', 'ompelija', '_zara_', '_h&m_', 'zalando', 'vinted', '_kirppis', 'decathlon', 'marimekko'],
    care: ['kampaaj', 'parturi', 'apteekki', 'lääke', 'lääkäri', 'hammaslääk', 'kosmeti', 'kasvohoito', 'manikyyri', 'kynnet', '_voide', 'shampoo', 'hieron', 'hieroja', 'terapia', 'psykolog', '_sali', 'kuntosali', 'jooga', 'pilates', 'uimahalli', 'hammastahna', 'hammasharja', 'pillerit', 'vitamiini', 'sairaala', 'klinikka', 'fysio', 'optikko', 'piilolinssi', 'silmälasit', 'pedikyyri', 'sokerointi', 'solarium', '_spa_', '_sauna', 'uima-allas', 'uinti', 'personal trainer', '_treeni', 'deodorantti', '_saippua', 'suihkugeeli', '_siteet', 'tamponi', 'partaterä', 'partakone', 'hajuvesi', 'parfyymi', 'meikki', 'meikit', 'huulipuna', 'ripsiväri', 'aurinkorasva', '_kicks_', 'sephora']
  },

  today: ['tänään', 'tänä aamuna', 'tänään iltapäivällä'],
  /** Not `illalla` alone: `perjantaina illalla`. */
  tonight: ['tänä iltana', 'tänään illalla', 'ensi yönä', 'tänä yönä'],
  tomorrow: ['huomenna', 'huomiseksi'],
  dayAfterTomorrow: ['ylihuomenna'],
  partsOfDay: ['aamulla', 'aamupäivällä', 'iltapäivällä', 'illalla'],

  weekdays: [
    forms('sunnuntai'),
    forms('maanantai'),
    forms('tiistai'),
    ['keskiviikko', 'keskiviikkona', 'keskiviikoksi', 'keskiviikkoaamuna', 'keskiviikkoiltana', 'keskiviikkoiltapäivänä'],
    forms('torstai'),
    forms('perjantai'),
    forms('lauantai')
  ],
  weekdaysRepeated: [['sunnuntaisin'], ['maanantaisin'], ['tiistaisin'], ['keskiviikkoisin'], ['torstaisin'], ['perjantaisin'], ['lauantaisin']],
  /** `Su`, `la` and `to` count only at the end of a line, or at its start when an hour follows. */
  weekdaysShort: [['su', 'su.'], ['ma', 'ma.'], ['ti', 'ti.'], ['ke', 'ke.'], ['to', 'to.'], ['pe', 'pe.'], ['la', 'la.']],
  beforeWeekday: ['ensi', 'tänä', 'tulevana', 'viimeistään'],
  nextWeek: ['ensi viikon', 'ensi viikolla'],
  every: ['joka'],

  months: [month('tammi'), month('helmi'), month('maalis'), month('huhti'), month('touko'), month('kesä'), month('heinä'), month('elo'), month('syys'), month('loka'), month('marras'), month('joulu')],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['viimeistään', 'ennen'],
  ordinals: ['.'],
  shortDates: false,
  slashDates: true,
  ofMonth: [],

  at: ['klo', 'klo.', 'kello', 'noin klo'],
  clockWords: ['klo', 'klo.', 'kello', 'noin klo'],
  oclock: [],
  hourWords: [],
  halfTo: ['puoli'],
  /** `Illalla 8`; and with them `19.30`, as clocks are written here, is a time also without `klo`. */
  amBefore: ['aamulla', 'aamupäivällä'],
  pmBefore: ['iltapäivällä', 'illalla'],
  nightBefore: ['yöllä'],
  /** Empty: people write 24 hours, so `klo 6` is in the morning and three in the afternoon is `klo 15`. */
  am: [],
  pm: ['iltapäivällä', 'illalla'],
  noon: ['keskipäivällä', 'puoliltapäivin'],
  afterHour: ['ja', 'kotona', 'keskustassa'],
  evening: ['ilta', 'illalla', 'iltana', 'illaksi', 'illallinen', 'leffa', 'leffailta', 'elokuviin', 'elokuvat', 'konsertti', 'teatteri', 'bileet', 'juhlat', 'peli-ilta', 'afterwork', ...['sunnuntai', 'maanantai', 'tiistai', 'keskiviikko', 'torstai', 'perjantai', 'lauantai'].flatMap((day) => [`${day}iltana`, `${day}-iltana`])],

  birthday: ['synttärit', 'syntymäpäivä', 'syntymäpäivät', 'nimipäivä', 'nimipäivät', 'vuosipäivä', 'hääpäivä'],
  looseEnd: ['klo', 'kello'],
  beforeAccount: ['mun', 'minun', 'omalta'],
  afterAccount: ['isellä', 'lla', 'llä', 'lta', 'ltä', 'sta', 'stä', 'na'],
  looseStart: [],
  beforeThing: [],

  pictures: {
    japan: ['japani', 'kioto', 'kyoto', 'tokio', 'osaka', 'fuji', 'nara', 'sapporo'],
    paris: ['pariisi', 'ranska', 'lyon', 'provence', 'nizza', 'disneyland'],
    london: ['lontoo', 'englanti', 'britannia', 'skotlanti', 'edinburgh', 'irlanti', 'dublin'],
    italy: ['italia', 'rooma', 'venetsia', 'firenze', 'milano', 'napoli', 'sisilia', 'toscana', 'gardajärvi'],
    newyork: ['new york', 'usa', 'amerikka', 'chicago', 'boston', 'miami', 'san francisco', 'singapore', 'dubai', 'kaupunkiloma', 'berliini', 'tukholma', 'kööpenhamina', 'tallinna'],
    africa: ['afrikka', 'safari', 'kenia', 'tansania', 'sansibar', 'namibia', 'marokko'],
    egypt: ['egypti', 'kairo', 'luxor', 'hurghada', 'petra', 'jordania'],
    greece: ['kreikka', 'santorini', 'ateena', 'kreeta', 'rodos', 'korfu', 'mykonos', 'lissabon', 'portugali', 'kypros'],
    beach: ['ranta', 'meri', 'meren', 'loma', 'kesä', 'kesäloma', 'mökki', 'mökille', 'juhannus', 'hanko', 'ahvenanmaa', 'saaristo', 'kanaria', 'teneriffa', 'mallorca', 'espanja', 'barcelona', 'thaimaa', 'bali', 'malediivit', 'meksiko', 'karibia', 'kroatia', 'surffa'],
    mountains: ['tunturi', 'lappi', 'lapin', 'levi', 'ylläs', 'ruka', 'saariselkä', 'vaellus', 'vaeltam', 'retkeily', 'teltta', 'hiihto', 'hiihtoloma', 'laskettelu', 'lumilautailu', 'alpit', 'norja', 'islanti', 'sveitsi', 'itävalta', 'nepal', 'kanada', 'vuori'],
    balloons: ['matka', 'reissu', 'retki', 'turkki', 'istanbul', 'kappadokia'],
    birthday: ['synttärit', 'syntymäpäiv', 'vuosipäiv', 'nimipäiv'],
    wedding: ['häät', 'häihin', 'hääpäivä', 'kihlajaiset', 'polttarit', 'morsian', 'häämatka', 'vihkiäi'],
    party: ['juhlat', 'bileet', 'uusivuosi', 'uudenvuode', 'vappu', 'pääsiäinen', 'pikkujoulut', 'rapujuhlat', 'festari', 'ilotulitus', 'rippijuhlat', 'luokkakokous'],
    christmas: ['joulu', 'jouluaatto', 'joululoma', 'talvi', 'lumi'],
    concert: ['konsertti', 'keikka', 'teatteri', 'ooppera', 'baletti', 'musikaali', 'esitys', 'kiertue'],
    baby: ['vauva', 'ristiäiset', 'laskettu aika', 'babyshower'],
    home: ['uusi koti', 'muutto', 'tuparit', 'tupaantuliais', 'asunto', 'uusi talo', 'remontti', 'ateljee'],
    study: ['valmistuj', 'ylioppilas', 'lakkiaiset', 'lakki', 'tentti', 'kirjoitukset', 'yliopisto', 'pääsykoe', 'gradu', 'kevätjuhla'],
    race: ['kisa', 'kilpailu', 'maraton', 'puolimaraton', 'triathlon', 'turnaus', 'ottelu', 'peli', 'juoksu', 'matsi']
  },

  nameless: { plan: 'Jotain mukavaa', expense: 'Kulu', habit: 'Uusi rutiini' },
  weekly: (name, weekday) => `${name}, ${REPEATED[weekday]}`
};
