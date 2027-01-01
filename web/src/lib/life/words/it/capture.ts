import type { Grammar } from '../grammar';

const WEEKDAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];

const PARTS = ['mattina', 'pomeriggio', 'sera', 'notte', 'al mattino', 'di mattina', 'di pomeriggio', 'di sera', 'mattina presto', 'presto'];
/** `venerdì`, `venerdi`, `venerdì sera`, `venerdì prossimo` */
const withParts = (...names: string[]): string[] => names.flatMap((name) => [name, ...[...PARTS, 'prossimo', 'prossima'].map((part) => `${name} ${part}`)]);
/** `Il lunedì` comes back every week, `lunedì` does not. */
const repeated = (article: string, ...names: string[]): string[] => names.flatMap((name) => [`${article} ${name}`, `di ${name}`]);

export const grammar: Grammar = {
  note: ['nota', 'nota:', 'appunto:', 'idea:'],
  habit: ['abitudine', 'abitudine:'],

  everyDay: ['ogni giorno', 'tutti i giorni', 'quotidianamente'],
  everyMorning: ['ogni mattina', 'tutte le mattine'],
  everyEvening: ['ogni sera', 'tutte le sere', 'ogni notte'],

  spent: ['speso', 'spesi', 'ho speso', 'pagato', 'pagati', 'ho pagato'],
  money: { EUR: ['euro', 'eur'], GBP: ['sterline', 'sterlina'], CHF: ['franchi', 'franco'], other: ['dollari', 'dollaro'] },
  categories: {
    food: [
      'caffè',
      '_caffe_',
      'cappuccino',
      'cornetto',
      'brioche',
      'colazione',
      'pranzo',
      '_cena',
      'merenda',
      'aperitivo',
      'spritz',
      'brunch',
      '_spesa_',
      'supermercato',
      'mercato',
      'alimentari',
      'panificio',
      'panetteria',
      '_forno_',
      '_pane_',
      'pasticceria',
      '_torta',
      'gelat',
      '_frutta',
      'verdura',
      'pizza',
      'panino',
      'piadina',
      'sushi',
      'ravioli',
      '_pasta_',
      'formaggio',
      '_birra',
      '_vino_',
      'ristorante',
      'trattoria',
      '_bar_',
      'esselunga',
      '_coop_',
      '_lidl_',
      'pesce', 'salmone', '_tonno', 'gamber', '_pollo', '_carne', 'macelleria', 'manzo_', '_maiale', 'bistecca', 'salsiccia', '_salame', 'prosciutto', 'pancetta', 'mozzarella', 'parmigiano', '_latte_', 'yogurt', '_burro_', '_uova_', '_riso_', 'spaghetti', '_farina', '_zucchero', '_sugo', '_salsa', '_patat', 'pomodor', 'cetriol', '_carot', 'cipoll', '_aglio_', 'insalata', 'banan', '_mela_', '_mele_', 'arance', '_limoni', '_limone', 'fragol', 'anguria', '_melone', '_uva_', '_noci_', 'cioccolat', 'caramelle', 'biscotti', '_dolci_', '_dolce_', '_succo', '_bibit', 'coca-cola', 'acqua minerale', 'cocktail', '_zuppa', 'minestra', 'tramezzino', 'hamburger', 'kebab', 'lasagne', 'risotto', 'arancin', 'focaccia', 'croissant', '_mensa_', 'rosticceria', 'pescheria', 'fruttivendolo', '_conad_', 'carrefour', 'eurospin', '_pam_', '_aldi_', 'glovo', 'deliveroo', 'just eat', 'mcdonald', 'burger king', '_kfc_', 'starbucks', '_poke_', '_ramen', 'tiramis', 'caffe'
    ],
    home: ['affitto', 'bolletta', '_luce_', '_gas_', 'riscaldamento', 'condominio', 'internet', 'wifi', 'ricarica telefono', 'mobili', 'ikea', '_piant', 'detersivo', 'pulizie', '_acqua_', 'mutuo', '_imu_', '_tari_', '_enel_', 'canone rai', 'bollette', 'telefono fisso', '_colf_', 'ammorbidente', 'detersiv', 'candeggina', 'carta igienica', 'scottex', 'lampadin', '_pile_', '_tende_', 'lenzuol', 'cuscin', '_coperta', '_piumone', 'asciugaman', 'padella', '_pentola', 'bollitore', 'aspirapolvere', 'frigorifero', '_frigo_', 'lavatrice', 'lavastoviglie', 'attrezzi', 'idraulico', 'elettricista', 'ristrutturazione', 'leroy merlin', '_jysk_', '_vernice', '_fiori_', '_tim_', 'vodafone', 'iliad', 'fastweb', 'cibo per cani', 'cibo per gatti', 'crocchette', 'veterinario'],
    travel: ['_metro_', '_bus_', 'autobus', 'pullman', '_tram_', '_treno_', '_taxi_', '_uber_', 'biglietto del', 'biglietti del', 'abbonamento', 'benzina', 'gasolio', 'parcheggio', 'autostrada', 'pedaggio', '_volo_', 'aereo', 'trenitalia', '_italo_', '_atac_', 'flixbus', 'blablacar', '_bolt_', 'monopattino', 'biciclett', '_bici_', '_diesel_', 'carburante', 'distributore', '_eni_', '_q8_', 'autolavaggio', '_gomme_', 'gommista', 'meccanico', 'revisione auto', 'revisione macchina', 'assicurazione auto', 'rc auto', 'bollo auto', '_multa', 'telepass', 'hotel', 'albergo', 'airbnb', 'booking', 'aeroporto', '_visto_', 'traghetto', 'ryanair', 'easyjet', 'ita airways', '_ztl_'],
    style: ['scarpe', 'stivali', 'sneaker', 'vestit', 'camicia', 'maglia', 'maglione', 'magliett', 'pantaloni', 'jeans', 'gonna', 'cappotto', 'giacca', '_calze_', 'calzini', '_borsa_', 'orecchini', 'sandali', 'ciabatte', 'intimo_', 'mutande', 'reggiseno', '_collant_', '_cappello', '_berretto', '_sciarpa', 'guanti', '_cintura', 'occhiali da sole', 'orologio', '_anello', 'bracciale', 'braccialetto', 'collana', 'gioiell', 'completo elegante', 'pantaloncini', '_felpa', 'leggings', '_zaino', 'portafoglio', 'lavanderia', '_sarta_', 'sartoria', '_zara_', '_h&m_', '_ovs_', 'calzedonia', 'intimissimi', 'primark', 'vinted', 'zalando', 'decathlon'],
    care: ['parrucchier', 'taglio di capelli', 'capelli', 'farmacia', 'medic', 'dentista', '_crema', 'manicure', 'estetista', '_unghie_', 'shampoo', 'massaggio', 'terapia', 'psicolog', 'palestra', '_yoga_', 'pilates', '_spa_', '_terme_', 'ceretta', 'dentifricio', 'spazzolino', 'pastiglie', 'vitamin', 'ospedale', 'clinica', 'fisioterap', 'osteopata', '_ottico_', 'lenti a contatto', 'barbiere', 'pedicure', 'solarium', 'sauna', 'piscina', 'personal trainer', 'deodorante', '_sapone', 'bagnoschiuma', 'assorbenti', 'tamponi', 'rasoio', 'lamette', 'profumo', 'profumi', 'trucco_', 'trucchi_', 'rossetto', 'mascara', 'crema solare', 'sephora', 'tigotà', 'acqua e sapone', 'tigota']
  },

  today: ['oggi', 'stamattina', 'stamani', 'questa mattina', 'oggi pomeriggio', 'questo pomeriggio'],
  tonight: ['stasera', 'questa sera', 'stanotte', 'oggi sera'],
  tomorrow: ['domani', 'domattina'],
  dayAfterTomorrow: ['dopodomani', 'dopo domani'],
  partsOfDay: PARTS,

  weekdays: [
    withParts('domenica'),
    withParts('lunedì', 'lunedi'),
    withParts('martedì', 'martedi'),
    withParts('mercoledì', 'mercoledi'),
    withParts('giovedì', 'giovedi'),
    withParts('venerdì', 'venerdi'),
    withParts('sabato')
  ],
  weekdaysRepeated: [
    [...repeated('la', 'domenica'), 'domeniche'],
    repeated('il', 'lunedì', 'lunedi'),
    repeated('il', 'martedì', 'martedi'),
    repeated('il', 'mercoledì', 'mercoledi'),
    repeated('il', 'giovedì', 'giovedi'),
    repeated('il', 'venerdì', 'venerdi'),
    [...repeated('il', 'sabato'), 'sabati']
  ],
  /** `Mar` needs its dot: `vedere il mar Ionio`. */
  weekdaysShort: [['dom', 'dom.'], ['lun', 'lun.'], ['mar.'], ['mer', 'mer.'], ['gio', 'gio.'], ['ven', 'ven.'], ['sab', 'sab.']],
  beforeWeekday: ['questo', 'questa', 'prossimo', 'prossima', 'entro', 'per', 'da'],
  every: ['ogni', 'tutti i', 'tutte le'],

  months: [
    ['gennaio', 'gen', 'gen.', 'genn.'],
    ['febbraio', 'feb', 'feb.', 'febbr.'],
    ['marzo', 'mar', 'mar.'],
    ['aprile', 'apr', 'apr.'],
    ['maggio', 'mag', 'mag.'],
    ['giugno', 'giu', 'giu.'],
    ['luglio', 'lug', 'lug.'],
    ['agosto', 'ago', 'ago.'],
    ['settembre', 'set', 'set.', 'sett.'],
    ['ottobre', 'ott', 'ott.'],
    ['novembre', 'nov', 'nov.'],
    ['dicembre', 'dic', 'dic.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['il', 'l’', 'entro il', 'entro l’', 'per il', 'per l’', 'dal', 'dall’', 'il giorno'],
  ordinals: ['º', '°'],
  shortDates: false,
  slashDates: true,
  ofMonth: ['di', 'del'],

  at: ['alle', 'all’', 'alle ore', 'ore', 'verso le', 'dalle', 'dall’', 'per le', 'entro le', 'fino alle'],
  oclock: [],
  hourWords: [],
  pastHour: { 'e mezza': 30, 'e mezzo': 30, 'e un quarto': 15, 'meno un quarto': -15, 'e tre quarti': 45 },
  halfTo: [],
  am: ['am', 'di mattina', 'del mattino', 'della mattina'],
  pm: ['pm', 'di sera', 'della sera', 'di pomeriggio', 'del pomeriggio'],
  noon: ['mezzogiorno', 'a mezzogiorno'],
  afterHour: ['con', 'da', 'dal', 'dalla', 'in', 'al', 'alla', 'per', 'a'],
  evening: ['sera', 'stasera', 'pomeriggio', 'cena', 'cenare', 'aperitivo', 'cinema', 'film', 'concerto', 'teatro', 'opera', 'festa'],

  birthday: ['compleanno'],
  looseEnd: ['a', 'alle', 'il', 'di', 'da', 'in', 'per', 'entro'],
  beforeAccount: ['da', 'dal', 'dalla', 'dai', 'dalle', 'con', 'in', 'per', 'su', 'sulla', 'sul', 'di', 'del', 'della', 'la', 'il', 'le', 'mia', 'mio'],
  /** None: `al mare` and `dal dentista` begin with one for a reason. */
  looseStart: [],
  beforeThing: ['per', 'di', 'in', 'da', 'al', 'dal', 'dalla'],

  pictures: {
    japan: ['giappone', 'kyoto', 'tokyo', 'osaka', 'fuji'],
    paris: ['parigi', 'francia', 'lione', 'provenza'],
    london: ['londra', 'inghilterra', 'scozia', 'irlanda', 'dublino', 'edimburgo'],
    italy: ['italia', 'roma', 'venezia', 'firenze', 'milano', 'napoli', 'toscana', 'bologna', 'torino', 'verona', 'matera', 'umbria'],
    newyork: ['new york', 'nyc', 'stati uniti', 'america', 'chicago', 'boston', 'san francisco', 'dubai', 'singapore', 'berlino', 'madrid'],
    africa: ['africa', 'safari', 'kenya', 'tanzania', 'zanzibar', 'namibia', 'marocco'],
    egypt: ['egitto', 'cairo', 'luxor', 'petra', 'giordania', 'sharm'],
    greece: ['grecia', 'santorini', 'atene', 'creta', 'mykonos', 'corfù', 'zante', 'rodi', 'lisbona', 'portogallo', 'puglia', 'ostuni', 'costiera'],
    beach: [
      'spiaggia',
      'mare',
      'oceano',
      'isola',
      'estate',
      'surf',
      'vacanz',
      'ferie',
      'sardegna',
      'sicilia',
      'salento',
      'elba',
      'capri',
      'ischia',
      'rimini',
      'ibiza',
      'formentera',
      'barcellona',
      'spagna',
      'canarie',
      'caraibi',
      'messico',
      'bali',
      'maldive',
      'thailandia',
      'hawaii',
      'miami'
    ],
    mountains: ['montagna', 'dolomiti', 'alpi', 'trentino', 'alto adige', 'valle d’aosta', 'rifugio', 'trekking', 'escursione', 'campeggio', 'cammino di santiago', 'sci', 'settimana bianca', 'svizzera', 'norvegia', 'islanda', 'austria', 'canada', 'nepal', 'patagonia'],
    balloons: ['viaggio', 'gita', 'weekend', 'fuga', 'ponte', 'turchia', 'cappadocia', 'istanbul'],
    birthday: ['compleanno', 'anniversario', '18 anni', '30 anni'],
    wedding: ['matrimonio', 'nozze', 'sposa', 'fidanzamento', 'addio al nubilato', 'luna di miel'],
    party: ['festa', 'capodanno', 'carnevale', 'ferragosto', 'festival', 'rimpatriata'],
    christmas: ['natale', 'vigilia', 'befana', 'inverno', 'neve', 'mercatini'],
    concert: ['concerto', 'teatro', 'opera', 'balletto', 'musical', 'sanremo'],
    baby: ['bebè', 'bimb', 'baby', 'parto', 'nascita', 'battesimo'],
    home: ['trasloco', 'casa', 'appartamento', 'ristruttur', 'studio'],
    study: ['laurea', 'esame', 'esami', 'maturità', 'università', 'tesi', 'master', 'diploma', 'concorso'],
    race: ['gara', 'maratona', 'triathlon', 'partita', 'torneo', 'corsa', '10k']
  },

  nameless: { plan: 'Qualcosa di bello', expense: 'Qualcosa', habit: 'Nuova abitudine' },
  weekly: (name, weekday) => `${name}, ogni ${WEEKDAYS[weekday]}`
};
