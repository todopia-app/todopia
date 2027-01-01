import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['svētdienās', 'pirmdienās', 'otrdienās', 'trešdienās', 'ceturtdienās', 'piektdienās', 'sestdienās'];

/** In a hurry people leave the marks off: `rit`, `ceturtdien`, `kafejnica`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.normalize('NFD').replace(/\p{M}/gu, '')]))];
/** „Trešdien“, „nākamtrešdien“, „līdz trešdienai“ */
const weekday = (stem: string): string[] => typed(...['', 'a', 'u', 'ai', 'ā', 'as'].map((end) => `${stem}dien${end}`), `nākam${stem}dien`, `šo${stem}dien`);

export const grammar: Grammar = {
  note: typed('piezīme', 'piezīme:', 'ideja:', 'doma:'),
  habit: ['ieradums', 'ieradums:'],

  everyDay: ['katru dienu', 'ik dienu', 'ikdienas'],
  everyMorning: typed('katru rītu', 'ik rītu', 'rītos', 'katru dienu no rīta'),
  everyEvening: ['katru vakaru', 'ik vakaru', 'vakaros', 'katru dienu vakarā', 'katru nakti'],

  spent: typed('iztērēju', 'samaksāju', 'tērēju', 'samaksāts', 'iztērēts'),
  money: {
    EUR: ['eiro', 'eur', 'euro'],
    GBP: typed('mārciņas', 'mārciņu'),
    CHF: ['franki', 'franku'],
    PLN: ['zloti', 'zlotu'],
    other: typed('dolārs', 'dolāri', 'dolāru', 'kronas', 'kronu', 'lati', 'latu')
  },
  categories: {
    food: typed(
      '_kafija_',
      '_kafiju_',
      '_kafijas_',
      'kafejnīc',
      '_latte_',
      'kapučīno',
      'matča',
      '_tēja_',
      '_tēju_',
      'brokast',
      'pusdien',
      'vakariņ',
      'brančs',
      'uzkod',
      '_ēdien',
      'pārtik',
      'iepirk',
      '_tirgus_',
      '_tirgū_',
      '_maize_',
      '_maizi_',
      'maiznīc',
      '_bulciņ',
      '_torte_',
      '_torti_',
      'kūka_',
      'saldējum',
      'pica_',
      'picas_',
      'picu_',
      'suši',
      'burger',
      'kebab',
      'pelmeņ',
      'pīrāg',
      '_alus_',
      '_vīns_',
      '_vīnu_',
      '_augļi_',
      'dārzeņ',
      'restorān',
      'bistro',
      '_rimi_',
      '_maxima_',
      '_lidl_',
      '_lido_',
      '_ziv', '_lasi', '_lasis', 'tunci', 'garnel', '_vista', '_vistu', '_gaļa_', '_gaļu_', '_gaļas_', 'cāļ', 'liellop', 'cūkgaļ', '_desa', '_desu', 'cīsiņ', '_šķiņķ', '_bekon', '_sier', '_pien', 'jogurt', 'biezpien', 'krējum', '_sviest', '_olas_', '_olu_', '_rīsi', '_rīsus', 'makaron', 'spageti', '_milti', '_cukur', '_mērc', 'kartupeļ', 'tomāt', 'gurķ', 'burkān', '_sīpol', 'ķiplok', '_salāt', 'banān', '_ābol', 'apelsīn', 'citron', 'zemen', '_ogas_', 'arbūz', 'vīnog', 'riekst', 'šokolād', 'konfekt', 'cepum', 'čips', 'desert', '_sula_', '_sulu_', 'limonād', '_kola_', 'minerālūd', 'kokteil', '_zupa_', '_zupu_', 'sviestmaiz', 'pankūk', 'kruasān', 'smūtij', '_kakao', 'kvass', 'wolt', 'bolt food', 'barbora', '_mego_', '_elvi_', 'hesburger', 'mcdonald', '_kfc_', 'narvesen', 'ēdnīc'
    ),
    home: typed('_īre_', '_īri_', '_īres_', 'elektrīb', '_gāze_', 'par ūdeni', 'apkure', 'apkuri', 'komunāl', 'rēķin', 'internet', 'par telefonu', 'mēbel', 'ikea', '_puķe', '_ziedi_', '_augs_', 'hipotēk', '_krāsa_', '_krāsu_', 'remont', 'latvenergo', 'apsaimniek', '_ūdens_', 'atkritum', 'uzkopšan', 'uzkopēj', 'veļas pulver', 'veļas mazg', 'trauku mazg', 'tualetes papīr', 'papīra dviel', 'spuldz', 'baterij', 'aizkar', 'gultas veļ', '_spilven', '_sega_', '_segu_', 'dviel', '_pann', '_katl', 'tējkann', 'putekļ', 'ledusskap', 'instrument', 'santehniķ', 'elektriķ', '_depo_', '_jysk_', '_tet_', '_lmt_', '_tele2_', '_bite_', 'suņu barīb', 'kaķu barīb', 'veterinār', '_ziedu'),
    travel: typed('tramvaj', 'trolejbus', 'autobus', '_vilcien', 'mēneša biļete', 'taksometr', 'taksis', '_bolt_', '_uber_', 'benzīn', 'degviel', 'dīzel', 'stāvviet', 'autostāv', 'lidojum', 'aviobiļet', 'prāmis', 'rīgas satiksme', '_vivi_', 'skrejriten', '_velo', 'citybee', '_circle k_', '_viada_', '_virši_', '_neste_', 'automazgāt', '_riep', 'autoserviss', 'tehniskā apskate', 'octa_', '_kasko_', '_sods_', '_sodu_', 'viesnīc', 'airbnb', 'booking', 'lidost', '_vīza_', '_vīzu_', 'airbaltic', 'ryanair', '_kuģ'),
    style: typed('apģērb', 'drēbes', 'kurpes', 'zābak', 'apavi', 'kedas', 'kleita', 'kleitu', 'svārk', 'bikses', 'džins', '_jaka_', '_jaku_', 'mētel', 'džemper', 'kreklu', 'krekls', '_zeķes_', '_soma_', '_somu_', 'somiņ', 'sandal', 'čības', 'apakšveļ', 'krūštur', 'zeķbiks', '_cepur', '_šalle', 'cimdi', 'cimdus', '_jost', 'saulesbrill', 'pulksten', 'auskar', 'gredzen', 'rokassprādz', 'rotaslietas', 'uzvalk', 'šorti', '_blūz', 'mugursom', '_maks_', '_maku_', 'ķīmiskā tīrītava', 'šuvēj', '_zara_', '_h&m_', 'sinsay', 'pepco', 'vinted', 'decathlon', 'humana'),
    care: typed('frizier', 'matu griezum', 'aptiek', '_zāles_', '_ārst', 'zobārst', 'kosmētik', 'manikīr', '_nagi_', '_krēm', 'šampūn', 'masāž', 'terapij', 'sporta zāl', 'fitnes', '_joga_', '_jogu_', 'drogas', 'zobu past', 'zobu suka', 'zobu birst', 'tabletes', 'vitamīn', 'slimnīc', 'klīnik', 'analīzes', 'fizioterap', 'psiholog', 'optik', 'lēcas', 'bārdas', 'barber', 'pedikīr', 'vaksācij', 'solārij', '_spa_', '_pirts', '_pirti', 'basein', 'trener', 'pilates', 'dezodorant', '_ziep', 'dušas želej', 'higiēnas paket', 'tampon', 'skuvek', 'smarž', '_grims', '_grimu', 'lūpu krās', 'skropstu tuš', 'saules krēm', '_benu_')
  },

  today: typed('šodien', 'šodienai'),
  tonight: typed('šovakar', 'šodien vakarā'),
  tomorrow: typed('rīt', 'rītvakar', 'rītdien', 'rītdienai'),
  dayAfterTomorrow: typed('parīt', 'aizparīt'),
  partsOfDay: typed('no rīta', 'rītā', 'priekšpusdienā', 'pēcpusdienā', 'vakarā', 'naktī'),

  weekdays: [weekday('svēt'), weekday('pirm'), weekday('otr'), weekday('treš'), weekday('ceturt'), weekday('piekt'), weekday('sest')],
  weekdaysRepeated: [typed('svētdienās'), typed('pirmdienās'), typed('otrdienās'), typed('trešdienās'), typed('ceturtdienās'), typed('piektdienās'), typed('sestdienās')],
  weekdaysShort: [typed('sv', 'sv.', 'svētd.'), ['pirmd', 'pirmd.'], ['otrd', 'otrd.'], typed('trešd', 'trešd.'), ['ceturtd', 'ceturtd.'], ['pk', 'piektd', 'piektd.'], ['sestd', 'sestd.']],
  beforeWeekday: typed('līdz', 'no', 'uz', 'šo', 'šajā', 'nākamo', 'nākamajā'),
  every: ['katru', 'ik', 'ikkatru'],

  months: [
    typed('janvārī', 'janvāris', 'janvārim', 'janvāra', 'janv.', 'janv'),
    typed('februārī', 'februāris', 'februārim', 'februāra', 'febr.', 'febr'),
    typed('martā', 'marts', 'martam', 'marta'),
    typed('aprīlī', 'aprīlis', 'aprīlim', 'aprīļa', 'apr.', 'apr'),
    typed('maijā', 'maijs', 'maijam', 'maija'),
    typed('jūnijā', 'jūnijs', 'jūnijam', 'jūnija', 'jūn.', 'jūn'),
    typed('jūlijā', 'jūlijs', 'jūlijam', 'jūlija', 'jūl.', 'jūl'),
    typed('augustā', 'augusts', 'augustam', 'augusta', 'aug.', 'aug'),
    typed('septembrī', 'septembris', 'septembrim', 'septembra', 'sept.', 'sept'),
    typed('oktobrī', 'oktobris', 'oktobrim', 'oktobra', 'okt.', 'okt'),
    typed('novembrī', 'novembris', 'novembrim', 'novembra', 'nov.', 'nov'),
    typed('decembrī', 'decembris', 'decembrim', 'decembra', 'dec.', 'dec')
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  yearWord: ['. gada', 'gada', '. g.'],
  beforeDate: typed('līdz', 'no', 'uz'),
  ordinals: ['.'],
  shortDates: true,
  ofMonth: [],

  at: typed('plkst.', 'plkst', 'pulksten', 'no plkst.', 'ap plkst.', 'ap', 'no'),
  oclock: [],
  hourWords: ['os'],
  /** `7os`, said „septiņos“ */
  hourMark: ['os'],
  halfTo: ['pus'],
  am: typed('no rīta', 'os no rīta', 'naktī'),
  pm: typed('vakarā', 'os vakarā', 'pēcpusdienā', 'os pēcpusdienā'),
  noon: typed('pusdienlaikā', 'dienas vidū'),
  afterHour: typed('ar', 'uz', 'pie', 'un', 'pa', 'online'),
  evening: typed('šovakar', 'rītvakar', 'vakarā', 'vakariņas', 'kino', 'filma', 'filmu', 'teātris', 'izrāde', 'opera', 'balets', 'koncerts', 'koncertu', 'ballīte', 'vīns', 'alus', 'kokteiļi', 'randiņš'),

  birthday: typed('dzimšanas diena', 'vārda diena'),
  looseEnd: typed('par', 'uz', 'līdz', 'no', 'ar', 'un', 'pie', 'plkst.', 'plkst', 'ap'),
  beforeAccount: ['no', 'ar', 'uz', 'pa', 'caur', 'mana', 'manas', 'manu', 'savas', 'savu'],
  /** None: „uz banku“, „pie zobārsta“ and „par īri“ begin with one for a reason. */
  looseStart: [],
  beforeThing: ['par'],

  pictures: {
    japan: typed('kioto', 'tokij', 'osak', 'japān', 'fudži'),
    paris: typed('parīz', 'francij', 'provans', 'liona'),
    london: typed('london', 'anglij', 'britānij', 'skotij', 'īrij', 'edinburg'),
    italy: typed('roma', 'romu', 'romā', 'itālij', 'venēcij', 'florenc', 'milān', 'neapol', 'sicīlij', 'toskān', 'bergamo'),
    newyork: typed('ņujork', 'asv', 'amerik', 'čikāg', 'dubaij', 'singapūr'),
    africa: typed('āfrik', 'safari', 'kenij', 'tanzānij', 'zanzibār', 'marok'),
    egypt: typed('ēģipt', 'kair', 'hurgad', 'jordānij'),
    greece: typed('grieķij', 'santorīni', 'atēn', 'krēta', 'krētu', 'krētā', 'korfu', 'roda', 'rodu', 'kipr', 'portugāl', 'lisabon', 'madeir'),
    beach: typed('pludmal', 'jūra', 'jūras', 'jūru', 'jūrmal', 'saulkrast', 'liepāj', 'ventspil', 'okeān', 'sala', 'salu', 'spānij', 'barselon', 'tenerif', 'malta', 'maltu', 'bulgārij', 'albānij', 'bali', 'maldīv', 'taizem', 'atvaļinājum', 'vasara'),
    mountains: typed('kaln', 'alpi', 'alpos', 'alpiem', 'tatr', 'dolomīt', 'slēpo', 'slēpes', 'snovbord', 'kemping', 'telts', 'teltīs', 'šveic', 'norvēģij', 'īsland', 'austrij', 'nepāl', 'kanād', 'pārgājien', 'siguld'),
    balloons: typed('ceļojum', 'izbraukum', 'ekskursij', 'turcij', 'kapadokij', 'stambul', 'gruzij', 'brīvdien', 'nedēļas nogale', 'tallin', 'viļņ', 'prāga', 'prāgu', 'vīne', 'vīni'),
    birthday: typed('dzimšanas', 'vārda dien', 'jubilej', 'gadadien'),
    wedding: typed('kāzas', 'kāzām', 'saderināšan', 'medusmēnes', 'vecmeit', 'līgava'),
    party: typed('ballīt', 'jaungad', 'jaunais gads', 'svinīb', 'festivāl', 'līgo', 'jāņi', 'jāņos', 'dziesmu svētki', 'salūt', 'salidojum'),
    christmas: typed('ziemassvēt', 'advent', 'ziema', 'sniegs', 'eglīt'),
    concert: typed('koncert', 'teātr', 'opera', 'operu', 'balet', 'mūzikl', 'izrād'),
    baby: typed('mazul', 'bērniņ', 'dzemdīb', 'krustab', 'kristīb'),
    home: typed('jaunas mājas', 'mājas', 'dzīvokl', 'pārvākšan', 'ievākšan', 'sālsmaiz', 'remont', 'studij'),
    study: typed('izlaidum', 'diplom', 'eksāmen', 'bakalaur', 'maģistr', 'universitāt', 'sesij', 'skola', 'aizstāvēšan'),
    race: typed('skrējien', 'maraton', 'pusmaraton', 'triatlon', 'sacensīb', 'spēle', 'turnīr')
  },

  nameless: { plan: 'Kaut kas jauks', expense: 'Tēriņš', habit: 'Jauns ieradums' },
  weekly: (name, day) => `${name}, ${EACH_WEEKDAY[day]}`
};
