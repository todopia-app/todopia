import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['každú nedeľu', 'každý pondelok', 'každý utorok', 'každú stredu', 'každý štvrtok', 'každý piatok', 'každú sobotu'];

/** In a hurry people leave the accents off: `vecer`, `stvrtok`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.normalize('NFD').replace(/\p{M}/gu, '')]))];

export const grammar: Grammar = {
  note: typed('poznámka', 'poznámka:', 'nápad:', 'myšlienka:'),
  habit: typed('návyk', 'návyk:'),

  everyDay: typed('každý deň', 'denne', 'každodenne', 'deň čo deň'),
  everyMorning: typed('každé ráno', 'každý deň ráno'),
  everyEvening: typed('každý večer', 'každý deň večer', 'večer čo večer', 'každú noc'),

  spent: typed('minula som', 'minul som', 'minuté', 'zaplatila som', 'zaplatil som', 'zaplatené'),
  money: {
    EUR: typed('euro', 'eura', 'eurá', 'eur', 'éčko', 'éčka'),
    CZK: typed('kč', 'korún českých', 'českých korún'),
    GBP: ['libra', 'libry', 'libier'],
    PLN: typed('zlotý', 'zloté', 'zlotých'),
    HUF: typed('forintov', 'forinty'),
    CHF: ['frank', 'franky', 'frankov'],
    TRY: typed('líry', 'lír'),
    other: typed('dolár', 'doláre', 'dolárov', 'koruna', 'koruny', 'korún')
  },
  categories: {
    food: typed(
      '_káva_',
      '_kávu_',
      '_kávy_',
      'kávička',
      'kaviar',
      'latte',
      'cappuccino',
      'matcha',
      '_čaj_',
      'raňajk',
      '_obed',
      'večer',
      'brunch',
      'desiat',
      'olovrant',
      '_jedlo_',
      'potravín',
      'potravin',
      'nákup',
      'chlieb',
      'chleb',
      'pečiv',
      'rožk',
      'pekár',
      '_tort',
      'koláč',
      'zákusk',
      'zmrzlin',
      'pizz',
      'sushi',
      'burger',
      'kebab',
      'pirohy',
      'halušk',
      'lángoš',
      '_pivo_',
      '_víno_',
      'ovocie',
      'zelenin',
      '_trh_',
      '_trhu_',
      'reštaurác',
      'bistro',
      '_lidl_',
      'kaufland',
      '_billa_',
      '_tesco_',
      '_ryb', 'losos', 'tuniak', 'krevet', '_kura_', 'kurac', '_mäso', '_mäsa', 'hovädz', 'bravčov', 'mleté', 'šunk', 'salám', 'klobás', 'párky', 'párok', 'slanin', '_syr_', '_syry', 'bryndz', '_mlieko', 'jogurt', 'tvaroh', 'smotan', '_maslo', '_vajcia', '_vajíčk', '_ryža', '_ryžu', 'cestovin', 'špaget', '_múka', '_múku', '_cukor_', 'omáčk', 'zemiak', 'paradajk', 'uhork', 'mrkv', 'cibuľ', 'cesnak', 'šalát', 'banán', 'jablk', 'pomaranč', 'citrón', 'jahod', 'melón', 'hrozn', 'orech', 'čokolád', 'cukrík', 'keks', 'čips', 'dezert', '_džús', 'limonád', '_kofola', 'minerálk', 'alkohol', 'koktail', 'polievk', 'sendvič', 'guláš', 'rezeň', 'hranolk', 'palacink', 'croissant', 'kakao', 'smoothie', 'jedáleň', '_wolt_', 'bolt food', 'foodora', '_coop_', 'jednota', '_terno_', 'supermarket', 'potraviny', 'mcdonald', '_kfc_', 'starbucks', 'mäsiar'
    ),
    home: typed('nájom', 'nájm', 'elektrin', '_prúd_', '_plyn_', 'za vodu', 'kúrenie', '_účet_', 'internet', 'za telefón', 'paušál', 'nábyt', 'ikea', 'kvetináč', 'rastlin', 'hypoték', 'farba', 'farbu', 'inkaso', '_sipo_', 'energie', '_zse_', '_spp_', 'vodné', 'odpad', 'upratovan', 'prací prášok', 'aviváž', 'jar na riad', 'čistiac', 'toaletný papier', 'kuchynské utierky', 'žiarovk', 'batérie', 'záves', 'obliečk', 'vankúš', '_deka_', '_deku_', 'uterák', 'panvic', '_hrniec', 'kanvic', 'vysávač', 'chladničk', 'práčk', 'náradie', 'inštalatér', 'elektrikár', 'oprava bytu', 'rekonštrukci', 'hornbach', '_obi_', '_jysk_', '_telekom_', '_orange_', '_o2_', 'krmiv', 'granule', 'veterin', '_kvety_'),
    travel: typed('električk', 'električenk', 'autobus', '_bus_', '_metro_', '_mhd_', '_vlak', 'lístok na', 'taxi', 'taxík', '_uber_', '_bolt_', 'benzín', '_nafta_', '_naftu_', 'tankovan', 'parkovan', 'letenk', 'trolejbus', '_zssk_', 'regiojet', 'flixbus', 'leo express', 'blablacar', 'kolobežk', '_bicyk', '_pneumatik', 'autoumyv', 'autoservis', 'servis auta', '_stk_', '_pzp_', 'kasko_', 'diaľničn', '_pokut', 'palivo', '_slovnaft_', '_shell_', '_omv_', '_hotel', 'ubytovan', 'airbnb', 'booking', 'letisk', '_vízum', 'trajekt', 'ryanair', 'wizz', 'parkov'),
    style: typed('oblečen', 'topánk', 'čižm', 'tenisky', '_šaty_', 'sukň', 'nohavice', 'rifle', 'džínsy', '_bunda_', '_bundu_', 'kabát', '_sveter', 'mikin', 'tričk', 'košeľ', 'ponožk', 'kabelk', '_obuv', 'sandál', 'papuč', 'spodná bielizeň', 'spodné prádlo', 'podprsenk', 'pančuch', '_čiapk', '_šál_', '_šály', 'rukavic', '_opasok', 'slnečné okuliare', '_hodinky', 'náušnic', '_prsteň', '_prsten', 'náramok', 'šperk', '_oblek', 'kraťas', 'legín', 'ruksak', 'batoh', 'peňaženk', 'čistiareň', 'krajčír', '_zara_', '_h&m_', 'reserved', 'sinsay', 'pepco', 'zalando', 'vinted', 'deichmann', 'decathlon'),
    care: typed('kaderní', '_holič', 'strihanie', 'lekár', '_lieky_', 'doktor', 'zubár', 'kozmeti', '_nechty_', 'manikúr', '_krém', 'šampón', '_dm_', 'masáž', 'terapi', 'posilňov', '_fitko_', '_joga_', '_jogu_', 'permanentk', 'zubn', 'tabletky', 'vitamín', 'nemocnic', 'klinik', 'poliklinik', 'fyzioterap', 'psychológ', 'šošovk', 'optik', 'barber', 'pedikúr', 'depiláci', 'solárium', '_spa_', 'sauna', 'saunu', 'bazén', 'plaváreň', 'pilates', 'tréner', 'dezodorant', 'mydlo', 'sprchový gél', 'vložky', 'tampón', 'holiac', 'žiletk', 'parfum', 'parfém', 'mejkap', 'make-up', 'rúž_', 'špirála', 'opaľovac', '_teta_', 'dr. max', '_benu_', 'notino', 'sephora')
  },

  today: typed('dnes', 'na dnes', 'na dnešok'),
  tonight: typed('dnes večer'),
  tomorrow: ['zajtra', 'na zajtra'],
  dayAfterTomorrow: ['pozajtra', 'na pozajtra'],
  partsOfDay: typed('ráno', 'doobeda', 'dopoludnia', 'poobede', 'popoludní', 'večer', 'v noci'),

  weekdays: [
    typed('nedeľa', 'nedeľu', 'nedele'),
    ['pondelok', 'pondelka'],
    ['utorok', 'utorka'],
    ['streda', 'stredu', 'stredy'],
    typed('štvrtok', 'štvrtka'),
    ['piatok', 'piatka'],
    ['sobota', 'sobotu', 'soboty']
  ],
  /** „Do stredy“ is one Wednesday, „v stredy“ is every one. */
  weekdaysRepeated: [['v nedele'], ['pondelky'], ['utorky'], ['v stredy'], typed('štvrtky'), ['piatky'], ['v soboty']],
  weekdaysShort: [['ne', 'ned', 'ned.'], ['po', 'po.', 'pon'], ['ut', 'ut.', 'uto'], ['st', 'st.', 'str'], typed('št', 'št.', 'štv'), ['pi', 'pi.', 'pia'], ['so', 'so.', 'sob']],
  beforeWeekday: typed('v', 'vo', 'na', 'do', 'od', 'tento', 'túto', 'v túto', 'budúci', 'budúcu', 'v budúci', 'v budúcu', 'na budúci', 'na budúcu', 'najbližší', 'najbližšiu'),
  every: typed('každý', 'každú', 'každé'),

  months: [
    typed('januára', 'január', 'jan'),
    typed('februára', 'február', 'feb'),
    ['marca', 'marec', 'mar'],
    typed('apríla', 'apríl', 'apr'),
    typed('mája', 'máj'),
    typed('júna', 'jún'),
    typed('júla', 'júl'),
    ['augusta', 'august', 'aug'],
    ['septembra', 'september', 'sept', 'sep'],
    typed('októbra', 'október', 'okt'),
    ['novembra', 'november', 'nov'],
    ['decembra', 'december', 'dec']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: typed('dňa', 'do', 'od', 'na'),
  ordinals: ['.'],
  shortDates: true,
  ofMonth: [],

  at: ['o', 'od', 'okolo', 'asi o'],
  oclock: [],
  hourWords: typed('hodín', 'hodine', 'hodiny', 'hod', 'hod.', 'h'),
  halfTo: ['pol'],
  am: typed('ráno', 'doobeda', 'dopoludnia', 'v noci'),
  pm: typed('večer', 'poobede', 'popoludní'),
  noon: ['napoludnie', 'na poludnie'],
  afterHour: ['s', 'so', 'v', 'vo', 'na', 'u', 'do', 'a', 'k', 'ku', 'online'],
  evening: typed('večer', 'večera', 'večeru', 'kino', 'film', 'filmy', 'divadlo', 'predstavenie', 'opera', 'balet', 'koncert', 'párty', 'oslava', 'víno', 'pivo', 'drink', 'rande'),

  birthday: ['narodeniny', 'meniny'],
  looseEnd: ['v', 'vo', 'na', 'do', 'od', 'za', 's', 'so', 'a', 'o'],
  beforeAccount: ['z', 'zo', 's', 'so', 'na', 'v', 'vo', 'cez', 'moja', 'mojej', 'moje'],
  /** None: „do banky“, „na nákup“ and „k zubárovi“ begin with one for a reason. */
  looseStart: [],
  beforeThing: ['za', 'na'],

  pictures: {
    japan: typed('kjót', 'kyoto', 'toki', 'osaka', 'japons', 'fudži'),
    paris: typed('paríž', 'francúzs', 'provens', 'lyon'),
    london: typed('londýn', 'anglick', 'angli', 'británi', 'škóts', 'írsk', 'edinburg'),
    italy: typed('rím', 'talians', 'benátk', 'florenci', 'milán', 'neapol', 'sicíli', 'toskáns', 'sardín', 'bibione', 'lignano'),
    newyork: typed('new york', 'new yorku', 'usa', 'amerik', 'chicag', 'dubaj', 'singapur'),
    africa: typed('afrik', 'safari', 'keňa', 'kene', 'tanzáni', 'zanzibar', 'marok', 'namíbi'),
    egypt: typed('egypt', 'káhir', 'hurghad', 'marsa alam', 'jordáns'),
    greece: typed('gréck', 'santorini', 'atén', 'kréta', 'krétu', 'kréte', 'korfu', 'rodos', 'cyprus', 'cypr', 'portugals', 'lisabon', 'madeir'),
    beach: typed('pláž', 'more', 'mori', 'oceán', 'ostrov', 'chorváts', 'španiels', 'barcelon', 'malork', 'kanárs', 'bulhars', 'albáns', 'bali', 'maldiv', 'thajs', 'dovolenk', 'prázdniny', 'leto'),
    mountains: typed('hory', 'hôr', 'horách', 'tatry', 'tatier', 'tatrách', 'fatra', 'fatru', 'donovaly', 'jasná', 'chopok', 'alpy', 'alpách', 'dolomit', 'lyže', 'lyžov', 'snowboard', 'stan', 'pod stan', 'švajčiars', 'nórs', 'island', 'rakús', 'nepál', 'kanad', 'túra', 'turistik'),
    balloons: typed('výlet', 'cesta', 'tureck', 'kapadóci', 'istanbul', 'gruzíns', 'víkend', 'viedeň', 'viedne', 'praha', 'prahy', 'krakov', 'budapešť'),
    birthday: typed('narodenin', 'výroči', 'meniny'),
    wedding: typed('svadb', 'zásnub', 'medové týždne', 'rozlúčka so slobodou', 'nevest'),
    party: typed('oslav', 'párty', 'silvester', 'silvestr', 'nový rok', 'festival', 'pohoda', 'ples', 'ohňostroj', 'stretávk'),
    christmas: typed('vianoc', 'štedrý', 'ježiš', 'mikuláš', 'advent', 'zima', 'sneh'),
    concert: typed('koncert', 'divadl', 'opera', 'operu', 'balet', 'muzikál', 'predstaveni'),
    baby: typed('bábätk', 'pôrod', 'krst', 'krstiny', 'baby'),
    home: typed('nový domov', 'nový byt', 'byt', 'dom', 'sťahovan', 'kolaudáci', 'chalup', 'chata', 'ateliér', 'rekonštrukc'),
    study: typed('promóci', 'štátnic', 'skúšk', 'maturit', 'diplom', 'bakalárk', 'škola', 'univerzit'),
    race: typed('pretek', 'maratón', 'polmaratón', 'triatlon', 'zápas', 'turnaj', 'beh')
  },

  nameless: { plan: 'Niečo pekné', expense: 'Výdavok', habit: 'Nový návyk' },
  weekly: (name, weekday) => `${name}, ${EACH_WEEKDAY[weekday]}`
};
