import type { Grammar } from '../grammar';

const WEEKDAYS = ['duminică', 'luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă'];

/** Many people type without the marks, and older keyboards write a cedilla for the comma below. */
const plain = (word: string): string => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const cedilla = (word: string): string => word.replaceAll('ș', '\u015f').replaceAll('ț', '\u0163');
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, plain(word), cedilla(word)]))];

const PARTS = typed('dimineață', 'dimineața', 'seară', 'seara', 'după-amiază', 'după-amiaza', 'după amiază', 'după amiaza', 'după masă', 'după-masă', 'la prânz', 'noaptea');
const withParts = (name: string): string[] => typed(name).flatMap((written) => [written, ...PARTS.map((part) => `${written} ${part}`)]);

export const grammar: Grammar = {
  note: typed('notiță', 'notiță:', 'notă:', 'idee:'),
  habit: ['obicei', 'obicei:'],

  everyDay: typed('în fiecare zi', 'fiecare zi', 'zilnic', 'zi de zi'),
  everyMorning: typed('în fiecare dimineață', 'fiecare dimineață'),
  everyEvening: typed('în fiecare seară', 'fiecare seară'),

  spent: typed('am dat', 'am plătit', 'am cheltuit', 'plătit', 'cheltuit'),
  /** `Lei` are at home in two countries. */
  money: { RON: ['ron'], MDL: ['mdl'], EUR: ['euro', 'de euro', 'eur'], GBP: ['lire sterline'], other: ['lei', 'leu', 'de lei', 'dolari', 'dolar', 'de dolari'] },
  categories: {
    food: typed('cafea', 'cafele', 'cappuccino', 'latte', '_ceai_', 'mic dejun', 'brunch', '_prânz', '_cină_', 'mâncare', 'cumpărături', '_piață_', '_piața_', 'supermarket', 'magazin alimentar', '_pâine', 'covrig', 'brutăr', 'patiser', 'plăcint', 'prăjitur', '_tort', 'înghețat', 'pizza', 'sushi', 'șaorma', 'shaorma', '_mici_', 'colțunaș', 'burger', '_suc_', '_vin_', '_bere_', 'fructe', 'legume', 'brânz', 'restaurant', 'gustare', '_lidl_', 'kaufland', '_mega_', 'carrefour', '_profi_', 'glovo', '_pește', '_pestele', 'somon', '_ton_', 'creveți', '_pui_', '_pulpe', '_carne', '_vită_', '_porc_', 'măcelăr', '_cârnaț', 'crenvurșt', '_șuncă', '_salam', 'bacon', '_lapte', 'iaurt', 'smântân', '_unt_', '_ouă', '_orez', '_paste_', 'spaghet', '_făină', '_zahăr', '_sos_', 'cartof', '_roșii', 'castrave', 'morcov', 'ceapă', 'usturoi', '_salat', 'banan', '_mere_', '_măr_', 'portocal', 'lămâi', 'căpșun', 'pepene', 'struguri', '_nuci', 'ciocolat', 'bomboan', 'biscuiți', '_chips', '_desert', 'apă minerală', 'apă plată', 'limonad', '_cola_', 'cocktail', '_supă', '_ciorb', 'sandviș', 'sandvici', 'hamburger', 'kebab', 'clătit', 'croissant', '_cozonac', 'sarmale', 'mămălig', 'smoothie', '_cacao', 'cafenea', 'cantin', 'aprozar', '_auchan_', '_penny_', '_linella_', '_fidesco_', 'freshful', 'bolt food', '_tazz_', '_wolt_', 'mcdonald', '_kfc_', 'starbucks', 'andys', '_cafeluț', '_bufet'),
    home: typed('chirie', 'curent', 'electricitate', 'întreținere', '_gaz', 'factura la apă', 'căldur', 'internet', 'wifi', 'abonament telefon', 'mobil', 'ikea', '_plant', 'detergent', 'curățenie', 'vopsea', '_rată', 'ipotec', '_lumină', '_apă_', '_apa_', 'canal_', 'salubritate', 'gunoi', 'curățeni', 'balsam de rufe', 'hârtie igienică', '_bec_', '_becuri', 'baterii', 'perdele', 'lenjerie de pat', '_pern', '_pătur', 'prosop', 'prosoape', 'tigaie', '_oală_', '_oale_', 'fierbător', 'aspirator', 'frigider', 'mașină de spălat', '_scule_', 'instalator', 'electrician', 'renovare', 'dedeman', 'leroy merlin', '_jysk_', '_digi_', 'orange', 'moldcell', 'moldtelecom', '_enel_', 'premier energy', '_flori_', 'mâncare câine', 'mâncare pisic', 'hrană câin', 'hrană pisic', 'veterinar'),
    travel: typed('tramvai', 'autobuz', 'metrou', '_tren', '_bilet de avion', '_avion', 'zbor', 'taxi', '_uber_', '_bolt_', 'benzină', 'motorină', 'parcare', 'rovinietă', 'autocar', 'troleibuz', '_cfr_', '_stb_', 'maxi-taxi', 'maxitaxi', '_rutier', 'flixbus', 'blablacar', 'trotinet', 'biciclet', '_diesel_', 'combustibil', 'benzinărie', '_petrom_', '_omv_', 'rompetrol', '_lukoil_', 'spălătorie auto', '_cauciuc', '_anvelop', 'service auto', '_itp_', '_rca_', '_casco_', 'asigurare auto', '_amend', '_hotel', 'cazare', 'pensiune', 'airbnb', 'booking', 'aeroport', '_viză_', 'ferry', 'ryanair', 'wizz', '_tarom', 'automobil'),
    style: typed('haine', 'pantofi', 'adidași', 'teniși', 'cizme', '_ghete', 'rochie', 'fustă', 'cămașă', 'tricou', 'bluză', 'pulover', 'palton', 'geacă', 'jachetă', 'pantaloni', 'blugi', 'șosete', 'geantă', 'cercei', '_pantof', 'sandale', 'papuci', 'lenjerie intimă', 'chiloți', 'sutien', 'ciorapi', '_căciul', '_șapc', '_fular', '_mănuși', '_curea', 'ochelari de soare', '_ceas_', '_inel_', 'brățar', '_colier', 'bijuteri', '_costum', 'hanorac', 'colanți', 'rucsac', 'portofel', 'curățătorie', 'croitor', '_zara_', '_h&m_', 'sinsay', 'pepco', 'reserved', 'about you', 'vinted', 'decathlon', 'deichmann'),
    care: typed('_tuns', 'coafor', 'frizer', 'farmaci', 'medicament', 'doctor', 'dentist', 'stomatolog', 'cosmetic', 'manichiur', 'unghii', '_cremă', 'șampon', 'masaj', 'terapi', 'psiholog', '_sală_', '_sala_', 'yoga', 'pilates', '_spa_', 'pastă de dinți', 'periuță', 'pastile', 'vitamin', 'spital', 'clinic', 'analize', 'fizio', 'kineto', 'oftalmolog', 'lentile', 'optică_', 'optica_', 'frizeri', 'barber', 'pedichiur', 'epilat', 'epilare', 'solar_', 'saună', 'piscină', 'bazin_', 'antrenor', 'deodorant', '_săpun', 'gel de duș', 'absorbante', 'tampoane', 'aparat de ras', '_lame_', 'parfum', 'machiaj', 'ruj_', 'rimel', 'protecție solară', '_catena_', 'dr. max', 'sensiblu', '_dm_', 'sephora', 'help net', 'abonament sală')
  },

  today: typed('azi', 'astăzi', 'azi dimineață', 'azi după-amiază', 'azi după-masă', 'azi la prânz'),
  tonight: typed('diseară', 'deseară', 'în seara asta', 'în seara aceasta', 'azi seară', 'la noapte'),
  tomorrow: typed('mâine', 'mîine'),
  dayAfterTomorrow: typed('poimâine'),
  partsOfDay: PARTS,

  weekdays: [withParts('duminică'), withParts('luni'), withParts('marți'), withParts('miercuri'), withParts('joi'), withParts('vineri'), withParts('sâmbătă')],
  /** `Sâmbăta` is every Saturday, `sâmbătă` the next one; without the marks both look the same and mean the next one. */
  weekdaysRepeated: [['duminicile'], typed('lunea'), typed('marțea'), ['miercurea'], ['joia'], ['vinerea'], ['sâmbăta', 'sîmbăta']],
  weekdaysShort: [['dum', 'dum.'], ['lun.'], ['mar.'], ['mie', 'mie.'], ['joi.'], ['vin.'], ['sâm', 'sâm.', 'sam.', 'sâmb', 'sâmb.']],
  beforeWeekday: typed('pe', 'până', 'până pe', 'de', 'următoarea'),
  every: typed('în fiecare', 'fiecare'),

  months: [
    ['ianuarie', 'ian', 'ian.'],
    ['februarie', 'feb', 'feb.', 'febr.'],
    ['martie', 'mart.', 'mar.'],
    ['aprilie', 'apr', 'apr.'],
    ['mai'],
    ['iunie', 'iun', 'iun.'],
    ['iulie', 'iul', 'iul.'],
    ['august', 'aug', 'aug.'],
    ['septembrie', 'sept', 'sept.', 'sep', 'sep.'],
    ['octombrie', 'oct', 'oct.'],
    ['noiembrie', 'nov', 'nov.', 'noi.'],
    ['decembrie', 'dec', 'dec.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: typed('pe', 'pe data de', 'în', 'din', 'până pe', 'până la', 'de pe'),
  ordinals: [],
  shortDates: true,
  slashDates: true,
  ofMonth: [],

  at: typed('la', 'la ora', 'ora', 'de la', 'de la ora', 'pe la', 'până la'),
  clockWords: typed('ora', 'la ora', 'de la ora'),
  oclock: [],
  hourWords: [],
  pastHour: Object.fromEntries([
    ...typed('și jumătate', 'jumătate', 'și jumate', 'jumate').map((words) => [words, 30] as const),
    ...typed('și un sfert', 'și-un sfert').map((words) => [words, 15] as const),
    ...typed('fără un sfert', 'fără-un sfert').map((words) => [words, -15] as const)
  ]),
  halfTo: [],
  am: typed('dimineața', 'dimineață', 'a.m.'),
  pm: typed('seara', 'după-amiaza', 'după-amiază', 'după amiaza', 'după masa', 'după-masa', 'p.m.', 'pm'),
  noon: typed('la prânz', 'la amiază'),
  afterHour: typed('cu', 'la', 'în', 'pe', 'și', 'pentru', 'acasă'),
  /** They may be gone with the day, `mâine dimineață la 6`, and still say that it is not the evening. */
  morning: typed('dimineața', 'dimineață'),
  evening: typed('seară', 'seara', 'diseară', 'deseară', 'cină', 'cina', 'film', 'cinema', 'concert', 'teatru', 'operă', 'petrecere', 'bere', 'vin'),

  birthday: typed('ziua lui', 'zi de naștere', 'ziua de naștere', 'aniversare', 'aniversarea', 'ziua mamei', 'ziua mea'),
  looseEnd: typed('la', 'pe', 'pentru', 'în', 'de', 'din', 'cu'),
  beforeAccount: ['de pe', 'din', 'cu', 'pe', 'de', 'prin', 'de la', 'la', 'mea', 'meu', 'contul'],
  /** None: `la dentist` and `cu mama` begin with one for a reason. */
  looseStart: [],
  beforeThing: ['pe', 'pentru', 'la'],

  pictures: {
    japan: typed('japonia', 'kyoto', 'tokyo', 'tokio', 'osaka', 'fuji', 'nara', 'sapporo'),
    paris: typed('paris', 'franța', 'lyon', 'provence', 'disneyland'),
    london: typed('londra', 'anglia', 'marea britanie', 'scoția', 'irlanda', 'edinburgh', 'dublin'),
    italy: typed('italia', 'roma', 'veneția', 'florența', 'milano', 'napoli', 'sicilia', 'toscana', 'bologna', 'verona', 'bergamo'),
    newyork: typed('new york', 'america', 'sua', 'chicago', 'boston', 'san francisco', 'miami', 'dubai', 'singapore', 'city break'),
    africa: typed('africa', 'safari', 'kenya', 'tanzania', 'zanzibar', 'namibia', 'maroc'),
    egypt: typed('egipt', 'cairo', 'luxor', 'hurghada', 'sharm', 'iordania', 'petra'),
    greece: typed('grecia', 'santorini', 'atena', 'creta', 'corfu', 'thassos', 'halkidiki', 'zakynthos', 'lefkada', 'mykonos', 'portugalia', 'lisabona'),
    beach: typed('mare', 'marea', 'plajă', 'litoral', 'insul', 'ocean', 'mamaia', 'vama veche', 'constanța', 'bulgaria', 'antalya', 'bali', 'maldive', 'thailanda', 'spania', 'barcelona', 'mallorca', 'tenerife', 'cipru', 'malta', 'mexic', 'caraibe', 'surf', 'vară', 'vara'),
    mountains: typed('munte', 'munți', 'drumeți', 'cabană', 'camping', 'cort', 'schi', 'snowboard', 'sinaia', 'bușteni', 'brașov', 'bucegi', 'făgăraș', 'retezat', 'apuseni', 'transfăgărășan', 'maramureș', 'bucovina', 'alpi', 'elveția', 'austria', 'norvegia', 'islanda', 'nepal', 'canada'),
    balloons: typed('vacanț', 'concediu', 'excursie', 'călători', 'turcia', 'istanbul', 'cappadocia'),
    birthday: typed('zi de naștere', 'ziua lui', 'ziua mea', 'ziua de naștere', 'aniversar', 'majorat'),
    wedding: typed('nuntă', 'nunta', 'cununi', 'logodn', 'mireas', 'luna de miere'),
    party: typed('petrecere', 'revelion', 'anul nou', 'festival', 'untold', 'banchet', 'artificii', 'paște', 'revedere'),
    christmas: typed('crăciun', 'moș', 'iarn', 'zăpad', 'colind'),
    concert: typed('concert', 'teatru', 'operă', 'balet', 'spectacol', 'turneu', 'stand-up'),
    baby: typed('bebe', 'botez', 'naștere', 'copil'),
    home: typed('casă nouă', 'casa nouă', 'mutare', 'mutat', 'apartament', 'renovare', 'atelier', 'locuință'),
    study: typed('absolvire', 'licenț', 'examen', 'bac', 'bacalaureat', 'facultate', 'master', 'școal', 'diplom', 'sesiune'),
    race: typed('cursă', 'cursa', 'maraton', 'semimaraton', 'triatlon', 'meci', 'turneu de', 'competiți', 'concurs', 'alergare')
  },

  nameless: { plan: 'Ceva frumos', expense: 'Cheltuială', habit: 'Obicei nou' },
  weekly: (name, weekday) => `${name}, în fiecare ${WEEKDAYS[weekday]}`
};
