import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['pühapäeviti', 'esmaspäeviti', 'teisipäeviti', 'kolmapäeviti', 'neljapäeviti', 'reedeti', 'laupäeviti'];

/** In a hurry people leave the dots off: `puhapaeval`, `ohtul`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.normalize('NFD').replace(/\p{M}/gu, '')]))];
/** „Kolmapäeval“, „kolmapäevaks“, „kolmapäevani“ */
const weekday = (stem: string): string[] => typed(...['', 'al', 'aks', 'ani', 'ast'].map((end) => stem + end));
const month = (name: string, stem: string, ...short: string[]): string[] => typed(name, stem, `${stem}l`, `${stem}ks`, `${stem}ni`, `${stem}st`, `${stem}s`, ...short);

export const grammar: Grammar = {
  note: typed('märge', 'märge:', 'märkus:', 'idee:', 'mõte:'),
  habit: ['harjumus', 'harjumus:'],

  everyDay: typed('iga päev', 'igapäevaselt'),
  everyMorning: ['igal hommikul', 'iga hommik', 'hommikuti'],
  everyEvening: typed('igal õhtul', 'iga õhtu', 'õhtuti', 'igal ööl'),

  spent: ['kulutasin', 'maksin', 'makstud', 'kulus'],
  money: {
    EUR: ['euro', 'eurot', 'eur'],
    GBP: ['naela'],
    CHF: ['franki'],
    SEK: ['rootsi krooni'],
    other: ['dollar', 'dollarit', 'kroon', 'krooni']
  },
  categories: {
    food: typed(
      '_kohv',
      'kohvik',
      '_latte',
      'cappuccino',
      'matcha',
      '_tee_',
      'hommikusöö',
      '_lõuna',
      'õhtusöö',
      'brantš',
      'hiline hommiku',
      '_toit_',
      '_toidu',
      '_snäkk',
      '_turg_',
      '_turul_',
      '_leib_',
      '_leiba_',
      '_sai_',
      '_saia',
      'pagari',
      'kook_',
      'kooki_',
      '_tort',
      'jäätis',
      'pitsa',
      'pizza',
      '_sushi',
      'burger',
      'kebab',
      'pelmeen',
      'kukli',
      '_õlu_',
      '_õlled_',
      '_vein_',
      '_veini_',
      'puuvil',
      'köögivil',
      'restoran',
      '_rimi_',
      '_selver_',
      '_coop_',
      '_prisma_',
      '_lidl_',
      'maxima',
      '_kala', 'lõhe', 'tuunikala', 'krevet', '_kana_', '_kanafilee', '_kanaliha', '_liha', 'veiseliha', 'sealiha', 'hakkliha', 'vorst', 'viiner', '_sink_', '_singi', 'peekon', '_juust', '_piim', 'jogurt', 'kohupiim', 'hapukoor', '_või_', '_muna_', '_munad_', '_riis_', '_riisi_', 'makaron', '_pasta_', 'spaget', '_jahu_', '_suhkur', '_kaste_', 'kartul', 'tomat', '_kurk_', '_kurgid_', 'porgand', '_sibul', 'salat', 'banaan', '_õun', 'apelsin', 'sidrun', 'maasik', '_marjad', 'arbuus', 'viinamar', 'pähkl', 'šokolaad', '_komm', 'küpsis', 'krõps', 'magustoit', '_mahl', 'limonaad', '_cola_', 'mineraalvesi', 'kokteil', '_supp_', '_suppi_', 'võileib', 'friikartul', '_kama_', 'kissell', 'smuuti', '_kakao', 'bolt food', '_wolt_', 'toidupood', 'supermarket', '_grossi', '_hesburger', 'mcdonald', 'starbucks', '_buffet', 'sõõrik', 'pirukas', 'saiake'
    ),
    home: typed('_üür', 'elekter', 'elektri', '_gaas_', 'veearve', 'küte_', 'kütte', 'kommunaal', '_arve', 'internet', 'telefoniarve', 'mööbel', 'mööbl', 'ikea', '_lill', 'taim_', 'taime', 'laenumakse', 'kodulaen', '_värv_', '_värvi_', 'remont', 'korteriühistu', '_vesi_', 'prügi', 'koristus', 'koristaja', 'pesupulber', 'pesuvahend', 'nõudepesu', 'tualettpaber', 'wc-paber', 'majapidamispaber', '_pirn_', 'lambipirn', 'patarei', 'kardin', 'voodipesu', '_padi_', '_tekk_', '_tekid_', 'käterätik', 'rätik', '_pann_', '_pott_', 'veekeetja', 'tolmuimeja', 'külmkapp', 'külmik', 'pesumasin', 'tööriist', 'torumees', 'elektrik', 'bauhof', 'bauhaus', '_jysk_', '_telia_', '_elisa_', '_tele2_', 'koeratoit', 'kassitoit', 'loomaarst', 'veterinaar'),
    travel: typed('_tramm', '_troll', '_buss', '_rong', 'kuupilet', 'takso', '_bolt_', '_uber_', 'bensiin', '_kütus', 'diisel', 'parkimi', 'lennupilet', '_lend_', 'laevapilet', 'praam', 'elron', '_tõuks', 'jalgratas', '_ratas_', '_ratta', '_tuul_', 'diislikütus', '_circle k_', '_olerex_', '_neste_', 'autopesu', '_rehvi', '_rehvid', 'autoremont', 'ülevaatus', 'kaskokindlustus', 'liikluskindlustus', '_trahv', 'hotell', 'airbnb', 'booking', 'lennujaam', '_viisa_', 'tallink', '_laev', 'ryanair', 'lux express'),
    style: typed('_riided_', '_riideid_', 'kingad', 'kingi_', 'saapad', 'saapa', 'tossud', '_kleit', 'seelik', '_püksid_', 'teksad', 'teksa', '_jope', 'mantel', 'kampsun', 'dressi', 'särk', 'särgi', 'sokid', 'sokke', 'käekot', 'sandaalid', '_sussid', 'aluspesu', 'rinnahoidja', 'sukkpüksid', '_müts', '_sall_', '_kindad_', '_vöö_', 'päikeseprillid', 'käekell', 'kõrvarõnga', '_sõrmus', 'käevõru', 'ehted', 'ülikond', 'lühikesed püksid', 'pusa_', 'seljakott', 'rahakott', 'keemiline puhastus', 'õmbleja', '_zara_', '_h&m_', 'zalando', 'decathlon', 'kleidi'),
    care: typed('juuksur', 'lõikus_', 'apteek', 'ravim', '_arst', 'hambaarst', 'kosmeeti', 'maniküür', 'küüned', 'küünte', '_kreem', 'šampoon', 'massaaž', 'teraapia', 'jõusaal', '_jooga', 'spordiklub', 'hambapasta', 'hambahari', '_tablet', 'vitamiin', 'haigla', 'kliinik', 'füsio', 'psühholoog', 'optika', 'läätsed', 'habemeajaja', 'pediküür', 'depilatsioon', 'solaarium', '_spa_', '_saun', 'ujula', '_bassein', '_treener', 'pilates', 'deodorant', '_seep_', 'dušigeel', 'hügieeniside', 'tampoon', 'raseerija', 'parfüüm', '_meik', 'huulepulk', 'ripsmetušš', 'päikesekreem', '_benu_', 'sephora')
  },

  today: typed('täna', 'tänaseks'),
  tonight: typed('täna õhtul'),
  tomorrow: ['homme', 'homseks'],
  dayAfterTomorrow: typed('ülehomme', 'ülehomseks'),
  partsOfDay: typed('hommikul', 'ennelõunal', 'päeval', 'pärastlõunal', 'peale lõunat', 'õhtul', 'öösel'),

  weekdays: [weekday('pühapäev'), weekday('esmaspäev'), weekday('teisipäev'), weekday('kolmapäev'), weekday('neljapäev'), ['reede', 'reedel', 'reedeks', 'reedeni', 'reedest'], weekday('laupäev')],
  weekdaysRepeated: [typed('pühapäeviti'), typed('esmaspäeviti'), typed('teisipäeviti'), typed('kolmapäeviti'), typed('neljapäeviti'), ['reedeti'], typed('laupäeviti')],
  /** Not the single letters of our calendars, `E T K N R L P`: a line may end in a vitamin or in the size of a shirt. */
  weekdaysShort: [typed('pühap', 'pühap.'), ['esmasp', 'esmasp.'], ['teisip', 'teisip.'], ['kolmap', 'kolmap.'], ['neljap', 'neljap.'], [], ['laup', 'laup.']],
  beforeWeekday: typed('järgmisel', 'järgmiseks', 'sel', 'sellel', 'tuleval', 'uuel', 'kuni', 'alates'),
  every: ['igal', 'iga'],

  months: [
    month('jaanuar', 'jaanuari', 'jaan', 'jaan.'),
    month('veebruar', 'veebruari', 'veebr', 'veebr.'),
    month('märts', 'märtsi'),
    month('aprill', 'aprilli', 'apr', 'apr.'),
    month('mai', 'mai'),
    month('juuni', 'juuni'),
    month('juuli', 'juuli'),
    month('august', 'augusti', 'aug', 'aug.'),
    month('september', 'septembri', 'sept', 'sept.'),
    month('oktoober', 'oktoobri', 'okt', 'okt.'),
    month('november', 'novembri', 'nov', 'nov.'),
    month('detsember', 'detsembri', 'dets', 'dets.')
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['kuni', 'alates'],
  ordinals: ['.'],
  shortDates: true,
  ofMonth: [],

  at: ['kell', 'kella', 'kl', 'kl.', 'umbes kell', 'alates kella'],
  oclock: [],
  /** „Kella 7ks“, „kella 9st“ */
  hourWords: ['ks', 'st', '-ks', '-st'],
  halfTo: ['pool'],
  am: typed('hommikul', 'ennelõunal', 'öösel'),
  pm: typed('õhtul', 'pärastlõunal', 'peale lõunat', 'päeval'),
  noon: typed('keskpäeval', 'lõuna ajal'),
  afterHour: ['ja', 'koos', 'online'],
  evening: typed('õhtul', 'õhtusöök', 'kino', 'kinno', 'film', 'teater', 'teatrisse', 'etendus', 'ooper', 'ballett', 'kontsert', 'kontserdile', 'pidu', 'peole', 'vein', 'õlu', 'kokteilid', 'kohting'),

  birthday: typed('sünnipäev', 'sünna', 'nimepäev'),
  looseEnd: ['eest', 'ja', 'kell', 'kella', 'kuni', 'peale', 'alates'],
  beforeAccount: ['mu', 'minu', 'läbi', 'kontolt'],
  afterAccount: ['ga', 'lt', 'st', 'l'],
  /** Estonian hangs its small words on the end. */
  looseStart: [],
  beforeThing: [],

  pictures: {
    japan: typed('kyoto', 'kioto', 'tokyo', 'tokio', 'osaka', 'jaapan', 'fuji'),
    paris: typed('pariis', 'prantsus', 'provence', 'lyon'),
    london: typed('london', 'inglis', 'suurbritan', 'šotima', 'iirima', 'edinburgh'),
    italy: typed('rooma', 'itaalia', 'veneetsia', 'firenze', 'milano', 'napoli', 'sitsiilia', 'toscana', 'bergamo'),
    newyork: typed('new york', 'usa', 'ameerika', 'chicago', 'dubai', 'singapur'),
    africa: typed('aafrika', 'safari', 'keenia', 'tansaania', 'sansibar', 'maroko'),
    egypt: typed('egiptus', 'egiptuse', 'kairo', 'hurghada', 'jordaania'),
    greece: typed('kreeka', 'santorini', 'ateena', 'kreeta', 'korfu', 'rhodos', 'küpros', 'portugal', 'lissabon', 'madeira'),
    beach: typed('rand', 'ranna', 'meri', 'mere', 'ookean', 'saar', 'saarema', 'hiiuma', 'pärnu', 'haapsalu', 'hispaania', 'barcelona', 'tenerife', 'kanaari', 'malta', 'horvaatia', 'bulgaaria', 'bali', 'maldiivid', 'tai', 'puhkus', 'suvi'),
    mountains: typed('mäed', 'mägi', 'mägede', 'mäe', 'alpid', 'alpide', 'tatra', 'dolomii', 'suusa', 'lumelaua', 'otepää', 'matk', 'telki', 'telgi', 'kämping', 'šveits', 'norra', 'island', 'austria', 'nepal', 'kanada'),
    balloons: typed('reis', 'väljasõit', 'türgi', 'kapadookia', 'istanbul', 'gruusia', 'vaheaeg', 'nädalavahetus', 'riia', 'riiga', 'helsingi', 'stockholm', 'praha', 'viin'),
    birthday: typed('sünnipäev', 'sünna', 'juubel', 'aastapäev', 'nimepäev'),
    wedding: typed('pulma', 'pulmad', 'kihlus', 'mesinäda', 'tüdrukuteõht', 'pruut'),
    party: typed('pidu', 'peole', 'uusaasta', 'uus aasta', 'vana-aasta', 'festival', 'jaanipäev', 'jaaniõht', 'laulupidu', 'ilutulestik', 'kokkutulek'),
    christmas: typed('jõul', 'advent', 'talv', 'lumi', 'kuusk'),
    concert: typed('kontser', 'teat', 'ooper', 'ballet', 'muusikal', 'etendus'),
    baby: typed('beebi', 'sünnitus', 'ristimi', 'katsikud', 'titt'),
    home: typed('uus kodu', 'kodu', 'korter', 'maja', 'kolimi', 'soolalei', 'remont', 'stuudio', 'suvila'),
    study: typed('lõpetami', 'lõpuaktus', 'eksam', 'diplom', 'bakalaureus', 'magist', 'ülikool', 'kaitsmi', 'kool'),
    race: typed('jooks', 'maraton', 'poolmaraton', 'triatlon', 'võistlus', 'mäng', 'turniir')
  },

  nameless: { plan: 'Midagi toredat', expense: 'Kulu', habit: 'Uus harjumus' },
  weekly: (name, day) => `${name}, ${EACH_WEEKDAY[day]}`
};
