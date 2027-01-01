import type { Grammar } from '../grammar';

const WEEKDAYS = ['söndag', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag'];

const PARTS = ['morgon', 'förmiddag', 'eftermiddag', 'kväll', 'natt'];
/** `fredag`, `fredag kväll`, `fredagkväll`, `fredagskväll` */
const withParts = (name: string): string[] => [name, ...PARTS.flatMap((part) => [`${name} ${part}`, `${name}${part}`, `${name}s${part}`])];

export const grammar: Grammar = {
  note: ['anteckning', 'anteckning:', 'notera', 'notera:', 'idé:'],
  habit: ['vana', 'vana:'],

  everyDay: ['varje dag', 'varje dygn', 'dagligen'],
  everyMorning: ['varje morgon'],
  everyEvening: ['varje kväll'],

  spent: ['betalade', 'betalat', 'köpte', 'köpt'],
  /** `Kronor` are at home in several countries. */
  money: { SEK: ['sek'], NOK: ['nok'], DKK: ['dkk'], EUR: ['euro'], GBP: ['pund'], other: ['kr', 'kr.', 'kronor', 'krona', 'spänn', ':-', 'dollar'] },
  categories: {
    food: ['kaffe', '_fika', 'latte', '_te_', 'frukost', 'brunch', 'lunch', 'middag', '_mat_', 'matkass', 'mathandl', 'handla', 'livsmedel', '_ica_', '_coop_', 'willys', '_lidl_', 'hemköp', 'bageri', '_bröd', '_bulle', 'bullar', '_kaka', '_tårta', '_glass_', 'godis', 'pizza', 'sushi', 'kebab', 'burgare', 'restaurang', 'takeaway', 'hämtmat', 'foodora', '_öl_', '_vin_', 'systembolaget', '_ost_', 'frukt', 'dumplings', 'torghand', '_fisk', '_lax_', 'laxfilé', 'tonfisk', 'räkor', 'kyckling', '_kött', 'nötkött', '_fläsk', 'korv_', '_korv', '_skinka', 'bacon', 'leverpastej', '_mjölk', 'yoghurt', '_filmjölk', '_kvarg', 'grädde', '_smör_', '_ägg_', '_ris_', '_pasta_', 'spaghetti', '_mjöl_', '_socker', '_sås_', 'potatis', 'tomat', 'gurka_', 'gurkor', 'morot', 'morötter', '_lök', 'vitlök', 'sallad', 'banan', '_äpple', 'apelsin', 'citron', 'jordgubb', 'vindruvor', 'vattenmelon', 'nötter', 'choklad', '_kex', 'kakor', '_chips', 'efterrätt', 'dessert', 'juice', '_läsk', '_cola_', 'cocktail', '_soppa', 'smörgås', 'macka', 'pommes', 'hamburgare', 'tacos', 'croissant', 'semla', 'semlor', 'våffl', 'smoothie', 'havregryn', '_café', '_cafe_', '_kafé', '_matsal', 'city gross', 'pressbyrån', '7-eleven', '_wolt_', '_uber eats', '_mathem_', 'supermarket', 'mataffär', 'mcdonald', '_max_', 'burger king', 'starbucks', 'espresso house'],
    home: ['_hyra', 'hyran', '_el_', 'elräkning', 'elnät', 'bredband', 'internet', 'wifi', 'mobilräkning', 'mobilabonnemang', 'försäkring', 'möbler', '_ikea_', '_växt', 'krukväxt', 'tvättmedel', 'diskmedel', 'städ', '_färg_', 'bolån', 'avgift till föreningen', 'vattenräkning', 'fjärrvärme', 'sophämt', 'disktabletter', 'sköljmedel', 'toapapper', 'toalettpapper', 'hushållspapper', 'glödlamp', 'batterier', 'gardin', 'sängkläder', 'lakan', '_kudde', '_täcke', '_filt_', 'handduk', 'stekpanna', '_kastrull', '_gryta', 'vattenkokare', 'dammsugare', 'kylskåp', 'tvättmaskin', 'verktyg', 'rörmokare', 'elektriker', 'hantverkare', 'renover', '_jysk_', 'clas ohlson', 'biltema', '_rusta_', 'bauhaus', 'hornbach', 'vattenfall', '_telia_', 'telenor', 'comviq', 'blommor', 'hundmat', 'kattmat', 'veterinär'],
    travel: ['_buss', '_tåg', 'tunnelbana', 'spårvagn', 'pendeltåg', '_sl_', '_sj_', 'månadskort', 'biljett till', '_taxi', '_uber_', '_bolt_', 'bensin', '_tanka', 'laddning', 'parkering', '_flyg', 'färja', '_cykel', 'cykelverkstad', 'elsparkcykel', '_voi_', 'västtrafik', 'skånetrafiken', 'flixbus', 'flygbuss', 'arlanda express', '_diesel_', '_circle k_', '_preem_', '_okq8_', '_shell_', 'biltvätt', '_däck', 'bilverkstad', 'besiktning', 'bilförsäkring', 'trängselskatt', 'parkeringsbot', 'p-bot', '_böter', '_hotell', 'vandrarhem', 'airbnb', 'booking', 'flygplats', '_visum', 'norwegian', '_sas_', 'ryanair'],
    style: ['kläder', '_skor_', 'stövlar', 'sneakers', 'klänning', 'kjol', 'skjorta', 'blus', 'tröja', 'jacka', 'kappa', '_rock_', 'byxor', 'jeans', 'strumpor', 'sockor', '_väska', 'örhängen', 'sandaler', 'tofflor', 'underkläder', 'trosor', 'kalsonger', '_bh_', 'strumpbyxor', '_mössa', '_keps', '_halsduk', 'handskar', 'vantar', '_bälte', 'solglasögon', 'armbandsur', '_klocka_', '_ring_', 'armband', 'halsband', 'smycke', '_kostym', 'shorts', 'hoodie', 'munkjacka', '_tights', 'ryggsäck', '_plånbok', 'kemtvätt', 'skräddare', '_zara_', '_h&m_', 'kappahl', 'lindex', 'zalando', 'vinted', 'tradera', 'stadium_', 'uniqlo'],
    care: ['frisör', 'klippning', 'apotek', 'medicin', 'läkare', 'vårdcentral', 'tandläk', 'hudvård', 'manikyr', 'naglar', '_kräm', 'schampo', 'massage', 'terapi', 'psykolog', '_gym_', 'gymkort', '_yoga', 'pilates', '_spa_', 'tandkräm', 'tandborste', 'tabletter', 'vitamin', 'sjukhus', 'klinik', 'fysioterap', 'sjukgymnast', 'naprapat', 'optiker', 'linser_', 'barber', 'fotvård', 'vaxning', 'hårborttagning', 'solarium', 'bastu', 'simhall', 'badhus', 'personlig tränare', 'deodorant', '_tvål', 'duschtvål', 'duschgel', '_bindor', 'tamponger', 'rakhyvel', 'rakblad', 'parfym', 'smink', 'läppstift', 'mascara', 'solkräm', '_kicks_', '_lyko_', 'friskis', 'sephora', 'hårvård']
  },

  today: ['idag', 'i dag', 'i eftermiddag', 'idag på eftermiddagen'],
  tonight: ['ikväll', 'i kväll', 'inatt', 'i natt'],
  tomorrow: ['imorgon', 'i morgon', 'imorron', 'i morron'],
  dayAfterTomorrow: ['övermorgon', 'i övermorgon'],
  partsOfDay: ['bitti', ...PARTS, 'på morgonen', 'på förmiddagen', 'på eftermiddagen', 'på kvällen'],

  weekdays: [withParts('söndag'), withParts('måndag'), withParts('tisdag'), withParts('onsdag'), withParts('torsdag'), withParts('fredag'), withParts('lördag')],
  weekdaysRepeated: [
    ['söndagar', 'på söndagar'],
    ['måndagar', 'på måndagar'],
    ['tisdagar', 'på tisdagar'],
    ['onsdagar', 'på onsdagar'],
    ['torsdagar', 'på torsdagar'],
    ['fredagar', 'på fredagar'],
    ['lördagar', 'på lördagar']
  ],
  weekdaysShort: [['sön', 'sön.'], ['mån', 'mån.'], ['tis', 'tis.'], ['ons', 'ons.'], ['tors', 'tors.'], ['fre', 'fre.'], ['lör', 'lör.']],
  beforeWeekday: ['på', 'nu på', 'nästa', 'till', 'senast', 'senast på', 'innan'],
  every: ['varje'],

  months: [
    ['januari', 'jan', 'jan.'],
    ['februari', 'feb', 'feb.'],
    ['mars', 'mar', 'mar.'],
    ['april', 'apr', 'apr.'],
    ['maj'],
    ['juni', 'jun', 'jun.'],
    /** Not `jul`: that is Christmas. */
    ['juli'],
    ['augusti', 'aug', 'aug.'],
    ['september', 'sept', 'sept.', 'sep', 'sep.'],
    ['oktober', 'okt', 'okt.'],
    ['november', 'nov', 'nov.'],
    ['december', 'dec', 'dec.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['den', 'på', 'till', 'till den', 'senast', 'senast den', 'innan', 'innan den', 'från', 'från den'],
  ordinals: [':e', ':a', 'e', 'a'],
  shortDates: false,
  slashDates: true,
  ofMonth: [],

  at: ['kl', 'kl.', 'klockan', 'vid', 'från kl', 'från kl.', 'efter kl', 'efter kl.'],
  clockWords: ['kl', 'kl.', 'klockan', 'från kl', 'från kl.', 'efter kl', 'efter kl.'],
  oclock: [],
  hourWords: [],
  halfTo: ['halv'],
  /** `Kväll 8`; and with them `19.30` is a time also without `kl`. */
  amBefore: ['bitti', 'morgon', 'förmiddag'],
  pmBefore: ['eftermiddag', 'kväll'],
  am: ['på morgonen', 'på förmiddagen', 'f.m.', 'fm'],
  pm: ['på eftermiddagen', 'på kvällen', 'e.m.', 'em'],
  noon: ['mitt på dagen', 'klockan tolv', 'kl tolv'],
  afterHour: ['med', 'på', 'i', 'hos', 'och', 'till', 'för', 'hemma'],
  /** They may be gone with the day, `imorgon bitti kl 6`, and still say that it is not the evening. */
  morning: ['bitti', 'förmiddag', 'på morgonen', 'på förmiddagen', ...WEEKDAYS.flatMap((day) => ['morgon', 'förmiddag'].flatMap((part) => [`${day} ${part}`, `${day}${part}`, `${day}s${part}`]))],
  evening: ['kväll', 'kvällen', 'ikväll', 'middag', 'bio', 'film', 'filmkväll', 'konsert', 'teater', 'fest', 'after work', 'spelkväll', ...WEEKDAYS.flatMap((day) => [`${day}kväll`, `${day}skväll`])],

  birthday: ['födelsedag', 'fyller år', 'namnsdag', 'årsdag'],
  /** No `på` and `i`: a verb may end in them, `hälsa på`. */
  looseEnd: ['kl', 'kl.', 'för', 'den', 'till'],
  beforeAccount: ['från', 'med', 'på', 'via', 'mitt', 'min', 'mina', 'kontot'],
  looseStart: [],
  beforeThing: ['för', 'på', 'till'],

  pictures: {
    japan: ['japan', 'kyoto', 'tokyo', 'osaka', 'fuji', 'nara', 'sapporo'],
    paris: ['paris', 'frankrike', 'lyon', 'provence', 'nice', 'disneyland'],
    london: ['london', 'england', 'storbritannien', 'skottland', 'edinburgh', 'irland', 'dublin'],
    italy: ['italien', 'rom', 'venedig', 'florens', 'milano', 'neapel', 'sicilien', 'toscana', 'gardasjön'],
    newyork: ['new york', 'usa', 'amerika', 'chicago', 'boston', 'miami', 'san francisco', 'singapore', 'dubai', 'storstad', 'weekendresa', 'berlin', 'köpenhamn'],
    africa: ['afrika', 'safari', 'kenya', 'tanzania', 'zanzibar', 'namibia', 'marocko', 'sydafrika'],
    egypt: ['egypten', 'kairo', 'luxor', 'hurghada', 'petra', 'jordanien'],
    greece: ['grekland', 'santorini', 'aten', 'kreta', 'rhodos', 'korfu', 'mykonos', 'lissabon', 'portugal', 'cypern'],
    beach: ['strand', 'havet', 'semester', 'sommar', 'skärgård', 'gotland', 'öland', 'kanarieöarna', 'gran canaria', 'teneriffa', 'mallorca', 'spanien', 'barcelona', 'thailand', 'bali', 'maldiverna', 'mexiko', 'karibien', 'kroatien', 'surf', 'bada'],
    mountains: ['fjäll', 'berg', 'vandr', 'camping', 'tält', 'skid', 'sportlov', 'snowboard', 'åre', 'sälen', 'abisko', 'kebnekaise', 'lappland', 'alperna', 'norge', 'island', 'schweiz', 'österrike', 'nepal', 'kanada'],
    balloons: ['resa', 'utflykt', 'ledighet', 'turkiet', 'istanbul', 'kappadokien'],
    birthday: ['födelsedag', 'fyller', 'årsdag', 'namnsdag'],
    wedding: ['bröllop', 'förlovning', 'möhippa', 'brud', 'smekmånad', 'vigsel'],
    party: ['fest', 'kalas', 'nyår', 'midsommar', 'påsk', 'valborg', 'kräftskiva', 'festival', 'fyrverkeri', 'återträff'],
    christmas: ['jul', 'julafton', 'jullov', 'lucia', 'advent', 'vinter', 'snö'],
    concert: ['konsert', 'teater', 'opera', 'balett', 'musikal', 'föreställning', 'turné', 'spelning'],
    baby: ['bebis', 'dop', 'förlossning', 'babyshower'],
    home: ['nytt hem', 'flytt', 'inflyttning', 'lägenhet', 'nya huset', 'renovering', 'ateljé'],
    study: ['examen', 'student', 'studenten', 'tenta', 'universitet', 'högskoleprovet', 'skolavslutning'],
    race: ['lopp', 'maraton', 'göteborgsvarvet', 'vasaloppet', 'halvmara', 'triathlon', 'tävling', 'turnering', 'match', 'springa']
  },

  nameless: { plan: 'Något trevligt', expense: 'Utgift', habit: 'Ny vana' },
  weekly: (name, weekday) => `${name}, varje ${WEEKDAYS[weekday]}`
};
