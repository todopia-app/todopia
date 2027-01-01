import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['svake nedelje', 'svakog ponedeljka', 'svakog utorka', 'svake srede', 'svakog četvrtka', 'svakog petka', 'svake subote'];

const PLAIN: Record<string, string> = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'dj' };
const CYRILLIC: Record<string, string> = {
  lj: 'љ', nj: 'њ', dž: 'џ', a: 'а', b: 'б', v: 'в', g: 'г', d: 'д', đ: 'ђ', e: 'е', ž: 'ж', z: 'з', i: 'и', j: 'ј', k: 'к', l: 'л', m: 'м', n: 'н',
  o: 'о', p: 'п', r: 'р', s: 'с', t: 'т', ć: 'ћ', u: 'у', f: 'ф', h: 'х', c: 'ц', č: 'ч', š: 'ш'
};
/** The planner writes in Latin letters, people write as they like: `sreda`, `среда`, and in a hurry `cetvrtak`. */
const typed = (...words: string[]): string[] => [
  ...new Set(words.flatMap((word) => [word, word.replace(/[čćšžđ]/g, (letter) => PLAIN[letter]!), word.replace(/lj|nj|dž|\p{L}/gu, (letter) => CYRILLIC[letter] ?? letter)]))
];

export const grammar: Grammar = {
  note: typed('beleška', 'beleška:', 'ideja:', 'misao:'),
  habit: typed('navika', 'navika:'),

  everyDay: typed('svaki dan', 'svakog dana', 'svakodnevno', 'dnevno'),
  everyMorning: typed('svako jutro', 'svakog jutra', 'svaki dan ujutru'),
  everyEvening: typed('svako veče', 'svake večeri', 'svaki dan uveče', 'svake noći'),

  spent: typed('potrošila sam', 'potrošio sam', 'potrošeno', 'platila sam', 'platio sam', 'dala sam', 'dao sam', 'plaćeno'),
  money: {
    RSD: typed('din', 'din.', 'dinara', 'dinar', 'rsd'),
    EUR: typed('evro', 'evra', 'evrića', 'eur', 'eura'),
    BAM: typed('maraka', 'marke'),
    GBP: typed('funti', 'funta', 'funte'),
    CHF: typed('franaka', 'franka'),
    HUF: typed('forinti'),
    other: typed('dolar', 'dolara', 'kruna')
  },
  categories: {
    food: typed(
      '_kafa_',
      '_kafu_',
      '_kafe_',
      '_kafica_',
      'kafić',
      'latte',
      'kapućino',
      'mača_',
      '_čaj_',
      'doručak',
      'ručak',
      'večer',
      '_užin',
      'branč',
      '_hrana_',
      'namirnic',
      'nabavk',
      'pijac',
      '_hleb_',
      'pekar',
      'pecivo',
      'burek',
      'gibanic',
      'kolač',
      '_torta_',
      'sladoled',
      '_pica_',
      '_picu_',
      'pizz',
      'suši',
      'burger',
      'ćevap',
      'pljeskavic',
      'giros',
      '_pivo_',
      '_vino_',
      '_voće_',
      'povrće',
      'restoran',
      'kafan',
      'maksi',
      '_idea_',
      '_lidl_',
      '_riba_', '_ribe_', '_ribu_', 'losos', '_tuna', '_tune', '_tunj', 'škamp', 'pilet', '_meso_', '_mesa_', 'junet', 'svinjet', 'mlev', 'kobasic', 'viršl', '_šunk', 'pršut', 'slanin', '_sir_', '_sira_', 'kačkavalj', '_mleko', 'jogurt', 'pavlak', '_kajmak', '_puter_', '_jaja_', '_pirinač', 'testenin', 'špaget', '_brašno', 'šećer', '_sos_', 'krompir', 'paradajz', 'krastav', 'šargarep', '_luk_', 'salat', 'banan', 'jabuk', 'pomorandž', 'limun', 'jagod', 'lubenic', 'grožđ', 'orah', 'čokolad', 'bombon', '_keks', 'čips', 'dezert', '_sok_', '_sokovi', 'kisela voda', 'rakij', 'koktel', '_supa_', '_supu_', 'čorb', 'sendvič', 'krofn', 'kroasan', 'palačink', '_sarma_', '_sarmu_', '_sarme_', 'ajvar', 'smuti', 'kakao', 'mesar', 'ribarnic', 'menza_', 'menzu_', 'menze_', '_glovo_', '_wolt_', '_roda_', 'univereksport', '_dis_', 'mercator', '_aroma_', 'supermarket', 'prodavnic', 'mekdonalds', 'mcdonald', '_kfc_', 'starbucks'
    ),
    home: typed('kirij', 'stanarin', '_struja_', '_struju_', '_gas_', '_voda_', 'grejanje', 'komunalij', 'infostan', '_račun', 'internet', 'za telefon', 'nameštaj', 'ikea', '_cveće_', 'saksij', 'kredit', '_farba_', '_farbu_', '_boja_', '_eps_', 'stambeni kredit', 'đubre', 'smeće', 'čišćenje', 'čistačic', 'deterdžent', 'prašak za veš', 'omekšivač', 'toalet papir', 'ubrus', 'sijalic', 'baterij', 'zaves', 'posteljin', 'jastuk', 'ćebe', 'peškir', 'tiganj', 'šerp', 'kuvalo', 'usisivač', 'frižider', 'veš mašin', '_alat_', 'vodoinstalater', 'električar', 'majstor', 'renoviranj', '_jysk_', 'emmezeta', 'uradi sam', '_sbb_', '_mts_', '_yettel_', '_a1_', 'hrana za psa', 'hrana za mačk', 'veterinar', 'sušilic'),
    travel: typed('tramvaj', 'autobus', '_bus_', 'trolejbus', '_voz', 'mesečna karta', '_karta za voz', 'taksi', 'taxi', '_yandex_', '_benzin', '_gorivo_', '_dizel_', 'parking', 'putarin', 'avion', '_let_', '_gsp_', 'bg voz', 'soko voz', 'flixbus', '_bicikl', 'trotinet', 'cargo_', 'dizel', 'pumpa_', '_nis_', '_omv_', '_mol_', 'perionica', '_gume_', 'automehaničar', 'servis auta', 'tehnički pregled', 'registracij', 'osiguranje auta', '_kazna', '_kaznu', 'hotel', 'smeštaj', 'airbnb', 'booking', 'aerodrom', '_viza_', '_vizu_', 'trajekt', 'air serbia', 'wizz', 'ryanair'),
    style: typed('odeć', 'cipele', 'čizme', 'patike', 'haljin', 'suknj', 'pantalone', 'farmerke', '_jakna_', '_jaknu_', 'kaput', 'džemper', 'duks', 'majic', 'košulj', 'čarap', 'tašn', 'torb', 'obuć', 'sandal', 'papuč', 'donji veš', 'brushalter', 'gaćic', 'gaće', '_hulahop', '_kapa_', '_kapu_', '_šal_', 'rukavic', '_kaiš', 'naočare za sunce', '_sat_', 'minđuš', 'prsten', 'narukvic', 'ogrlic', 'nakit', 'odelo', 'šorts', 'šorc', 'helank', 'ranac', 'novčanik', 'hemijsk', 'krojač', '_zara_', '_h&m_', 'sinsay', 'pepco', 'deichmann', 'decathlon'),
    care: typed('frizer', 'šišanje', 'apotek', 'lekov', 'lekar', 'doktor', 'zubar', 'kozmeti', '_nokti_', '_nokte_', 'manikir', '_krem', 'šampon', '_dm_', 'masaž', 'terapij', 'teretan', '_joga_', '_jogu_', 'pilates', 'pasta za zube', 'četkica za zube', 'tablet', 'vitamin', 'bolnic', 'klinik', 'analize', 'fizioterap', 'psiholog', 'sočiva', 'optik', 'berber', 'pedikir', 'depilacij', 'solarijum', '_spa_', 'saun', 'bazen', 'trener', 'dezodorans', 'sapun', 'gel za tuširanje', 'ulošc', 'tampon', 'žilet', 'brijač', 'parfem', 'šmink', 'karmin', 'maskar', '_lilly_', '_benu_')
  },

  today: typed('danas', 'za danas'),
  tonight: typed('večeras', 'danas uveče'),
  tomorrow: typed('sutra', 'za sutra'),
  dayAfterTomorrow: typed('prekosutra', 'za prekosutra'),
  partsOfDay: typed('ujutru', 'ujutro', 'pre podne', 'prepodne', 'popodne', 'po podne', 'uveče'),

  weekdays: [
    typed('nedelja', 'nedelju', 'nedelje'),
    typed('ponedeljak', 'ponedeljka'),
    typed('utorak', 'utorka'),
    typed('sreda', 'sredu', 'srede'),
    typed('četvrtak', 'četvrtka'),
    typed('petak', 'petka'),
    typed('subota', 'subotu', 'subote')
  ],
  weekdaysRepeated: [typed('nedeljom'), typed('ponedeljkom'), typed('utorkom'), typed('sredom'), typed('četvrtkom'), typed('petkom'), typed('subotom')],
  weekdaysShort: [typed('ned', 'ned.'), typed('pon', 'pon.'), typed('uto', 'uto.'), typed('sre', 'sre.'), typed('čet', 'čet.'), typed('pet', 'pet.'), typed('sub', 'sub.')],
  beforeWeekday: typed('u', 'za', 'do', 'od', 'ovaj', 'ovu', 'ove', 'u ovaj', 'u ovu', 'sledeći', 'sledeću', 'sledeće', 'u sledeći', 'u sledeću', 'naredni', 'narednu', 'naredne'),
  every: typed('svaki', 'svaku', 'svake', 'svakog'),

  months: [
    typed('januara', 'januar', 'jan'),
    typed('februara', 'februar', 'feb'),
    typed('marta', 'mart', 'mar'),
    typed('aprila', 'april', 'apr'),
    typed('maja', 'maj'),
    typed('juna', 'jun', 'juni'),
    typed('jula', 'jul', 'juli'),
    typed('avgusta', 'avgust', 'avg'),
    typed('septembra', 'septembar', 'sept', 'sep'),
    typed('oktobra', 'oktobar', 'okt'),
    typed('novembra', 'novembar', 'nov'),
    typed('decembra', 'decembar', 'dec')
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: typed('do', 'od', 'za'),
  ordinals: ['.'],
  shortDates: true,
  ofMonth: [],

  at: typed('u', 'od', 'oko'),
  oclock: [],
  hourWords: typed('časova', 'časa', 'čas', 'sati', 'sata', 'sat', 'h'),
  /** `19h`; under seven it is how long something takes. */
  hourMark: ['h', 'х'],
  pastHour: Object.fromEntries(([['i po', 30], ['i 15', 15], ['i 30', 30], ['i 45', 45]] as const).flatMap(([words, minutes]) => typed(words).map((word) => [word, minutes]))),
  halfTo: typed('pola'),
  am: typed('ujutru', 'ujutro', 'pre podne', 'prepodne'),
  pm: typed('uveče', 'popodne', 'po podne'),
  noon: typed('u podne'),
  afterHour: typed('s', 'sa', 'u', 'na', 'kod', 'do', 'i', 'onlajn', 'online'),
  evening: typed('večeras', 'uveče', 'veče', 'večera', 'večeru', 'bioskop', 'film', 'pozorište', 'predstava', 'opera', 'balet', 'koncert', 'žurka', 'svirka', 'vino', 'pivo', 'piće', 'izlazak', 'dejt'),

  birthday: typed('rođendan', 'slava', 'imendan'),
  looseEnd: typed('u', 'na', 'do', 'od', 'za', 's', 'sa', 'i', 'oko'),
  beforeAccount: ['s', 'sa', 'iz', 'na', 'u', 'preko', 'moja', 'moje', 'mog', 'moju'],
  /** None: „do banke”, „na pijacu” and „u šetnju” begin with one for a reason. */
  looseStart: [],
  beforeThing: typed('za', 'na'),

  pictures: {
    japan: typed('kjoto', 'kyoto', 'toki', 'osak', 'japan', 'fudži'),
    paris: typed('pariz', 'francusk', 'provans', 'lion'),
    london: typed('london', 'englesk', 'britanij', 'škotsk', 'irsk', 'edinburg'),
    italy: typed('rim', 'italij', 'venecij', 'firenc', 'milan', 'napulj', 'sicilij', 'toskan', 'bolonj', 'trst'),
    newyork: typed('njujork', 'new york', 'sad', 'amerik', 'čikag', 'dubai', 'singapur'),
    africa: typed('afrik', 'safari', 'kenij', 'tanzanij', 'zanzibar', 'marok'),
    egypt: typed('egipat', 'egipt', 'kair', 'hurgad', 'jordan'),
    greece: typed('grčk', 'santorini', 'atin', 'solun', 'krit', 'krf', 'tasos', 'halkidik', 'sitonij', 'kasandr', 'lefkad', 'parg', 'kipar', 'portugal', 'lisabon'),
    beach: typed('plaž', 'more', 'moru', 'okean', 'ostrv', 'crna gora', 'crnu goru', 'budv', 'kotor', 'ulcinj', 'hrvatsk', 'špansk', 'barselon', 'malt', 'albanij', 'bali', 'maldiv', 'tajland', 'letovanj', 'odmor', 'leto'),
    mountains: typed('planin', 'zlatibor', 'kopaonik', 'tara', 'taru', 'stara planina', 'durmitor', 'jahorin', 'alpi', 'alpima', 'dolomit', 'skijanj', 'ski', 'snoubord', 'kampovanj', 'kamp', 'švajcarsk', 'norvešk', 'island', 'austrij', 'nepal', 'kanad', 'zimovanj'),
    balloons: typed('put', 'putovanj', 'izlet', 'tursk', 'kapadokij', 'istanbul', 'raspust', 'vikend', 'beč', 'prag', 'budimpešt', 'sarajev'),
    birthday: typed('rođendan', 'godišnjic', 'slava', 'slavu'),
    wedding: typed('svadb', 'venčanj', 'veridb', 'medeni mesec', 'devojačk', 'mlada'),
    party: typed('žurk', 'nova godina', 'novu godinu', 'doček', 'slavlj', 'festival', 'exit', 'matursk', 'karneval', 'vatromet'),
    christmas: typed('božić', 'badnj', 'zima', 'sneg', 'sveti nikola'),
    concert: typed('koncert', 'pozorišt', 'opera', 'operu', 'balet', 'mjuzikl', 'predstav', 'svirk'),
    baby: typed('beba', 'bebe', 'porođaj', 'termin', 'krštenj', 'babine'),
    home: typed('novi dom', 'novi stan', 'stan', 'dom', 'kuća', 'kuću', 'selidb', 'useljenj', 'atelje', 'renoviranj', 'vikendic'),
    study: typed('diplom', 'ispit', 'matur', 'fakultet', 'master', 'odbran', 'škola', 'rok'),
    race: typed('trka', 'trku', 'maraton', 'polumaraton', 'triatlon', 'utakmic', 'turnir', 'takmičenj', 'trčanj')
  },

  nameless: { plan: 'Nešto lepo', expense: 'Trošak', habit: 'Nova navika' },
  weekly: (name, weekday) => `${name}, ${EACH_WEEKDAY[weekday]}`
};
