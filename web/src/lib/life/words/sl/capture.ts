import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['vsako nedeljo', 'vsak ponedeljek', 'vsak torek', 'vsako sredo', 'vsak četrtek', 'vsak petek', 'vsako soboto'];

/** In a hurry people leave the hooks off: `cetrtek`, `vecerja`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.normalize('NFD').replace(/\p{M}/gu, '')]))];

export const grammar: Grammar = {
  note: ['zapisek', 'zapisek:', 'ideja:', 'misel:'],
  habit: ['navada', 'navada:'],

  everyDay: ['vsak dan', 'dnevno', 'vsakodnevno'],
  everyMorning: ['vsako jutro', 'vsak dan zjutraj'],
  everyEvening: typed('vsak večer', 'vsako noč', 'vsak dan zvečer'),

  spent: typed('zapravila sem', 'zapravil sem', 'porabila sem', 'porabil sem', 'plačala sem', 'plačal sem', 'plačano'),
  money: {
    EUR: ['evro', 'evra', 'evre', 'evri', 'evrov', 'euro', 'eur'],
    GBP: ['funt', 'funta', 'funte', 'funtov'],
    CHF: ['frank', 'franka', 'franke', 'frankov'],
    HUF: ['forintov'],
    RSD: ['dinarjev'],
    BAM: ['mark'],
    other: ['dolar', 'dolarja', 'dolarje', 'dolarjev', 'kron']
  },
  categories: {
    food: typed(
      '_kava_',
      '_kavo_',
      '_kave_',
      '_kavica_',
      'kavarn',
      'latte',
      'cappuccino',
      'matcha',
      '_čaj_',
      'zajtrk',
      '_malica_',
      '_malico_',
      'kosilo',
      'večerj',
      'brunch',
      '_hrana_',
      'živil',
      '_nakupi_',
      'tržnic',
      '_kruh_',
      'pekarn',
      'pekov',
      'burek',
      '_torta_',
      'sladoled',
      '_pica_',
      '_pico_',
      'pizz',
      'sushi',
      'burger',
      'kebab',
      'žlikrof',
      'štruklj',
      '_pivo_',
      '_vino_',
      '_sadje_',
      'zelenjav',
      'restavracij',
      'gostiln',
      'mercator',
      '_spar_',
      '_hofer_',
      '_lidl_',
      '_riba_', '_ribe_', '_ribo_', 'losos', 'tuna_', 'tuno_', '_kozic', 'piščan', '_meso', 'govedin', 'svinjin', 'mleto', 'klobas', 'hrenovk', 'šunk', 'pršut', 'slanin', '_sir_', '_mleko', 'jogurt', '_skut', 'smetan', '_maslo', '_jajca', '_jajc_', '_riž', 'testenin', 'špaget', '_moka_', '_moko_', 'sladkor', 'omak', 'krompir', 'paradižnik', 'kumar', 'korenj', 'čebul', 'česen', 'solat', 'banan', 'jabolk', 'pomaranč', 'limon', 'jagod', 'lubenic', 'grozdj', 'oreh', 'čokolad', 'bonbon', 'piškot', 'čips', 'sladic', '_sok_', 'mineraln', 'koktajl', '_juha_', '_juho_', '_juhe_', 'sendvič', 'pomfri', 'palačink', 'rogljič', 'potic', 'kakav', 'smoothie', 'menza_', 'menzo_', 'menzi_', 'mesnic', 'ribarnic', '_tuš_', 'eurospin', '_wolt_', '_glovo_', 'supermarket', 'trgovin', 'mcdonald', '_kfc_'
    ),
    home: typed('najemnin', 'elektrik', 'položnic', '_plin_', '_voda_', 'ogrevanje', '_račun', 'internet', 'za telefon', 'naročnin', 'pohištv', 'ikea', '_rože_', '_roža_', 'rastlin', 'kredit', '_barva_', '_barvo_', 'vrtnarij', 'stanovanjsk', '_elektro_', 'komunal', 'smeti', 'čiščenj', 'čistilk', 'pralni prašek', 'mehčalec', 'toaletni papir', 'papirnate brisače', 'žarnic', 'baterij', 'zaves', 'posteljnin', 'blazin', '_odej', 'brisač', 'ponev', '_lonec', 'grelnik', 'sesalnik', 'hladilnik', 'pralni stroj', 'orodj', 'vodovodar', 'električar', 'prenov', '_merkur_', 'bauhaus', '_obi_', '_jysk_', '_telekom', '_a1_', 'telemach', 'pasja hrana', 'mačja hrana', 'hrana za psa', 'hrana za mačk', 'veterinar', 'cvetj'),
    travel: typed('avtobus', '_bus_', '_vlak', 'taksi', 'taxi', '_uber_', '_bolt_', 'bencin', '_gorivo_', '_dizel_', 'parkir', 'vinjet', '_letalsk', '_let_', 'mesečna karta', 'trajekt', '_lpp_', '_sž_', 'prevoz', 'flixbus', 'skiro', '_kolo_', 'kolesar', '_gume_', 'avtopraln', 'avtomehanik', 'servis avta', 'tehnični pregled', 'zavarovanje avta', '_kazen', '_globa', '_petrol_', '_omv_', '_mol_', 'cestnin', 'hotel', 'prenočišč', 'airbnb', 'booking', 'letališč', '_vizum', 'ryanair'),
    style: typed('oblačil', 'obleka', 'obleko', 'čevlj', 'škornj', 'superge', '_krilo_', '_hlače_', 'kavbojk', '_jakna_', '_jakno_', 'plašč', 'pulover', 'majic', 'srajc', 'nogavic', 'torbic', 'sandal', 'copat', 'spodnje perilo', 'nedrček', 'spodnjic', 'nogavice', '_kapa_', '_kapo_', '_šal_', 'rokavic', '_pas_', 'sončna očala', 'zapestn', '_uhan', '_prstan', 'ogrlic', 'nakit', 'kratke hlače', 'pajkic', 'nahrbtnik', 'denarnic', 'kemična čistilnica', 'šivilj', '_zara_', '_h&m_', 'sinsay', 'pepco', 'zalando', 'deichmann', 'decathlon'),
    care: typed('frizer', 'striženj', 'lekarn', 'zdravil', 'zdravni', 'zobar', 'zobozdrav', 'kozmeti', '_nohti_', '_nohte_', 'manikur', '_krem', 'šampon', '_dm_', 'masaž', 'terapij', 'fitnes', '_joga_', '_jogo_', 'pilates', 'zobna', 'zobno', 'tablet', 'vitamin', 'bolnišnic', 'klinik', 'fizioterap', 'psiholog', 'optik', 'leče_', 'brivec', 'pedikur', 'depilacij', 'solarij', '_spa_', 'savn', 'bazen', 'trener', 'dezodorant', '_milo_', '_mila_', 'gel za tuširanje', 'vložk', 'tampon', 'britvic', 'brivnik', 'parfum', 'ličil', 'šmink', 'maskar', 'sončna krema', 'sončno kremo', '_müller_', 'sephora', 'bipa')
  },

  today: ['danes', 'za danes'],
  tonight: typed('nocoj', 'danes zvečer'),
  tomorrow: ['jutri', 'za jutri'],
  dayAfterTomorrow: typed('pojutrišnjem', 'pojutri'),
  partsOfDay: typed('zjutraj', 'dopoldne', 'popoldne', 'popoldan', 'zvečer', 'ponoči'),

  weekdays: [
    ['nedelja', 'nedeljo', 'nedelje'],
    ['ponedeljek', 'ponedeljka'],
    ['torek', 'torka'],
    ['sreda', 'sredo', 'srede'],
    typed('četrtek', 'četrtka'),
    ['petek', 'petka'],
    ['sobota', 'soboto', 'sobote']
  ],
  weekdaysRepeated: [['ob nedeljah'], ['ob ponedeljkih'], ['ob torkih'], ['ob sredah'], typed('ob četrtkih'), ['ob petkih'], ['ob sobotah']],
  weekdaysShort: [['ned', 'ned.'], ['pon', 'pon.'], ['tor', 'tor.'], ['sre', 'sre.'], typed('čet', 'čet.'), ['pet', 'pet.'], ['sob', 'sob.']],
  beforeWeekday: ['v', 'za', 'do', 'od', 'ta', 'to', 'v ta', 'v to', 'naslednji', 'naslednjo', 'v naslednji', 'v naslednjo', 'prihodnji', 'prihodnjo'],
  every: ['vsak', 'vsako'],

  months: [
    ['januarja', 'januar', 'jan'],
    ['februarja', 'februar', 'feb'],
    ['marca', 'marec', 'mar'],
    ['aprila', 'april', 'apr'],
    ['maja', 'maj'],
    ['junija', 'junij', 'jun'],
    ['julija', 'julij', 'jul'],
    ['avgusta', 'avgust', 'avg'],
    ['septembra', 'september', 'sept', 'sep'],
    ['oktobra', 'oktober', 'okt'],
    ['novembra', 'november', 'nov'],
    ['decembra', 'december', 'dec']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['do', 'od', 'za', 'dne'],
  ordinals: ['.'],
  shortDates: true,
  ofMonth: [],

  at: ['ob', 'od', 'okoli', 'okrog'],
  oclock: [],
  hourWords: ['h', 'uri', '. uri', 'ure', 'ur'],
  /** `19h`; under seven it is how long something takes. */
  hourMark: ['h'],
  halfTo: ['pol'],
  am: typed('zjutraj', 'dopoldne', 'ponoči'),
  pm: typed('zvečer', 'popoldne', 'popoldan'),
  noon: ['opoldne', 'opoldan'],
  afterHour: ['s', 'z', 'v', 'na', 'pri', 'do', 'in', 'k', 'h', 'online'],
  evening: typed('nocoj', 'zvečer', 'večer', 'večerja', 'večerjo', 'kino', 'film', 'gledališče', 'predstava', 'opera', 'balet', 'koncert', 'žur', 'zabava', 'vino', 'pivo', 'pijača', 'zmenek'),

  birthday: ['rojstni dan', 'god'],
  looseEnd: ['v', 'na', 'do', 'od', 'za', 's', 'z', 'in', 'ob'],
  beforeAccount: ['z', 's', 'iz', 'na', 'v', 'preko', 'moja', 'moje', 'moj', 'mojega'],
  /** None: „do banke“, „na tržnico“ and „k zobarju“ begin with one for a reason. */
  looseStart: [],
  beforeThing: ['za', 'na'],

  pictures: {
    japan: ['kjoto', 'kyoto', 'toki', 'osak', 'japon', 'fudži', 'fuji'],
    paris: ['pariz', 'francij', 'provans', 'lyon'],
    london: typed('london', 'anglij', 'britanij', 'škotsk', 'irsk', 'edinburg'),
    italy: ['rim', 'italij', 'benetk', 'firenc', 'milan', 'neapelj', 'sicilij', 'toskan', 'trst', 'bologn', 'gardsk'],
    newyork: ['new york', 'zda', 'amerik', 'chicag', 'dubaj', 'singapur'],
    africa: ['afrik', 'safari', 'kenij', 'tanzanij', 'zanzibar', 'marok'],
    egypt: ['egipt', 'kairo', 'hurgad', 'jordanij'],
    greece: typed('grčij', 'santorini', 'aten', 'kreta', 'kreto', 'krf', 'rodos', 'ciper', 'portugalsk', 'lizbon'),
    beach: typed('plaž', 'morje', 'morju', 'ocean', 'otok', 'piran', 'portorož', 'hrvašk', 'istra', 'istro', 'dalmacij', 'krk', 'cres', 'hvar', 'španij', 'barcelon', 'malt', 'bali', 'maldiv', 'tajsk', 'dopust', 'poletje'),
    mountains: typed('gore', 'gora', 'gorah', 'hribi', 'hribe', 'triglav', 'bled', 'bohinj', 'kranjska gora', 'vogel', 'krvavec', 'pohorj', 'alpe', 'alpah', 'dolomit', 'smučanj', 'smuči', 'ski', 'snowboard', 'kamp', 'taborjenj', 'švic', 'norvešk', 'island', 'avstrij', 'nepal', 'kanad', 'pohod'),
    balloons: typed('pot', 'potovanj', 'izlet', 'turčij', 'kapadokij', 'istanbul', 'počitnice', 'vikend', 'dunaj', 'prag', 'budimpešt', 'sarajev', 'zagreb'),
    birthday: ['rojstni dan', 'obletnic', 'godovanj'],
    wedding: typed('porok', 'zarok', 'medeni teden', 'medeni tedni', 'dekliščin', 'nevest'),
    party: typed('žur', 'zabava', 'silvestrovanj', 'novo leto', 'praznovanj', 'festival', 'maturantski', 'kurentovanj', 'ognjemet'),
    christmas: typed('božič', 'miklavž', 'advent', 'zima', 'sneg'),
    concert: typed('koncert', 'gledališč', 'opera', 'opero', 'balet', 'muzikal', 'predstav'),
    baby: typed('dojenč', 'porod', 'krst', 'novorojen'),
    home: typed('nov dom', 'novo stanovanje', 'stanovanj', 'dom', 'hiša', 'hišo', 'selitev', 'vselitev', 'atelje', 'prenov'),
    study: typed('diplom', 'magisterij', 'izpit', 'matur', 'fakultet', 'zagovor', 'šola'),
    race: ['tekma', 'tekmo', 'tekmovanj', 'maraton', 'polmaraton', 'triatlon', 'turnir', 'tek']
  },

  nameless: { plan: 'Nekaj lepega', expense: 'Strošek', habit: 'Nova navada' },
  weekly: (name, weekday) => `${name}, ${EACH_WEEKDAY[weekday]}`
};
