import type { Grammar } from '../grammar';

const WEEKDAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];

const PARTS = ['morgen', 'formiddag', 'ettermiddag', 'kveld', 'natt'];
/** `fredag`, `fredag kveld`, `fredagkveld`, `fredagskveld` */
const withParts = (name: string): string[] => [name, ...PARTS.flatMap((part) => [`${name} ${part}`, `${name}${part}`, `${name}s${part}`])];

export const grammar: Grammar = {
  note: ['notat', 'notat:', 'noter', 'noter:', 'idé:', 'ide:'],
  habit: ['vane', 'vane:'],

  everyDay: ['hver dag', 'daglig'],
  everyMorning: ['hver morgen'],
  everyEvening: ['hver kveld'],

  spent: ['betalte', 'betalt', 'kjøpte', 'kjøpt', 'brukte'],
  /** `Kroner` are at home in several countries. */
  money: { NOK: ['nok'], SEK: ['sek'], DKK: ['dkk'], EUR: ['euro'], GBP: ['pund'], other: ['kr', 'kr.', 'kroner', 'krone', ',-', 'dollar'] },
  categories: {
    food: ['kaffe', 'latte', '_te_', 'frokost', 'brunch', 'lunsj', 'lunch', 'middag', 'kveldsmat', '_mat_', 'matvarer', 'dagligvarer', 'handle', 'storhandel', '_kiwi_', '_rema_', '_coop_', '_meny_', 'bakeri', '_brød', '_bolle', '_kake', '_is_', 'godis', 'smågodt', 'pizza', 'taco', 'sushi', 'kebab', 'burger', 'restaurant', 'takeaway', 'foodora', '_øl_', '_vin_', 'vinmonopolet', '_ost_', 'frukt', 'dumplings', 'bondens marked', '_fisk', '_laks', 'tunfisk', 'reker', '_kylling', '_kjøtt', 'storfe', '_svin', 'pølse', '_skinke', 'bacon', 'leverpostei', '_melk', 'yoghurt', '_skyr_', '_rømme', '_smør_', '_egg_', '_ris_', '_pasta_', 'spaghetti', '_sukker', '_saus', 'potet', 'tomat', 'agurk', 'gulrot', 'gulrøtter', '_løk_', '_salat', 'banan', '_eple', 'appelsin', 'sitron', 'jordbær', 'druer', 'vannmelon', 'nøtter', 'sjokolade', '_kjeks', 'chips', 'dessert', 'juice', '_brus_', '_cola_', 'cocktail', '_suppe', 'sandwich', 'smørbrød', 'pommes', 'kaffebar', '_kafé', '_kafe_', 'croissant', '_wienerbrød', 'vaffel', 'vafler', 'smoothie', 'havregryn', 'matkasse', '_wolt_', '_oda_', 'just eat', '_spar_', '_joker_', 'bunnpris', '_extra_', 'supermarked', 'narvesen', '7-eleven', 'mcdonald', '_kfc_', 'starbucks', 'espresso house', '_polet_', '_kantine'],
    home: ['husleie', '_leie_', 'strøm', 'internett', 'bredbånd', 'wifi', 'mobilabonnement', 'mobilregning', 'forsikring', 'møbler', '_ikea_', '_plante', 'potteplante', 'vaskemiddel', 'maling', 'fellesutgifter', 'kommunale', 'boliglån', '_lån_', 'renovasjon', 'renhold', 'vaskehjelp', 'oppvask', 'tøymykner', 'dopapir', 'toalettpapir', 'tørkepapir', 'lyspære', 'batteri', 'gardin', 'sengetøy', '_pute_', '_puter', '_dyne', 'håndkle', 'stekepanne', '_gryte', 'vannkoker', 'støvsuger', 'kjøleskap', 'vaskemaskin', 'verktøy', 'rørlegger', 'elektriker', 'håndverker', 'oppussing', '_jysk_', 'biltema', 'clas ohlson', 'europris', 'maxbo', 'obs bygg', 'telenor', '_telia_', '_ice_', 'blomster', 'hundemat', 'kattemat', 'dyrlege', 'veterinær'],
    travel: ['_buss', '_tog', 't-bane', 'trikk', 'bybanen', '_vy_', '_ruter_', 'månedskort', '_taxi', '_uber_', '_bolt_', 'bensin', 'drivstoff', 'lading', 'parkering', 'bompenger', '_fly', 'ferge', 'ferje', '_sykkel', 'sparkesykkel', '_voi_', '_ryde_', 'flytoget', 'flybuss', '_atb_', '_skyss_', '_diesel_', '_circle k_', '_esso_', '_shell_', 'bilvask', '_dekk', 'bilverksted', 'eu-kontroll', 'bilforsikring', 'parkeringsbot', '_bot_', 'fartsbot', '_hotell', 'airbnb', 'booking', 'flyplass', '_visum', 'norwegian', '_sas_', 'widerøe', 'ryanair', 'hurtigruten'],
    style: ['_klær', '_sko_', 'støvler', 'joggesko', 'kjole', 'skjørt', 'skjorte', 'bluse', 'genser', 'jakke', 'kåpe', 'frakk', 'bukse', 'jeans', 'strømper', 'sokker', '_veske', 'øredobber', '_caps', '_lue_', '_skjerf', 'hansker', 'votter', '_belte', 'solbriller', 'armbåndsur', 'smykke', '_ring_', 'armbånd', 'halskjede', '_dress_', 'shorts', 'hettegenser', 'undertøy', '_truse', '_bh_', 'strømpebukse', 'sandaler', 'tøfler', 'ryggsekk', 'lommebok', 'renseri', 'skredder', '_zara_', '_h&m_', 'cubus', 'dressmann', 'zalando', 'vinted', 'xxl_', '_bikbok_'],
    care: ['frisør', 'klipp', 'apotek', 'medisin', '_lege', 'tannlege', 'hudpleie', 'manikyr', 'negler', '_krem', 'sjampo', 'massasje', 'terapi', 'psykolog', 'treningssenter', '_yoga', 'pilates', '_spa_', 'tannkrem', 'tannbørste', 'tabletter', 'vitamin', 'sykehus', 'klinikk', 'fysio', 'kiropraktor', 'optiker', 'kontaktlinser', 'barber', 'fotpleie', 'voksing', 'hårfjerning', 'solarium', 'badstue', 'svømmehall', 'badeland', 'personlig trener', 'deodorant', '_såpe', 'dusjsåpe', '_bind_', 'tampong', 'barberhøv', 'barberblad', 'parfyme', 'sminke', 'leppestift', 'mascara', 'solkrem', '_vitus_', '_vita_', '_kicks_', '_sats_']
  },

  today: ['i dag', 'idag', 'i ettermiddag', 'i formiddag'],
  tonight: ['i kveld', 'ikveld', 'i natt'],
  tomorrow: ['i morgen', 'imorgen', 'i morra'],
  dayAfterTomorrow: ['i overmorgen', 'overmorgen'],
  partsOfDay: ['tidlig', ...PARTS, 'om morgenen', 'om formiddagen', 'om ettermiddagen', 'om kvelden'],

  weekdays: [withParts('søndag'), withParts('mandag'), withParts('tirsdag'), withParts('onsdag'), withParts('torsdag'), withParts('fredag'), withParts('lørdag')],
  weekdaysRepeated: [
    ['søndager', 'på søndager'],
    ['mandager', 'på mandager'],
    ['tirsdager', 'på tirsdager'],
    ['onsdager', 'på onsdager'],
    ['torsdager', 'på torsdager'],
    ['fredager', 'på fredager'],
    ['lørdager', 'på lørdager']
  ],
  weekdaysShort: [['søn', 'søn.'], ['man.'], ['tirs', 'tirs.', 'tir.'], ['ons', 'ons.'], ['tors', 'tors.', 'tor.'], ['fre', 'fre.'], ['lør', 'lør.']],
  beforeWeekday: ['på', 'nå på', 'neste', 'til', 'senest', 'innen', 'førstkommende'],
  every: ['hver'],

  months: [
    ['januar', 'jan', 'jan.'],
    ['februar', 'feb', 'feb.'],
    ['mars', 'mar', 'mar.'],
    ['april', 'apr', 'apr.'],
    ['mai'],
    ['juni', 'jun', 'jun.'],
    /** Not `jul`: that is Christmas. */
    ['juli'],
    ['august', 'aug', 'aug.'],
    ['september', 'sept', 'sept.', 'sep', 'sep.'],
    ['oktober', 'okt', 'okt.'],
    ['november', 'nov', 'nov.'],
    ['desember', 'des', 'des.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['den', 'til', 'til den', 'senest', 'senest den', 'innen', 'innen den', 'fra', 'fra den'],
  ordinals: ['.'],
  shortDates: false,
  slashDates: true,
  ofMonth: [],

  at: ['kl', 'kl.', 'klokka', 'klokken', 'fra kl.', 'etter kl.', 'ved'],
  clockWords: ['kl', 'kl.', 'klokka', 'klokken', 'fra kl.', 'etter kl.'],
  oclock: [],
  hourWords: [],
  halfTo: ['halv'],
  /** `Kveld 8`; and with them `19.30` is a time also without `kl.` */
  amBefore: ['tidlig', 'formiddag'],
  pmBefore: ['ettermiddag', 'kveld'],
  am: ['om morgenen', 'om formiddagen'],
  pm: ['om ettermiddagen', 'om kvelden'],
  noon: ['klokka tolv', 'klokken tolv', 'midt på dagen'],
  afterHour: ['med', 'på', 'i', 'hos', 'og', 'til', 'for', 'hjemme'],
  /** They may be gone with the day, `i morgen tidlig kl. 6`, and still say that it is not the evening. */
  morning: ['morgen tidlig', 'tidlig i morgen', 'formiddag', 'om morgenen', 'om formiddagen', ...WEEKDAYS.flatMap((day) => ['morgen', 'formiddag', 'tidlig'].flatMap((part) => [`${day} ${part}`, `${day}${part}`, `${day}s${part}`]))],
  evening: ['kveld', 'kvelden', 'ikveld', 'middag', 'kveldsmat', 'kino', 'film', 'filmkveld', 'spillkveld', 'konsert', 'teater', 'fest', 'vors', ...WEEKDAYS.flatMap((day) => [`${day}kveld`, `${day}skveld`])],

  birthday: ['bursdag', 'bursdagen', 'fødselsdag', 'fyller år', 'årsdag'],
  /** No `på` and `i`: a verb may end in them, `ringe på`. */
  looseEnd: ['kl', 'kl.', 'for', 'den', 'til'],
  beforeAccount: ['fra', 'med', 'på', 'via', 'min', 'mitt', 'mine', 'kontoen'],
  looseStart: [],
  beforeThing: ['for', 'på', 'til'],

  pictures: {
    japan: ['japan', 'kyoto', 'tokyo', 'osaka', 'fuji', 'nara', 'sapporo'],
    paris: ['paris', 'frankrike', 'lyon', 'provence', 'nice', 'disneyland'],
    london: ['london', 'england', 'storbritannia', 'skottland', 'edinburgh', 'irland', 'dublin'],
    italy: ['italia', 'roma', 'venezia', 'firenze', 'milano', 'napoli', 'sicilia', 'toscana', 'gardasjøen'],
    newyork: ['new york', 'usa', 'amerika', 'chicago', 'boston', 'miami', 'san francisco', 'singapore', 'dubai', 'storbyferie', 'berlin', 'københavn', 'stockholm'],
    africa: ['afrika', 'safari', 'kenya', 'tanzania', 'zanzibar', 'namibia', 'marokko', 'sør-afrika'],
    egypt: ['egypt', 'kairo', 'luxor', 'hurghada', 'petra', 'jordan'],
    greece: ['hellas', 'santorini', 'athen', 'kreta', 'rhodos', 'korfu', 'mykonos', 'lisboa', 'portugal', 'kypros'],
    beach: ['strand', 'havet', 'ferie', 'sommer', 'sørlandet', 'syden', 'kanariøyene', 'gran canaria', 'tenerife', 'mallorca', 'spania', 'barcelona', 'thailand', 'bali', 'maldivene', 'mexico', 'karibia', 'kroatia', 'surf', 'hvaler'],
    mountains: ['fjell', 'hytte', 'hyttetur', 'vandre', 'topptur', 'camping', 'telt', 'ski', 'påskeferie', 'snowboard', 'hemsedal', 'trysil', 'hafjell', 'jotunheimen', 'besseggen', 'preikestolen', 'lofoten', 'alpene', 'island', 'sveits', 'østerrike', 'nepal', 'canada'],
    balloons: ['reise', 'utflukt', 'tyrkia', 'istanbul', 'kappadokia'],
    birthday: ['bursdag', 'fødselsdag', 'fyller', 'årsdag'],
    wedding: ['bryllup', 'forlovelse', 'utdrikningslag', 'brud', 'bryllupsreise', 'vielse'],
    party: ['fest', 'nyttår', '17. mai', 'påske', 'sankthans', 'russ', 'julebord', 'festival', 'fyrverkeri', 'konfirmasjon'],
    christmas: ['jul', 'julaften', 'juleferie', 'lucia', 'advent', 'vinter', 'snø'],
    concert: ['konsert', 'teater', 'opera', 'ballett', 'musikal', 'forestilling', 'turné'],
    baby: ['baby', 'dåp', 'barnedåp', 'fødsel', 'termin', 'babyshower'],
    home: ['nytt hjem', 'flytting', 'flytte', 'innflytting', 'leilighet', 'nytt hus', 'oppussing', 'atelier'],
    study: ['eksamen', 'student', 'universitet', 'bachelor', 'master', 'vitnemål', 'skoleslutt'],
    race: ['løp', 'maraton', 'halvmaraton', 'birken', 'holmenkollstafetten', 'triatlon', 'konkurranse', 'turnering', 'kamp', 'stevne']
  },

  nameless: { plan: 'Noe fint', expense: 'Utgift', habit: 'Ny vane' },
  weekly: (name, weekday) => `${name}, hver ${WEEKDAYS[weekday]}`
};
