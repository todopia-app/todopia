import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['každou neděli', 'každé pondělí', 'každé úterý', 'každou středu', 'každý čtvrtek', 'každý pátek', 'každou sobotu'];

/** In a hurry people leave the accents off: `zitra`, `patek`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.normalize('NFD').replace(/\p{M}/gu, '')]))];

export const grammar: Grammar = {
  note: typed('poznámka', 'poznámka:', 'nápad:', 'myšlenka:'),
  habit: typed('návyk', 'návyk:'),

  everyDay: typed('každý den', 'každej den', 'denně', 'každodenně', 'den co den'),
  everyMorning: typed('každé ráno', 'každý ráno', 'každý den ráno'),
  everyEvening: typed('každý večer', 'každej večer', 'každý den večer', 'večer co večer', 'každou noc'),

  spent: typed('utratila jsem', 'utratil jsem', 'utraceno', 'zaplatila jsem', 'zaplatil jsem', 'zaplaceno'),
  money: {
    CZK: typed('kč', 'czk', 'korun', 'koruny', 'koruna', 'korunu'),
    EUR: ['euro', 'eura', 'eur'],
    GBP: ['libra', 'libry', 'liber'],
    PLN: typed('zlotý', 'zloté', 'zlotých'),
    HUF: typed('forintů', 'forinty'),
    CHF: typed('frank', 'franky', 'franků'),
    TRY: ['liry', 'lir'],
    other: typed('dolar', 'dolary', 'dolarů')
  },
  categories: {
    food: typed(
      '_kafe_',
      '_kafíčko_',
      '_káva_',
      '_kávu_',
      '_kávy_',
      'kavárn',
      'latte',
      'cappuccino',
      'matcha',
      '_čaj_',
      'snídan',
      '_oběd',
      'večeř',
      'brunch',
      'svačin',
      '_jídlo_',
      'potravin',
      'nákup',
      'chleb',
      'chléb',
      'pečiv',
      'rohlík',
      'pekárn',
      'pekař',
      '_dort',
      'zákusk',
      'zmrzlin',
      'pizz',
      'sushi',
      'burger',
      'kebab',
      '_pivo_',
      '_víno_',
      'ovoce',
      'zelenin',
      '_trh_',
      '_trhy_',
      'restaurac',
      'hospod',
      'bistr',
      '_albert_',
      '_lidl_',
      'kaufland',
      '_billa_',
      '_tesco_',
      '_ryb', 'losos', 'tuňák', 'krevet', 'kuře', 'kuřec', '_maso', 'hověz', 'vepřov', 'mleté', 'šunk', 'salám', 'klobás', 'párky', 'párek', 'párků', 'slanin', '_sýr', '_mléko', 'jogurt', 'tvaroh', 'smetan', '_máslo', 'vejce', 'vajíčk', '_rýže', 'těstovin', 'špaget', '_mouka', '_mouku', '_cukr_', 'omáčk', 'brambor', 'rajč', 'okurk', 'mrkev', 'cibul', 'česnek', 'papriky', 'salát', 'banán', 'jablk', 'pomeranč', 'citron', 'jahod', 'meloun', 'hrozn', 'ořech', 'čokolád', 'bonbon', 'sušenk', 'oplatk', 'chips', 'brambůrk', 'dezert', '_džus', 'limonád', '_kofola', 'minerálk', 'alkohol', 'koktejl', 'polévk', 'sendvič', 'guláš', 'svíčkov', 'knedl', 'řízek', 'langoš', 'hranolk', 'kakao', 'smoothie', 'dámejídlo', 'foodora', '_wolt_', '_bolt food_', 'rohlik.cz', 'košík.cz', 'supermarket', '_penny_', '_globus_', '_makro_', 'mcdonald', '_kfc_', 'starbucks', 'croissant'
    ),
    home: typed('nájem', 'nájm', 'elektřin', '_proud_', '_plyn_', 'za vodu', 'topení', '_účet_', 'internet', 'za telefon', 'paušál', 'nábyt', 'ikea', 'kytk', 'květin', 'hypoték', 'barva', 'barvu', 'inkaso', 'sipo_', '_čez_', 'vodné', 'teplo_', 'úklid', 'uklízečk', 'prací prášek', 'prášek na praní', 'čistič', '_jar_', 'toaletní papír', 'žárovk', 'baterk', 'baterie', 'závěs', 'povlečen', 'polštář', 'deka_', 'ručník', 'pánev', 'hrnec', 'konvic', 'vysavač', 'lednic', 'pračk', 'nářadí', 'instalatér', 'elektrikář', 'oprava bytu', 'rekonstrukc', 'hornbach', '_obi_', 'bauhaus', 'jysk', '_mobil_', 'tarif', 'vodafone', '_o2_', 't-mobile', 'krmiv', 'žrádlo', 'granule', 'veterin'),
    travel: typed('tramvaj', 'autobus', '_bus_', '_metro_', '_vlak', 'jízdenk', 'lítačk', 'taxi', 'taxík', '_uber_', '_bolt_', 'benzín', '_nafta_', '_naftu_', 'tankován', 'parkován', 'letenk', '_mhd_', 'trolejbus', '_čd_', 'regiojet', 'flixbus', 'liftago', 'koloběžk', '_kolo_', 'pneumatik', 'myčk', 'autoservis', 'servis auta', 'technick', 'povinné ruč', 'dálničn', 'pokut', 'palivo', '_shell_', '_omv_', 'hotel', 'airbnb', 'booking', 'letiště', '_vízum', 'trajekt', 'ryanair', 'parkov'),
    style: typed('oblečen', '_boty_', 'tenisky', '_šaty_', 'sukně', 'sukni', 'kalhoty', 'džíny', '_bunda_', '_bundu_', 'kabát', '_svetr', 'mikin', 'tričk', 'košil', 'ponožk', 'kabelk', '_obuv', 'sandál', 'pantofl', 'spodní prádlo', 'podprsenk', 'punčoch', '_čepic', '_šál_', '_šála', 'rukavic', '_pásek', 'brýle', 'hodinky', 'náušnic', 'prsten', 'náramek', 'šperk', '_oblek', 'kraťas', 'legín', 'batoh', 'peněženk', 'čistírn', 'krejčov', 'zara', 'h&m', '_cos_', 'reserved', 'zalando', 'vinted', 'deichmann', 'decathlon'),
    care: typed('kadeřni', '_holič', 'stříhán', 'lékárn', '_léky_', 'doktor', 'lékař', 'zubař', 'kosmeti', '_nehty_', 'manikúr', '_krém', 'šampon', 'rossmann', 'masáž', 'terapi', 'posilovn', '_fitko_', '_jóga_', '_jógu_', 'permanentk', 'zubní', '_prášky_', 'vitamín', 'nemocnic', 'klinik', 'poliklinik', 'psycholog', '_brýle na čtení', 'čočky', 'barber', 'pedikúr', 'depilac', 'solárium', '_spa_', 'sauna', 'bazén', 'plavání', 'pilates', 'trenér', 'deodorant', 'mýdlo', 'sprchový', 'vložky', 'tampon', '_holen', 'žiletk', 'parfém', 'voňavk', 'makeup', 'make-up', 'rtěnk', 'řasenk', 'opalovac', '_dm_', '_teta_', 'dr. max', '_benu_', 'notino', 'sephora')
  },

  today: typed('dnes', 'dneska', 'na dnes', 'na dnešek'),
  tonight: typed('dnes večer', 'dneska večer'),
  tomorrow: typed('zítra', 'na zítra', 'na zítřek'),
  dayAfterTomorrow: typed('pozítří', 'na pozítří'),
  partsOfDay: typed('ráno', 'dopoledne', 'odpoledne', 'večer', 'v noci'),

  weekdays: [
    typed('neděle', 'neděli'),
    typed('pondělí', 'pondělek'),
    typed('úterý', 'úterek'),
    typed('středa', 'středu', 'středy'),
    typed('čtvrtek', 'čtvrtka'),
    typed('pátek', 'pátku'),
    ['sobota', 'sobotu', 'soboty']
  ],
  /** „Do středy“ is one Wednesday, „ve středy“ is every one. */
  weekdaysRepeated: [typed('o nedělích'), typed('pondělky'), typed('úterky'), typed('ve středy'), typed('čtvrtky'), typed('pátky'), ['v soboty']],
  /** Not „ne“, which is also “no”. */
  weekdaysShort: [['ned', 'ned.'], ['po', 'po.', 'pon'], typed('út', 'út.'), typed('st', 'stř', 'st.'), typed('čt', 'čt.', 'čtv'), typed('pá', 'pá.', 'pát'), ['so', 'so.', 'sob']],
  beforeWeekday: typed(
    'v',
    've',
    'na',
    'do',
    'od',
    'tento',
    'tuto',
    'toto',
    'tuhle',
    'příští',
    'v příští',
    'na příští',
    'další',
    'tenhle'
  ),
  every: typed('každý', 'každou', 'každé', 'každej'),

  months: [
    typed('ledna', 'leden', 'led'),
    typed('února', 'únor', 'úno'),
    typed('března', 'březen', 'bře'),
    ['dubna', 'duben', 'dub'],
    typed('května', 'květen', 'kvě'),
    typed('června', 'červen', 'čvn'),
    typed('července', 'červenec', 'čvc'),
    ['srpna', 'srpen', 'srp'],
    typed('září', 'zář'),
    typed('října', 'říjen', 'říj'),
    ['listopadu', 'listopad', 'lis'],
    ['prosince', 'prosinec']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['dne', 'do', 'od', 'na'],
  ordinals: ['.'],
  shortDates: true,
  ofMonth: [],

  at: typed('v', 've', 'od', 'kolem', 'okolo', 'asi v'),
  oclock: [],
  hourWords: ['hodin', 'hodiny', 'hodinu', 'hod', 'hod.', 'h'],
  halfTo: typed('půl'),
  am: typed('ráno', 'dopoledne', 'v noci'),
  pm: typed('večer', 'odpoledne'),
  noon: typed('v poledne', 'poledne'),
  afterHour: ['s', 'se', 'v', 've', 'na', 'u', 'do', 'a', 'k', 'ke', 'online'],
  evening: typed('večer', 'večeře', 'kino', 'film', 'filmy', 'divadlo', 'představení', 'opera', 'balet', 'koncert', 'párty', 'oslava', 'mejdan', 'víno', 'pivo', 'drink', 'rande'),

  birthday: typed('narozeniny', 'svátek'),
  looseEnd: ['v', 've', 'na', 'do', 'od', 'za', 's', 'se', 'a', 'o'],
  beforeAccount: ['z', 'ze', 's', 'se', 'na', 'v', 've', 'přes', 'moje', 'mojí', 'mé'],
  /** None: „do banky“, „na nákup“ and „k zubaři“ begin with one for a reason. */
  looseStart: [],
  beforeThing: ['za', 'na'],

  pictures: {
    japan: typed('kjót', 'kyoto', 'toki', 'ósaka', 'japon', 'fudži'),
    paris: typed('paříž', 'franci', 'provenc', 'lyon'),
    london: typed('londýn', 'angli', 'británi', 'skotsk', 'irsk', 'edinburg'),
    italy: typed('řím', 'itáli', 'benátk', 'florenc', 'milán', 'neapol', 'sicíli', 'toskán', 'sardin', 'bibione', 'lignano'),
    newyork: typed('new york', 'new yorku', 'usa', 'amerik', 'chicag', 'dubaj', 'singapur'),
    africa: typed('afrik', 'safari', 'keň', 'tanzani', 'zanzibar', 'marok', 'namibi'),
    egypt: typed('egypt', 'káhir', 'hurghad', 'marsa alam', 'jordánsk'),
    greece: typed('řeck', 'santorini', 'atén', 'kréta', 'krétu', 'krétě', 'korfu', 'rhodos', 'kypr', 'portugal', 'lisabon', 'madeir'),
    beach: typed('pláž', 'moře', 'moři', 'oceán', 'ostrov', 'chorvatsk', 'španělsk', 'barcelon', 'mallorc', 'kanársk', 'bulharsk', 'albáni', 'bali', 'maledi', 'thajsk', 'dovolen', 'prázdniny', 'léto'),
    mountains: typed('hory', 'hor', 'horách', 'krkonoš', 'šumav', 'jeseník', 'beskyd', 'tatry', 'tater', 'alpy', 'alpách', 'dolomit', 'lyže', 'lyžov', 'snowboard', 'stan', 'pod stan', 'švýcarsk', 'norsk', 'island', 'rakousk', 'nepál', 'kanad', 'túra', 'čundr'),
    balloons: typed('výlet', 'cesta', 'tureck', 'kappadoki', 'istanbul', 'gruzi', 'víkend', 'vídeň', 'krakov', 'berlín', 'budapešť'),
    birthday: typed('narozenin', 'výročí', 'svátek'),
    wedding: typed('svatb', 'zásnub', 'líbánk', 'rozlučka se svobodou', 'nevěst'),
    party: typed('oslav', 'párty', 'silvestr', 'nový rok', 'festival', 'ples', 'ohňostroj', 'sraz', 'mejdan'),
    christmas: typed('vánoc', 'štědrý den', 'ježíš', 'mikuláš', 'advent', 'zima', 'sníh'),
    concert: typed('koncert', 'divadl', 'opera', 'operu', 'balet', 'muzikál', 'představení'),
    baby: typed('miminko', 'mimčo', 'porod', 'křtiny', 'baby'),
    home: typed('nový domov', 'nový byt', 'byt', 'dům', 'stěhován', 'kolaudačk', 'chalup', 'chata', 'ateliér', 'rekonstrukc'),
    study: typed('promoc', 'státnic', 'zkoušk', 'maturit', 'diplom', 'bakalářk', 'škola', 'vejšk'),
    race: typed('závod', 'maraton', 'půlmaraton', 'triatlon', 'zápas', 'turnaj', 'běh')
  },

  nameless: { plan: 'Něco hezkého', expense: 'Výdaj', habit: 'Nový návyk' },
  weekly: (name, weekday) => `${name}, ${EACH_WEEKDAY[weekday]}`
};
