import type { Grammar } from '../grammar';

const WEEKDAYS = ['vasárnap', 'hétfőn', 'kedden', 'szerdán', 'csütörtökön', 'pénteken', 'szombaton'];

/** In a hurry people leave the accents out. */
const plain = (word: string): string => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, plain(word)]))];

export const grammar: Grammar = {
  note: ['jegyzet', 'jegyzet:', 'ötlet:', 'otlet:'],
  habit: typed('szokás', 'szokás:'),

  everyDay: ['minden nap', 'mindennap', 'naponta'],
  everyMorning: ['minden reggel', 'reggelente'],
  everyEvening: typed('minden este', 'esténként', 'minden éjjel'),

  spent: typed('fizettem', 'kifizettem', 'költöttem', 'elköltöttem'),
  money: { HUF: ['ft', 'huf', 'forint', 'forintot', 'forintért', 'ft-ért'], EUR: typed('euró', 'eurót', 'euróért'), GBP: ['font'], RON: ['lej'], other: typed('dollár', 'dollárért') },
  /** `5 ezer Ft` */
  scales: { ezer: 1000 },
  categories: {
    food: typed('kávé', '_tea_', '_teá', 'reggeli', 'ebéd', 'vacsora', 'brunch', 'bevásárl', 'élelmiszer', 'piac', 'pékség', 'kenyér', 'kifli', 'pogácsa', 'kakaós', 'csiga', '_süti', 'sütemény', '_torta', 'cukrász', 'fagyi', 'pizza', 'lángos', 'gyros', 'hambi', 'burger', 'sushi', 'étterem', 'menza', 'uzsonna', 'gyümölcs', 'zöldség', '_sör', '_bor_', 'fröccs', '_aldi_', '_lidl_', '_spar_', 'tesco', 'wolt', 'foodora', '_hal_', '_halat_', 'halfilé', 'lazac', 'tonhal', 'garnéla', '_csirke', '_hús', 'marhahús', 'sertés', 'darált', 'kolbász', 'virsli', 'sonka', 'szalonna', 'szalámi', '_sajt', '_tej_', '_tejet_', 'tejföl', 'tejszín', 'joghurt', 'túró', '_vaj_', '_vajat_', 'tojás', '_rizs', 'tészta', 'spagetti', '_liszt', '_cukor', 'szósz', 'krumpli', 'burgonya', 'paradicsom', 'uborka', 'répa_', 'sárgarépa', 'hagyma', 'saláta', 'banán', '_alma_', '_almát_', 'narancs', 'citrom', 'eper_', '_epret', 'dinnye', 'szőlő', '_dió', 'csokoládé', '_csoki', 'cukorka', 'keksz', 'chips', 'desszert', 'gyümölcslé', 'narancslé', 'üdítő', '_kóla_', 'ásványvíz', 'koktél', '_leves', 'gulyás', 'szendvics', 'hamburger', 'kebab', 'croissant', 'müzli', 'zabpehely', 'smoothie', 'hentes', '_büfé', 'falatozó', 'kávézó', '_penny_', '_auchan_', '_cba_', '_coop_', 'szupermarket', 'mcdonald', 'meki_', '_kfc_', 'starbucks', '_teát_', 'palacsinta', 'pálinka'),
    home: typed('lakbér', 'albérlet', 'villany', 'rezsi', 'közös költség', 'fűtés', 'gázszámla', 'vízszámla', 'internet', 'wifi', 'telefonszámla', 'bútor', 'ikea', '_növény', 'virágföld', 'mosószer', 'tisztítószer', 'festék', 'lakáshitel', '_mvm_', '_gáz_', 'közüzemi', 'szemétdíj', 'takarít', 'mosogató', 'öblítő', 'vécépapír', 'wc-papír', 'papírtörlő', 'villanykörte', 'izzó_', '_elem_', 'függöny', 'ágynemű', '_párna', '_takaró', 'törölköző', 'serpenyő', '_lábas', 'vízforraló', 'porszívó', 'hűtőszekrény', '_hűtő_', 'mosógép', 'szerszám', 'vízszerelő', 'villanyszerelő', 'felújítás', '_obi_', 'praktiker', '_jysk_', 'telekom', 'vodafone', '_yettel_', 'mobilszámla', 'kutyaeledel', 'kutyakaja', 'macskaeledel', 'macskakaja', 'állatorvos', '_virág_'),
    travel: typed('villamos', '_busz', '_metró', '_hév_', 'bérlet', '_vonat', '_máv_', '_bkk_', '_taxi', '_bolt_', 'benzin', 'tankol', 'parkol', 'autópálya', 'matrica', 'repülő', 'repjegy', 'trolibusz', '_volán', 'flixbus', 'blablacar', '_roller', 'bicikli', 'kerékpár', '_dízel', '_gázolaj', 'benzinkút', '_mol_', '_omv_', '_shell_', 'autómosó', '_gumi_', 'téli gumi', 'autószerelő', 'műszaki vizsga', 'kötelező biztosítás', '_casco_', '_bírság', '_hotel', 'szálloda', 'szállás', 'airbnb', 'booking', 'reptér', '_vízum', '_komp_', 'ryanair', 'wizz'),
    style: typed('_ruha', '_ruhá', 'cipő', 'csizma', 'szandál', '_póló', '_ing_', 'blúz', 'pulóver', 'kabát', 'dzseki', 'nadrág', 'farmer', 'szoknya', 'zokni', 'táska', 'fülbevaló', 'fürdőruha', 'papucs', 'alsónemű', 'melltartó', '_bugyi', 'harisnya', '_sapka', '_sál_', 'kesztyű', '_öv_', 'napszemüveg', '_karóra', '_gyűrű', 'karkötő', 'nyaklánc', 'ékszer', 'öltöny', 'rövidnadrág', 'pulcsi', 'leggings', 'hátizsák', 'pénztárca', 'tisztító_', 'varrónő', '_zara_', '_h&m_', 'sinsay', 'pepco', 'decathlon', 'deichmann', 'vinted'),
    care: typed('fodrász', 'hajvágás', 'patika', 'gyógyszer', '_orvos', 'fogorvos', 'doktor', 'kozmetik', 'manikűr', 'köröm', '_krém', 'sampon', 'masszázs', 'terápia', 'pszichológus', 'edzőterem', '_jóga', 'pilates', '_dm_', 'rossmann', 'fogkrém', 'fogkefe', 'vitamin', 'tabletta', 'kórház', 'klinika', '_vérvétel', 'gyógytorna', '_szemész', 'kontaktlencse', 'borbély', 'barber', 'pedikűr', 'gyanta', 'szolárium', '_spa_', 'szauna', 'uszoda', 'fürdőbelépő', 'személyi edző', 'dezodor', '_szappan', 'tusfürdő', '_betét_', 'tampon', 'borotva', 'parfüm', 'smink', 'rúzs_', 'szempillaspirál', 'naptej', '_müller_')
  },

  today: ['ma'],
  tonight: typed('ma este', 'ma éjjel'),
  tomorrow: ['holnap'],
  dayAfterTomorrow: typed('holnapután'),
  partsOfDay: typed('reggel', 'délelőtt', 'délután', 'este'),

  weekdays: [
    typed('vasárnap', 'vasárnapra'),
    typed('hétfő', 'hétfőn', 'hétfőre'),
    ['kedd', 'kedden', 'keddre'],
    typed('szerda', 'szerdán', 'szerdára'),
    typed('csütörtök', 'csütörtökön', 'csütörtökre'),
    typed('péntek', 'pénteken', 'péntekre'),
    ['szombat', 'szombaton', 'szombatra']
  ],
  weekdaysRepeated: [typed('vasárnaponként'), typed('hétfőnként'), typed('keddenként'), typed('szerdánként'), typed('csütörtökönként'), typed('péntekenként'), typed('szombatonként')],
  /** One letter is too little for a day; with its dot it is one. */
  weekdaysShort: [['v.', 'vas.'], ['h.'], ['k.'], ['sze', 'sze.'], ['cs.', 'csüt.', 'csut.'], ['p.', 'pén.', 'pen.'], ['szo', 'szo.']],
  beforeWeekday: typed('ezen a', 'most', 'következő'),
  nextWeek: typed('jövő', 'jövő hét'),
  every: ['minden'],

  months: [
    typed('január', 'jan', 'jan.'),
    typed('február', 'feb', 'feb.', 'febr.'),
    typed('március', 'márc', 'márc.', 'már.'),
    typed('április', 'ápr', 'ápr.'),
    typed('május', 'máj', 'máj.'),
    typed('június', 'jún', 'jún.'),
    typed('július', 'júl', 'júl.'),
    ['augusztus', 'aug', 'aug.'],
    ['szeptember', 'szept', 'szept.'],
    typed('október', 'okt', 'okt.'),
    ['november', 'nov', 'nov.'],
    ['december', 'dec', 'dec.']
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: true,
  beforeDate: [],
  ordinals: typed('.', '-án', '-én', '-ára', '-ére', '-ra', '-re', '-ig', '-áig', '-éig', '-i'),
  yearWord: ['.'],
  shortDates: 'month first',
  slashDates: 'month first',
  ofMonth: [],

  at: [],
  /** Not `óra`: `3 óra tanulás` is how long something takes. */
  oclock: typed('-kor', 'kor', '-ra', '-re', 'órakor', 'órára'),
  hourWords: [],
  minutesBefore: { negyed: -45, fél: -30, fel: -30, háromnegyed: -15, haromnegyed: -15 },
  halfTo: [],
  am: ['de.'],
  pm: ['du.'],
  amBefore: typed('reggel', 'délelőtt', 'hajnalban', 'hajnali', 'de.'),
  pmBefore: typed('délután', 'este', 'du.'),
  nightBefore: typed('éjjel', 'éjszaka'),
  /** `3-kor` is in the afternoon. */
  twelveHours: true,
  colonAsWritten: true,
  noon: typed('délben'),
  afterHour: [],
  evening: typed('este', 'esti', 'vacsora', 'mozi', 'film', 'filmest', 'koncert', 'színház', 'buli', 'sörözés', 'borozás'),

  birthday: typed('születésnap', 'születésnapja', 'szülinap', 'szülinapja', 'névnap', 'névnapja', 'évforduló'),
  looseEnd: ['a', 'az'],
  beforeAccount: ['a', 'az', 'saját'],
  afterAccount: ['val', 'vel', 'ról', 'ről', 'ból', 'ből', 'on', 'en', 'ön', 'n'],
  looseStart: [],
  beforeThing: [],

  pictures: {
    japan: typed('japán', 'kiotó', 'kyoto', 'tokió', 'oszaka', 'fudzsi', 'nara', 'szapporo'),
    paris: typed('párizs', 'franciaorsz', 'lyon', 'provence', 'disneyland'),
    london: typed('london', 'anglia', 'skócia', 'edinburgh', 'írorsz', 'dublin'),
    italy: typed('olaszorsz', 'róma', 'velence', 'firenze', 'milánó', 'nápoly', 'szicília', 'toszkána', 'bologna', 'garda'),
    newyork: typed('new york', 'amerika', 'usa', 'chicago', 'boston', 'miami', 'san francisco', 'szingapúr', 'dubaj', 'városnézés', 'bécs', 'prága', 'berlin'),
    africa: typed('afrika', 'szafari', 'kenya', 'tanzánia', 'zanzibár', 'marokkó', 'namíbia'),
    egypt: typed('egyiptom', 'kairó', 'luxor', 'hurghada', 'petra', 'jordánia'),
    greece: typed('görögorsz', 'szantorini', 'athén', 'kréta', 'korfu', 'zakynthos', 'rodosz', 'mykonos', 'portugália', 'lisszabon'),
    beach: typed('tenger', 'tengerpart', 'balaton', 'strand', 'nyaralás', 'horvát', 'sziget', 'óceán', 'nyár', 'szörf', 'bali', 'maldív', 'thaiföld', 'spanyol', 'barcelona', 'mallorca', 'ciprus', 'málta', 'bulgária', 'mexikó', 'karib'),
    mountains: typed('hegy', 'túra', 'mátra', 'bükk', 'tátra', 'erdély', 'alpok', 'kemping', 'sátor', 'sí', 'síelés', 'snowboard', 'ausztria', 'svájc', 'szlovénia', 'norvégia', 'izland', 'nepál', 'kanada'),
    balloons: typed('utazás', 'szabadság', 'kirándulás', 'vakáció', 'törökorsz', 'isztambul', 'kappadókia'),
    birthday: typed('születésnap', 'szülinap', 'névnap', 'évforduló'),
    wedding: typed('esküvő', 'lagzi', 'eljegyzés', 'nászút', 'menyasszony', 'lánybúcsú'),
    party: typed('buli', 'szilveszter', 'újév', 'húsvét', 'farsang', 'fesztivál', 'sziget fesztivál', 'tűzijáték', 'szalagavató', 'osztálytalálkozó'),
    christmas: typed('karácsony', 'mikulás', 'szenteste', 'advent', 'tél', 'hóesés'),
    concert: typed('koncert', 'színház', 'opera', 'balett', 'musical', 'előadás', 'turné'),
    baby: typed('baba', 'kisbaba', 'keresztelő', 'szülés'),
    home: typed('új otthon', 'költözés', 'lakás', 'lakásavató', 'felújítás', 'műterem'),
    study: typed('diploma', 'diplomaosztó', 'ballagás', 'érettségi', 'vizsga', 'egyetem', 'államvizsga', 'iskola'),
    race: typed('verseny', 'maraton', 'félmaraton', 'triatlon', 'futás', 'meccs', 'bajnokság')
  },

  nameless: { plan: 'Valami szép', expense: 'Kiadás', habit: 'Új szokás' },
  weekly: (name, weekday) => `${name}, minden ${WEEKDAYS[weekday]}`
};
