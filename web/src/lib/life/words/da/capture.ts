import type { Grammar } from '../grammar';

const WEEKDAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];

const PARTS = ['morgen', 'formiddag', 'eftermiddag', 'aften', 'nat'];
/** `fredag`, `fredag aften`, `fredagaften` */
const withParts = (name: string): string[] => [name, ...PARTS.flatMap((part) => [`${name} ${part}`, `${name}${part}`])];

export const grammar: Grammar = {
  note: ['note', 'note:', 'notat:', 'idé:', 'ide:'],
  habit: ['vane', 'vane:'],

  everyDay: ['hver dag', 'dagligt', 'hver eneste dag'],
  everyMorning: ['hver morgen'],
  everyEvening: ['hver aften'],

  spent: ['betalte', 'betalt', 'købte', 'købt', 'brugte'],
  /** `Kroner` are at home in several countries. */
  money: { DKK: ['dkk'], SEK: ['sek'], NOK: ['nok'], EUR: ['euro'], GBP: ['pund'], other: ['kr', 'kr.', 'kroner', 'krone', ',-', 'dollar', 'dollars'] },
  categories: {
    food: ['kaffe', 'latte', '_te_', 'morgenmad', 'brunch', 'frokost', 'aftensmad', 'middag', '_mad_', 'madvarer', 'dagligvarer', 'indkøb', 'købmand', '_netto_', '_rema_', '_lidl_', 'føtex', 'bilka', '_irma_', 'bager', '_brød', '_bolle', '_kage', 'snegl', '_is_', 'slik', 'pizza', 'sushi', 'smørrebrød', 'shawarma', 'burger', 'restaurant', 'takeaway', 'wolt', '_øl_', '_vin_', '_ost_', 'frugt', 'grønt', 'dumplings', 'torvet', '_fisk', 'laks_', 'tunfisk', 'rejer', 'kylling', '_kød', 'oksekød', 'hakket', '_svin', 'flæsk', 'pølse', 'skinke', 'bacon', 'leverpostej', '_mælk', 'yoghurt', 'skyr', '_smør_', '_æg_', '_ris_', '_pasta_', 'spaghetti', '_mel_', 'sukker', '_sovs', 'kartof', 'tomat', 'agurk', 'gulerod', 'gulerødder', '_løg_', 'salat', 'banan', 'æble', 'appelsin', 'citron', 'jordbær', '_druer', 'vandmelon', 'nødder', 'chokolade', '_kiks', 'chips', 'dessert', 'juice', 'sodavand', '_cola_', 'cocktail', '_suppe', 'sandwich', 'pommes', 'grillbar', 'kebab', 'croissant', 'rugbrød', 'wienerbrød', 'smoothie', 'havregryn', 'just eat', 'too good to go', 'supermarked', '_meny_', '_aldi_', '_coop_', 'brugsen', '_spar_', 'nemlig', '7-eleven', 'mcdonald', '_kfc_', 'starbucks', 'espresso house', '_café_', '_cafe_', '_caféen'],
    home: ['husleje', '_el_', 'elregning', '_varme', 'internet', 'wifi', 'mobilabonnement', 'mobilregning', 'forsikring', 'møbler', '_ikea_', '_plante', 'potteplante', 'vaskemiddel', 'rengøring', '_maling_', 'licens', 'realkredit', '_lån_', 'vandregning', 'fjernvarme', 'gasregning', 'ejerforening', 'boligforening', 'opvask', 'toiletpapir', 'køkkenrulle', '_pære_', 'lyspære', 'batteri', 'gardin', 'sengetøj', '_pude', '_dyne', 'håndklæde', '_pande_', '_gryde', 'elkedel', 'støvsuger', 'køleskab', 'vaskemaskine', 'værktøj', 'blikkenslager', 'elektriker', 'håndværker', 'jysk', 'bauhaus', 'silvan', 'imerco', 'blomster', 'hundemad', 'kattemad', 'dyrlæge', '_yousee', 'telenor', '_telia'],
    travel: ['_bus', '_tog', 'metro', 's-tog', 'letbane', '_dsb_', 'rejsekort', 'pendlerkort', '_taxa', '_taxi', '_uber_', 'benzin', 'tanke', 'opladning', 'parkering', '_fly', 'færge', '_bro_', 'storebæltsbro', '_cykel', 'cykelsmed', 'løbehjul', '_voi_', '_lime_', 'donkey', 'gomore', 'flixbus', '_diesel_', '_shell_', '_ok benzin', '_circle k_', 'bilvask', 'dæk_', 'bilsyn', 'værksted', 'bilforsikring', 'p-bøde', 'parkeringsbøde', '_bøde', 'lufthavn', 'hotel', 'airbnb', 'booking', '_visum', 'norwegian', 'ryanair'],
    style: ['_tøj', '_sko_', 'støvler', 'sneakers', 'kjole', 'nederdel', 'skjorte', 'bluse', 'trøje', 'jakke', 'frakke', 'bukser', 'jeans', 'strømper', 'sokker', '_taske', 'øreringe', '_hat_', '_hue_', 'halstørklæde', 'handsker', '_bælte', 'solbriller', '_ur_', 'halskæde', '_ring_', 'armbånd', 'smykke', '_jakkesæt', 'shorts', 'hættetrøje', 'sweater', '_bh_', 'undertøj', 'underbukser', 'sandaler', 'rygsæk', '_pung_', 'renseri', 'skrædder', 'zara', 'h&m', 'zalando', 'vinted', '_cos_', 'uniqlo'],
    care: ['frisør', 'klipning', 'apotek', 'medicin', '_læge', 'tandlæge', 'hudpleje', 'manicure', 'negle', '_creme', 'shampoo', 'matas', 'massage', 'terapi', 'psykolog', 'fitness', '_yoga', 'pilates', '_spa_', 'tandpasta', 'tandbørste', '_piller', 'vitamin', 'hospital', 'klinik', 'fysio', 'kiropraktor', 'optiker', 'kontaktlinser', 'barber', 'pedicure', 'voks_', 'hårfjerning', 'solarie', 'sauna', 'svømmehal', 'træner', 'deodorant', '_sæbe', 'bodyshampoo', '_bind_', 'tampon', 'skraber', 'parfume', 'makeup', 'læbestift', 'mascara', 'solcreme', 'sephora']
  },

  today: ['i dag', 'idag', 'i eftermiddag', 'i formiddag', 'i dag til middag'],
  tonight: ['i aften', 'iaften', 'i nat'],
  tomorrow: ['i morgen', 'imorgen'],
  dayAfterTomorrow: ['i overmorgen', 'overmorgen'],
  partsOfDay: ['tidlig', 'tidligt', ...PARTS, 'om morgenen', 'om formiddagen', 'om eftermiddagen', 'om aftenen'],

  weekdays: [withParts('søndag'), withParts('mandag'), withParts('tirsdag'), withParts('onsdag'), withParts('torsdag'), withParts('fredag'), withParts('lørdag')],
  weekdaysRepeated: [
    ['søndage', 'om søndagen'],
    ['mandage', 'om mandagen'],
    ['tirsdage', 'om tirsdagen'],
    ['onsdage', 'om onsdagen'],
    ['torsdage', 'om torsdagen'],
    ['fredage', 'om fredagen'],
    ['lørdage', 'om lørdagen']
  ],
  weekdaysShort: [['søn', 'søn.'], ['man.'], ['tirs', 'tirs.', 'tir.'], ['ons', 'ons.'], ['tors', 'tors.', 'tor.'], ['fre', 'fre.'], ['lør', 'lør.']],
  beforeWeekday: ['på', 'nu på', 'næste', 'til', 'senest', 'inden', 'den kommende'],
  every: ['hver'],

  months: [
    ['januar', 'jan', 'jan.'],
    ['februar', 'feb', 'feb.', 'febr.'],
    ['marts', 'mar', 'mar.'],
    ['april', 'apr', 'apr.'],
    ['maj'],
    ['juni', 'jun', 'jun.'],
    /** Not `jul`: that is Christmas. */
    ['juli'],
    ['august', 'aug', 'aug.'],
    ['september', 'sept', 'sept.', 'sep', 'sep.'],
    ['oktober', 'okt', 'okt.'],
    ['november', 'nov', 'nov.'],
    ['december', 'dec', 'dec.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['den', 'd.', 'til', 'til den', 'senest', 'senest den', 'inden', 'inden den', 'fra den'],
  ordinals: ['.'],
  shortDates: false,
  slashDates: true,
  ofMonth: [],

  at: ['kl', 'kl.', 'klokken', 'fra kl.', 'efter kl.', 'ved'],
  clockWords: ['kl', 'kl.', 'klokken', 'fra kl.', 'efter kl.'],
  oclock: [],
  hourWords: [],
  halfTo: ['halv'],
  /** `Aften 8`; and with them `19.30`, as clocks are written here, is a time also without `kl.` */
  amBefore: ['tidlig', 'formiddag'],
  pmBefore: ['eftermiddag', 'aften'],
  am: ['om morgenen', 'om formiddagen'],
  pm: ['om eftermiddagen', 'om aftenen'],
  noon: ['klokken tolv', 'kl. tolv', 'midt på dagen'],
  afterHour: ['med', 'på', 'i', 'hos', 'og', 'til', 'for', 'hjemme'],
  /** They may be gone with the day, `i morgen tidlig kl. 6`, and still say that it is not the evening. */
  morning: ['morgen tidlig', 'tidlig i morgen', 'formiddag', 'om morgenen', 'om formiddagen', ...WEEKDAYS.flatMap((day) => ['morgen', 'formiddag', 'tidlig'].flatMap((part) => [`${day} ${part}`, `${day}${part}`]))],
  evening: ['aften', 'aftenen', 'middag', 'aftensmad', 'biograf', 'bio', 'film', 'filmaften', 'spilleaften', 'koncert', 'teater', 'fest', 'fredagsbar', ...WEEKDAYS.map((day) => `${day}aften`)],

  birthday: ['fødselsdag', 'fylder år', 'årsdag'],
  /** No `på` and `i`: a verb may end in them, `vande på`. */
  looseEnd: ['kl', 'kl.', 'for', 'den', 'til'],
  beforeAccount: ['fra', 'med', 'på', 'via', 'mit', 'min', 'kontoen', 'mine'],
  looseStart: [],
  beforeThing: ['for', 'på', 'til'],

  pictures: {
    japan: ['japan', 'kyoto', 'tokyo', 'osaka', 'fuji', 'nara', 'sapporo'],
    paris: ['paris', 'frankrig', 'lyon', 'provence', 'nice', 'disneyland'],
    london: ['london', 'england', 'storbritannien', 'skotland', 'edinburgh', 'irland', 'dublin'],
    italy: ['italien', 'rom', 'venedig', 'firenze', 'milano', 'napoli', 'sicilien', 'toscana', 'gardasøen'],
    newyork: ['new york', 'usa', 'amerika', 'chicago', 'boston', 'miami', 'san francisco', 'singapore', 'dubai', 'storbyferie', 'berlin', 'københavn', 'stockholm'],
    africa: ['afrika', 'safari', 'kenya', 'tanzania', 'zanzibar', 'namibia', 'marokko', 'sydafrika'],
    egypt: ['egypten', 'cairo', 'luxor', 'hurghada', 'petra', 'jordan'],
    greece: ['grækenland', 'santorini', 'athen', 'kreta', 'rhodos', 'korfu', 'mykonos', 'lissabon', 'portugal', 'cypern'],
    beach: ['strand', 'havet', 'ferie', 'sommer', 'sommerhus', 'skagen', 'bornholm', 'vesterhavet', 'kanariske', 'gran canaria', 'tenerife', 'mallorca', 'spanien', 'barcelona', 'thailand', 'bali', 'maldiverne', 'mexico', 'caribien', 'kroatien', 'surf'],
    mountains: ['bjerg', 'vandre', 'camping', 'telt', 'ski', 'skiferie', 'snowboard', 'alperne', 'norge', 'sverige', 'island', 'færøerne', 'grønland', 'schweiz', 'østrig', 'nepal', 'canada'],
    balloons: ['rejse', 'udflugt', 'tyrkiet', 'istanbul', 'kappadokien'],
    birthday: ['fødselsdag', 'fylder', 'årsdag', 'jubilæum'],
    wedding: ['bryllup', 'forlovelse', 'polterabend', 'brud', 'bryllupsrejse', 'vielse'],
    party: ['fest', 'nytår', 'påske', 'sankthans', 'sankt hans', 'fastelavn', 'julefrokost', 'festival', 'roskilde', 'fyrværkeri', 'konfirmation'],
    christmas: ['jul', 'juleaften', 'juleferie', 'lucia', 'advent', 'vinter', 'sne'],
    concert: ['koncert', 'teater', 'opera', 'ballet', 'musical', 'forestilling', 'turné'],
    baby: ['baby', 'dåb', 'barnedåb', 'fødsel', 'termin', 'babyshower'],
    home: ['nyt hjem', 'flytning', 'flytte', 'indflytning', 'lejlighed', 'nyt hus', 'renovering', 'atelier'],
    study: ['dimission', 'eksamen', 'student', 'studenter', 'universitet', 'bachelor', 'speciale', 'translokation'],
    race: ['løb', 'maraton', 'marathon', 'halvmaraton', 'triatlon', 'dhl', 'konkurrence', 'turnering', 'kamp', 'stævne']
  },

  nameless: { plan: 'Noget rart', expense: 'Udgift', habit: 'Ny vane' },
  weekly: (name, weekday) => `${name}, hver ${WEEKDAYS[weekday]}`
};
