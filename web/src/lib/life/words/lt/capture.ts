import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['sekmadieniais', 'pirmadieniais', 'antradieniais', 'trečiadieniais', 'ketvirtadieniais', 'penktadieniais', 'šeštadieniais'];

/** In a hurry people leave the marks off: `sestadieni`, `siandien`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.normalize('NFD').replace(/\p{M}/gu, '')]))];
const weekday = (stem: string): string[] => typed(`${stem}adienis`, `${stem}adienį`, `${stem}adienio`);

export const grammar: Grammar = {
  note: typed('užrašas', 'užrašas:', 'idėja:', 'mintis:'),
  habit: typed('įprotis', 'įprotis:'),

  everyDay: typed('kasdien', 'kiekvieną dieną', 'kas dieną'),
  everyMorning: typed('kas rytą', 'kiekvieną rytą', 'rytais', 'kasdien ryte'),
  everyEvening: typed('kas vakarą', 'kiekvieną vakarą', 'vakarais', 'kasdien vakare', 'kas naktį'),

  spent: typed('išleidau', 'sumokėjau', 'sumokėta', 'išleista'),
  money: {
    EUR: typed('eur', 'eur.', 'euras', 'eurą', 'eurai', 'eurus', 'eurų', 'euro', 'eurais'),
    PLN: typed('zlotas', 'zlotai', 'zlotų'),
    GBP: typed('svaras', 'svarai', 'svarų'),
    CHF: typed('frankai', 'frankų'),
    other: typed('doleris', 'doleriai', 'dolerių', 'kronos', 'kronų')
  },
  categories: {
    food: typed(
      '_kava_',
      '_kavos_',
      '_kavai_',
      'kavinė',
      '_latė_',
      'latte',
      'kapučino',
      'mačia',
      '_arbata_',
      'pusryči',
      '_pietūs_',
      '_pietus_',
      '_pietų_',
      'vakarien',
      '_maist',
      'užkandž',
      '_turgus_',
      '_turguje_',
      '_duona_',
      '_duonos_',
      'kepykl',
      'bandel',
      '_tortas_',
      'pyrag',
      '_ledai_',
      '_ledų_',
      'pica_',
      'picos_',
      'sušiai',
      'kebab',
      'mėsain',
      'cepelin',
      'koldūn',
      'kibin',
      '_alus_',
      '_vynas_',
      '_vynui_',
      'vaisi',
      'daržov',
      'restoran',
      '_maxima_',
      '_rimi_',
      '_iki_',
      '_lidl_',
      '_norfa_',
      '_žuv', 'lašiš', '_tunas', '_tuno', 'krevet', 'vištien', '_mėsa', '_mėso', 'jautien', 'kiaulien', 'faršas', 'faršo', 'dešr', '_kumpis', '_kumpio', 'šonin', '_sūr', '_pien', 'jogurt', 'varšk', 'grietin', 'sviest', 'kiaušin', '_ryži', 'makaron', 'spageč', '_miltai', '_cukr', 'padaž', 'bulvė', 'bulvi', 'pomidor', 'agurk', '_mork', 'svogūn', 'česnak', 'salot', 'banan', 'obuol', 'apelsin', 'citrin', 'brašk', 'uogos', 'arbūz', 'vynuog', 'riešut', 'šokolad', 'saldain', 'sausain', 'traškuč', 'desert', '_sultys', '_sulčių', 'limonad', '_kola_', 'mineralin', 'kokteil', 'sriub', 'šaltibaršč', 'sumuštin', 'burger', 'kugel', 'blyn', 'kruasan', 'glotnut', '_kakava', '_gira_', 'wolt', 'bolt food', 'lastmile', 'barbora', '_šilas_', '_aibė_', 'supermarket', 'mcdonald', '_kfc_', 'hesburger', 'caffeine', 'vero cafe', 'picerij', '_pica'
    ),
    home: typed('nuoma', 'nuomos', 'elektra', 'elektros', '_dujos_', '_vanduo_', 'šildym', 'komunalin', 'sąskait', 'internet', 'už telefoną', '_bald', 'ikea', '_gėl', 'augal', 'paskola', '_dažai_', 'remont', 'nuomą', 'būsto', '_gaz', 'vandenį', 'šiukšl', 'valym', 'valytoj', 'skalbim', 'skalbik', 'indų plov', 'tualetin', 'popierin', 'lemput', 'baterij', 'užuolaid', 'patalyn', 'pagalv', 'antklod', 'rankšluost', 'keptuv', '_puod', 'virdul', 'siurbl', 'šaldytuv', 'įrank', 'santechnik', 'elektrik', 'ermitaž', 'senukai', 'moki veži', '_jysk_', '_depo_', 'ignitis', '_telia_', '_bitė_', '_tele2_', 'telefono sąskait', 'šunų maist', 'kačių maist', 'veterinar', '_gėlių'),
    travel: typed('troleibus', 'autobus', 'traukin', 'mėnesinis bilietas', 'taksi', '_uber_', '_bolt_', 'benzin', 'degal', '_kuras_', 'dyzelin', 'parkavim', 'stovėjim', 'skryd', 'lėktuv', 'keltas', '_trafi', '_ltg_', 'paspirtuk', 'dvirat', '_citybee', '_spark_', '_circle k_', '_viada_', '_neste_', 'degalin', 'plovykl', 'padang', 'autoservis', 'techninė apžiūra', 'kasko_', 'civilinis draudimas', 'automobilio draudimas', '_baud', 'viešbut', 'airbnb', 'booking', 'oro uost', '_viza_', '_vizą_', 'ryanair', 'wizz', 'airbaltic', '_kelt'),
    style: typed('drabuž', '_batai_', '_batus_', '_batams_', 'batel', 'suknel', 'sijon', 'kelnės', 'kelnes', 'džins', 'striuk', '_palt', 'megztin', 'džemper', 'marškin', 'kojin', 'rankin', 'sandal', 'šlepet', 'apatin', 'liemenėl', 'pėdkeln', '_kepur', '_šalik', 'pirštin', '_dirž', 'akiniai nuo saulės', 'laikrod', 'auskar', '_žied', 'apyrank', 'papuošal', '_kostium', '_šort', '_bliuz', 'kuprin', 'pinigin', 'cheminis valymas', 'siuvėj', '_zara_', '_h&m_', 'sinsay', 'pepco', 'vinted', 'decathlon', 'humana', '_batų_'),
    care: typed('kirpykl', 'kirpėj', 'kirpim', 'vaistin', '_vaistai_', '_vaistus_', 'gydytoj', 'odontolog', 'dantist', 'kosmetik', 'manikiūr', '_nagai_', '_krem', 'šampūn', 'masaž', 'terapij', 'sporto klub', '_joga_', '_jogą_', 'dantų past', 'dantų šepet', 'dantų gydym', 'tabletės', 'tablečių', 'vitamin', 'ligonin', 'klinik', 'tyrimai', 'kineziterap', 'psicholog', 'optik', 'lęši', 'barber', 'pedikiūr', 'depiliac', 'soliarium', '_spa_', '_pirtis', '_pirtį', 'basein', 'trener', 'pilat', 'dezodorant', '_muil', 'dušo žel', 'įklot', 'tampon', 'skustuv', 'kvepal', 'makiaž', 'lūpdaž', 'blakstien', 'kremas nuo saulės', '_drogas_', '_benu_', 'camelia', 'gintarin')
  },

  today: typed('šiandien', 'šiandienai'),
  tonight: typed('šįvakar', 'šį vakarą', 'šiandien vakare'),
  tomorrow: typed('rytoj', 'rytdienai'),
  dayAfterTomorrow: ['poryt'],
  partsOfDay: typed('ryte', 'rytą', 'dieną', 'po pietų', 'popiet', 'vakare', 'naktį'),

  weekdays: [weekday('sekm'), weekday('pirm'), weekday('antr'), weekday('treči'), weekday('ketvirt'), weekday('penkt'), weekday('šešt')],
  weekdaysRepeated: [['sekmadieniais'], ['pirmadieniais'], ['antradieniais'], typed('trečiadieniais'), ['ketvirtadieniais'], ['penktadieniais'], typed('šeštadieniais')],
  weekdaysShort: [['sk', 'sekm', 'sekm.'], ['pr', 'pirm', 'pirm.'], ['antr', 'antr.'], typed('treč', 'treč.'), ['kt', 'ketv', 'ketv.'], ['pn', 'penkt', 'penkt.'], typed('št', 'šešt', 'šešt.')],
  beforeWeekday: typed('iki', 'nuo', 'šį', 'kitą', 'ateinantį', 'artimiausią', 'šio', 'kito'),
  every: typed('kiekvieną', 'kas'),

  months: [
    ['sausio', 'sausis', 'saus'],
    ['vasario', 'vasaris', 'vas'],
    ['kovo', 'kovas'],
    typed('balandžio', 'balandis', 'bal'),
    typed('gegužės', 'gegužė', 'geg'),
    typed('birželio', 'birželis', 'birž'),
    ['liepos', 'liepa'],
    typed('rugpjūčio', 'rugpjūtis', 'rugp'),
    typed('rugsėjo', 'rugsėjis', 'rugs'),
    ['spalio', 'spalis', 'spal'],
    typed('lapkričio', 'lapkritis', 'lapkr'),
    typed('gruodžio', 'gruodis', 'gruod')
  ],
  monthsWithAnotherMeaning: [],
  /** `vasario 3 d.`, `2028 m. birželio 5 d.` */
  monthFirst: true,
  yearWord: ['m.'],
  beforeDate: ['iki', 'nuo'],
  ordinals: typed(' d.', ' d', '-ąją', '-iąją', '-ą', '-ią', '-oji', '-ioji'),
  /** `02.03` is read as the third of February here and as the second of March elsewhere: better not at all. */
  shortDates: false,
  ofMonth: [],

  at: ['nuo', 'apie'],
  /** „3 valandą“ is an hour, „3 valandas“ how long something takes. */
  oclock: typed('valandą'),
  hourWords: [],
  /** `7 val.`, the way everybody writes; under seven it is how long something takes. */
  hourMark: ['val.', 'val'],
  halfTo: typed('pusę'),
  am: ['ryto', 'val. ryto', 'val ryto', 'val. nakties'],
  pm: typed('vakaro', 'val. vakaro', 'val vakaro', 'val. dienos', 'val dienos', 'val. po pietų'),
  noon: typed('vidurdienį', 'per pietus'),
  afterHour: typed('su', 'į', 'pas', 'prie', 'ir', 'online'),
  evening: typed('šįvakar', 'vakare', 'vakarienė', 'vakarienę', 'kinas', 'kiną', 'filmas', 'teatras', 'spektaklis', 'opera', 'baletas', 'koncertas', 'koncertą', 'vakarėlis', 'vynas', 'alus', 'kokteiliai', 'pasimatymas'),

  birthday: typed('gimtadienis', 'vardadienis', 'gimimo diena'),
  looseEnd: typed('už', 'į', 'iki', 'nuo', 'su', 'ir', 'apie', 'val.', 'val'),
  beforeAccount: ['iš', 'su', 'į', 'per', 'ant', 'nuo', 'mano', 'savo'],
  afterAccount: ['aisiais', 'ais'],
  /** None: „į banką“, „pas dantistą“ and „už nuomą“ begin with one for a reason. */
  looseStart: [],
  beforeThing: typed('už'),

  pictures: {
    japan: typed('kiot', 'toki', 'osak', 'japonij', 'fudži'),
    paris: typed('paryž', 'prancūzij', 'provans', 'lion'),
    london: typed('london', 'anglij', 'britanij', 'škotij', 'airij', 'edinburg'),
    italy: typed('roma', 'romą', 'romoj', 'italij', 'venecij', 'florencij', 'milan', 'neapol', 'sicilij', 'toskan', 'bergam'),
    newyork: typed('niujork', 'jav', 'amerik', 'čikag', 'dubaj', 'singapūr'),
    africa: typed('afrik', 'safari', 'kenij', 'tanzanij', 'zanzibar', 'marok'),
    egypt: typed('egipt', 'kair', 'hurgad', 'jordanij'),
    greece: typed('graikij', 'santorin', 'atėn', 'kreta', 'kretą', 'kretoj', 'korf', 'rod', 'kipr', 'portugalij', 'lisabon', 'madeir'),
    beach: typed('paplūdim', 'jūra', 'jūros', 'jūrą', 'pajūr', 'palang', 'nida', 'nidą', 'nidoj', 'nering', 'klaipėd', 'šventoji', 'vandenyn', 'sala', 'salą', 'ispanij', 'barselon', 'tenerif', 'malt', 'bulgarij', 'albanij', 'bali', 'maldyv', 'tailand', 'atostog', 'vasara'),
    mountains: typed('kaln', 'alpės', 'alpes', 'tatr', 'zakopan', 'dolomit', 'slidinėj', 'slidės', 'snieglent', 'stovykl', 'palapin', 'šveicarij', 'norvegij', 'islandij', 'austrij', 'nepal', 'kanad', 'žyg'),
    balloons: typed('kelion', 'išvyk', 'turkij', 'kapadokij', 'stambul', 'gruzij', 'sakartvel', 'savaitgal', 'ryga', 'rygą', 'krokuv', 'varšuv', 'trak'),
    birthday: typed('gimtadien', 'vardadien', 'jubiliej', 'metinės'),
    wedding: typed('vestuv', 'sužadėtuv', 'medaus mėnu', 'mergvakar', 'nuotaka'),
    party: typed('vakarėl', 'naujieji', 'naujuosius', 'naujųjų', 'švent', 'festival', 'joninės', 'užgavėn', 'fejerverk', 'išleistuv'),
    christmas: typed('kalėd', 'kūčios', 'kūčias', 'advent', 'žiema', 'snieg'),
    concert: typed('koncert', 'teatr', 'opera', 'operą', 'balet', 'miuzikl', 'spektakl'),
    baby: typed('kūdik', 'gimdym', 'krikštyn', 'mažyl', 'leliuk'),
    home: typed('nauji namai', 'namai', 'butas', 'butą', 'kraustym', 'įkurtuv', 'remont', 'studij', 'sodyb'),
    study: typed('diplom', 'egzamin', 'bakalaur', 'magistr', 'universitet', 'sesija', 'mokykl', 'gynim'),
    race: typed('bėgim', 'maraton', 'pusmarat', 'triatlon', 'varžyb', 'rungtyn', 'turnyr')
  },

  nameless: { plan: 'Kažkas gražaus', expense: 'Išlaidos', habit: 'Naujas įprotis' },
  weekly: (name, day) => `${name}, ${EACH_WEEKDAY[day]}`
};
