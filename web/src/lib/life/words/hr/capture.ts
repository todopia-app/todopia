import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['svake nedjelje', 'svakog ponedjeljka', 'svakog utorka', 'svake srijede', 'svakog četvrtka', 'svakog petka', 'svake subote'];

const PLAIN: Record<string, string> = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'd' };
/** In a hurry people leave the hooks off: `cetvrtak`, `veceras`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.replace(/[čćšžđ]/g, (letter) => PLAIN[letter]!)]))];

export const grammar: Grammar = {
  note: typed('bilješka', 'bilješka:', 'ideja:', 'misao:'),
  habit: ['navika', 'navika:'],

  everyDay: ['svaki dan', 'svakodnevno', 'svakog dana', 'dnevno'],
  everyMorning: ['svako jutro', 'svaki dan ujutro'],
  everyEvening: typed('svaku večer', 'svake večeri', 'svaki dan navečer', 'svaku noć'),

  spent: typed('potrošila sam', 'potrošio sam', 'potrošeno', 'platila sam', 'platio sam', 'plaćeno'),
  money: {
    EUR: ['euro', 'eura', 'euri', 'eur'],
    BAM: ['maraka', 'marke', 'bam'],
    RSD: ['dinara', 'dinar', 'din'],
    GBP: ['funti', 'funta', 'funte'],
    CHF: ['franaka', 'franak', 'franka'],
    other: ['dolar', 'dolara', 'kuna', 'kune', 'kn', 'kruna']
  },
  categories: {
    food: typed(
      '_kava_',
      '_kavu_',
      '_kave_',
      '_kavica_',
      'kafić',
      'latte',
      'cappuccino',
      'matcha',
      '_čaj_',
      'doručak',
      'ručak',
      'večer',
      'brunch',
      'marend',
      'gablec',
      '_hrana_',
      'namirnic',
      'kupovina',
      'spiza',
      '_plac_',
      'tržnic',
      '_kruh_',
      'pekar',
      'pecivo',
      'burek',
      'kolač',
      '_torta_',
      'sladoled',
      'pizz',
      'sushi',
      'burger',
      'ćevap',
      'kebab',
      '_pivo_',
      '_vino_',
      '_voće_',
      'povrće',
      'restoran',
      'konoba',
      'konzum',
      '_lidl_',
      '_spar_',
      'kaufland',
      '_riba_', '_ribe_', '_ribu_', 'losos', '_tuna_', '_tunu_', 'škamp', 'lignj', 'pileti', '_meso_', '_mesa_', 'junet', 'govedin', 'svinjet', 'mljeven', 'kobasic', 'hrenovk', 'šunka', 'šunku', 'pršut', 'slanin', '_sir_', '_sira_', 'mlijek', 'jogurt', 'vrhnj', '_maslac', '_jaja_', '_riža_', '_rižu_', 'tjestenin', 'špageti', 'brašno', 'šećer', 'umak', 'krumpir', 'rajčic', 'krastav', 'mrkv', '_luk_', 'češnjak', 'salat', 'banan', 'jabuk', 'naranč', 'limun', 'jagod', 'lubenic', 'grožđ', 'orah', 'čokolad', 'bombon', 'keksi', 'čips', 'desert', '_sok_', '_sokovi', 'mineraln', 'koktel', '_juha', '_juhu', 'sendvič', 'krafn', 'kroasan', 'mesnic', 'ribarnic', 'fileti', 'kebabu', '_glovo_', '_wolt_', 'bolt food', 'plodine', 'studenac', '_tommy_', '_ribola_', 'supermarket', '_dućan_', 'mcdonald', '_kfc_', 'starbucks', '_menza'
    ),
    home: typed('najam', 'najamnin', '_stanarin', '_struja_', '_struju_', '_plin_', '_voda_', 'režije', 'pričuva', 'grijanje', '_račun', 'internet', 'za mobitel', 'namještaj', 'ikea', '_biljk', 'cvijeće', 'kredit', '_boja_', '_boju_', '_hep_', 'stambeni kredit', 'komunalij', 'smeće', 'čišćenje', 'čistačic', 'deterdžent', 'omekšivač', 'toaletni papir', 'papirnati', 'žarulj', 'baterij', 'zavjes', 'posteljin', 'jastuk', '_deka_', 'ručnik', '_tava', '_tavu', '_lonac', 'kuhalo', 'usisavač', 'hladnjak', 'frižider', 'perilic', '_alat_', 'vodoinstalater', 'električar', 'majstor', 'popravak stana', 'bauhaus', 'pevex', '_jysk_', '_emmezeta_', 'a1 račun', '_telemach', 'hrana za psa', 'hrana za mačk', 'veterinar', 'cvijeć', 'sušilic'),
    travel: typed('tramvaj', 'autobus', '_bus_', '_vlak', '_karta za vlak', 'taksi', 'taxi', '_uber_', '_bolt_', '_benzin', '_gorivo_', '_dizel_', 'parking', 'parkiranje', 'cestarin', 'trajekt', 'avion', '_let_', '_zet_', '_hž_', 'flixbus', '_bicikl', 'romobil', 'dizel_', 'benzinsk', '_ina_', 'autopraon', '_gume_', 'automehaničar', 'servis auta', 'tehničk', 'registracij', 'osiguranje auta', '_kazna', '_kaznu', 'vinjet', '_enc_', 'hotel', 'airbnb', 'booking', 'zračna luka', 'aerodrom', '_viza_', '_vizu_', 'jadrolinij', 'ryanair'),
    style: typed('odjeć', 'cipele', 'čizme', 'tenisice', 'haljin', 'suknj', '_hlače_', 'traperic', '_jakna_', '_jaknu_', 'kaput', '_vest_', '_veste', 'majic', 'košulj', 'čarap', 'torbic', 'torba', '_obuć', 'sandal', 'papuč', 'donje rublje', 'grudnjak', 'gaćic', 'bokseric', '_kapa_', '_kapu_', '_šal_', 'rukavic', '_remen', 'sunčane naočale', '_sat_', 'naušnic', 'prsten', 'narukvic', 'ogrlic', 'nakit', 'odijelo', 'kratke hlače', 'tajic', 'ruksak', 'novčanik', 'kemijsk', 'krojač', '_zara_', '_h&m_', 'zalando', 'deichmann', 'decathlon', 'sinsay', 'pepco'),
    care: typed('frizer', 'šišanje', 'ljekarn', 'lijek', 'doktor', 'liječnik', 'zubar', 'kozmeti', '_nokti_', 'manikur', '_krem', 'šampon', '_dm_', 'masaž', 'terapi', 'teretan', '_joga_', '_jogu_', 'pilates', '_zub', 'pasta za zube', 'četkica za zube', 'tablet', 'vitamin', 'bolnic', 'klinik', 'fizioterap', 'psiholog', 'kontaktne', 'leće_', 'brijač', 'pedikur', 'depilacij', 'solarij', '_spa_', 'saun', 'bazen', 'trener', 'dezodorans', 'sapun', 'gel za tuširanje', 'ulošc', 'uložak', 'tampon', 'žilet', 'parfem', 'šmink', 'ruž_', 'maskar', '_krema za sunc', 'bipa', 'sephora')
  },

  today: ['danas', 'za danas'],
  tonight: typed('večeras', 'danas navečer'),
  tomorrow: ['sutra', 'za sutra'],
  dayAfterTomorrow: ['prekosutra', 'za prekosutra'],
  partsOfDay: typed('ujutro', 'ujutru', 'prijepodne', 'prije podne', 'popodne', 'poslijepodne', 'navečer'),

  weekdays: [
    ['nedjelja', 'nedjelju', 'nedjelje'],
    ['ponedjeljak', 'ponedjeljka'],
    ['utorak', 'utorka'],
    ['srijeda', 'srijedu', 'srijede'],
    typed('četvrtak', 'četvrtka'),
    ['petak', 'petka'],
    ['subota', 'subotu', 'subote']
  ],
  weekdaysRepeated: [['nedjeljom'], ['ponedjeljkom'], ['utorkom'], ['srijedom'], typed('četvrtkom'), ['petkom'], ['subotom']],
  weekdaysShort: [['ned', 'ned.'], ['pon', 'pon.'], ['uto', 'uto.', 'ut'], ['sri', 'sri.'], typed('čet', 'čet.'), ['pet', 'pet.'], ['sub', 'sub.']],
  beforeWeekday: typed('u', 'za', 'do', 'od', 'ovaj', 'ovu', 'u ovaj', 'u ovu', 'idući', 'iduću', 'u idući', 'u iduću', 'sljedeći', 'sljedeću', 'u sljedeći', 'u sljedeću'),
  every: ['svaki', 'svaku', 'svake', 'svakog', 'svakoga'],

  months: [
    typed('siječnja', 'siječanj', 'sij'),
    typed('veljače', 'veljača', 'velj'),
    typed('ožujka', 'ožujak', 'ožu'),
    ['travnja', 'travanj', 'tra'],
    ['svibnja', 'svibanj', 'svi'],
    ['lipnja', 'lipanj', 'lip'],
    ['srpnja', 'srpanj', 'srp'],
    ['kolovoza', 'kolovoz', 'kol'],
    ['rujna', 'rujan', 'ruj'],
    ['listopada', 'listopad', 'lis'],
    ['studenoga', 'studenog', 'studeni', 'stu'],
    ['prosinca', 'prosinac', 'pro']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['do', 'od', 'za'],
  ordinals: ['.'],
  shortDates: true,
  ofMonth: [],

  at: ['u', 'od', 'oko'],
  oclock: [],
  hourWords: ['sati', 'sata', 'sat', 'h'],
  /** `19h`; under seven it is how long something takes. */
  hourMark: ['h'],
  pastHour: { 'i pol': 30, 'i 15': 15, 'i 30': 30, 'i 45': 45 },
  halfTo: ['pola'],
  am: ['ujutro', 'ujutru', 'prijepodne', 'prije podne'],
  pm: typed('navečer', 'uvečer', 'popodne', 'poslijepodne'),
  noon: ['u podne'],
  afterHour: ['s', 'sa', 'u', 'na', 'kod', 'do', 'i', 'online'],
  evening: typed('večeras', 'navečer', 'večer', 'večera', 'večeru', 'kino', 'film', 'kazalište', 'predstava', 'opera', 'balet', 'koncert', 'party', 'tulum', 'zabava', 'vino', 'pivo', 'cuga', 'piće', 'spoj'),

  birthday: typed('rođendan', 'imendan'),
  looseEnd: ['u', 'na', 'do', 'od', 'za', 's', 'sa', 'i', 'oko'],
  beforeAccount: ['s', 'sa', 'iz', 'na', 'u', 'preko', 'moje', 'moja', 'mog', 'moju'],
  /** None: „do banke”, „na plac” and „u šetnju” begin with one for a reason. */
  looseStart: [],
  beforeThing: ['za', 'na'],

  pictures: {
    japan: ['kyoto', 'kjoto', 'toki', 'osak', 'japan', 'fuji'],
    paris: ['pariz', 'francusk', 'provans', 'lyon'],
    london: typed('london', 'englesk', 'britanij', 'škotsk', 'irsk', 'edinburg'),
    italy: ['rim', 'italij', 'venecij', 'firenc', 'milan', 'napulj', 'sicilij', 'toskan', 'trst', 'bologn'],
    newyork: typed('new york', 'njujork', 'sad', 'amerik', 'čikag', 'dubai', 'singapur'),
    africa: ['afrik', 'safari', 'kenij', 'tanzanij', 'zanzibar', 'marok'],
    egypt: ['egipat', 'egipt', 'kair', 'hurgad', 'jordan'],
    greece: typed('grčk', 'santorini', 'aten', 'kreta', 'kretu', 'krf', 'rodos', 'cipar', 'portugal', 'lisabon'),
    beach: typed('plaž', 'more', 'moru', 'ocean', 'otok', 'jadran', 'dalmacij', 'istra', 'istru', 'split', 'zadar', 'dubrovnik', 'hvar', 'brač', 'korčul', 'vis', 'krk', 'pag', 'cres', 'mljet', 'španjolsk', 'barcelon', 'malt', 'bali', 'maldiv', 'tajland', 'godišnji', 'ljeto'),
    mountains: typed('planin', 'velebit', 'plitvic', 'medvednic', 'sljeme', 'gorski kotar', 'alpe', 'alpama', 'dolomit', 'skijanj', 'ski', 'snowboard', 'kampiranj', 'kamp', 'švicarsk', 'norvešk', 'island', 'austrij', 'nepal', 'kanad', 'bansko', 'jahorin'),
    balloons: typed('put', 'putovanj', 'izlet', 'tursk', 'kapadokij', 'istanbul', 'praznici', 'vikend', 'beč', 'prag', 'budimpešt', 'sarajev', 'ljubljan'),
    birthday: typed('rođendan', 'imendan', 'godišnjic'),
    wedding: typed('vjenčanj', 'svadb', 'zaruk', 'medeni mjesec', 'djevojačk', 'mladenk'),
    party: typed('tulum', 'party', 'nova godina', 'silvestrov', 'slavlj', 'festival', 'maturaln', 'karneval', 'vatromet'),
    christmas: typed('božić', 'badnj', 'advent', 'zima', 'snijeg', 'nikolinj'),
    concert: typed('koncert', 'kazališt', 'opera', 'operu', 'balet', 'mjuzikl', 'predstav'),
    baby: typed('beba', 'bebe', 'porod', 'termin', 'krštenj', 'krstitk'),
    home: typed('novi dom', 'novi stan', 'stan', 'dom', 'kuća', 'kuću', 'selidb', 'useljenj', 'atelje', 'renovacij', 'vikendic'),
    study: typed('diplom', 'promocij', 'ispit', 'matur', 'fakultet', 'završni rad', 'škola', 'magisterij'),
    race: typed('utrk', 'maraton', 'polumaraton', 'triatlon', 'utakmic', 'turnir', 'natjecanj', 'trčanj')
  },

  nameless: { plan: 'Nešto lijepo', expense: 'Trošak', habit: 'Nova navika' },
  weekly: (name, weekday) => `${name}, ${EACH_WEEKDAY[weekday]}`
};
