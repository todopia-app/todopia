import type { Grammar } from '../grammar';

const EACH_WEEKDAY = ['co niedzielę', 'co poniedziałek', 'co wtorek', 'co środę', 'co czwartek', 'co piątek', 'co sobotę'];

const PLAIN: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
/** In a hurry people leave the tails off: `sroda`, `piatek`. */
const typed = (...words: string[]): string[] => [...new Set(words.flatMap((word) => [word, word.replace(/[ąćęłńóśźż]/g, (letter) => PLAIN[letter]!)]))];

export const grammar: Grammar = {
  note: ['notatka', 'notatka:', 'pomysł:', 'myśl:'],
  habit: ['nawyk', 'nawyk:'],

  everyDay: typed('codziennie', 'co dzień', 'każdego dnia'),
  everyMorning: typed('codziennie rano', 'co rano', 'każdego ranka'),
  everyEvening: typed('codziennie wieczorem', 'co wieczór', 'każdego wieczoru', 'każdego wieczora', 'co noc'),

  spent: typed('wydałam', 'wydałem', 'zapłaciłam', 'zapłaciłem'),
  /** „Korona” belongs to several countries: like dollars it says nothing about the currency. */
  money: {
    PLN: ['zł', 'zl', 'pln', 'złoty', 'złote', 'złotych', 'zlotych'],
    EUR: ['euro', 'eur'],
    GBP: ['funt', 'funty', 'funtów'],
    CHF: ['frank', 'franki', 'franków'],
    UAH: ['hrywna', 'hrywny', 'hrywien'],
    HUF: ['forinty', 'forintów'],
    TRY: ['liry', 'lir'],
    other: ['dolar', 'dolary', 'dolarów', 'korona', 'korony', 'koron', 'peso']
  },
  categories: {
    food: [
      '_kawa_',
      '_kawę_',
      '_kawy_',
      'kawiarni',
      'latte',
      'cappuccino',
      'matcha',
      'herbat',
      'śniadani',
      'obiad',
      'kolacj',
      'brunch',
      'lunch',
      'przekąsk',
      '_jedzenie_',
      'spożywcz',
      'zakupy',
      'chleb',
      '_bułk',
      'pieczyw',
      'piekarni',
      'pącz',
      'drożdżów',
      '_ciast',
      'pizz',
      'sushi',
      'pierog',
      'kebab',
      '_lody_',
      'owoc',
      'warzyw',
      '_targ_',
      'biedronk',
      '_lidl_',
      'żabk',
      'restaurac',
      'knajp',
      '_ryba_', '_rybę_', '_ryby_', 'łoso', 'tuńczyk', 'krewetk', 'kurczak', '_mięso', '_mięsa', 'wołowin', 'wieprzow', 'mielon', 'kiełbas', 'parówk', 'szynk', 'boczek', '_ser_', '_sera_', 'serek', '_mlek', 'jogurt', 'twaróg', 'śmietan', '_masło', '_jajk', '_jaja_', '_ryż', 'makaron', 'spaghetti', '_mąka', '_mąkę', '_cukier_', '_sos_', 'ziemniak', 'pomidor', 'ogórk', 'marchew', 'cebul', 'czosn', '_sałat', 'banan', 'jabłk', 'pomarańcz', 'cytryn', 'truskawk', 'arbuz', 'winogron', 'orzech', 'czekolad', 'cukierk', 'ciastk', 'chipsy', 'deser', '_sok_', '_soki_', 'napoje', '_cola_', 'woda mineralna', '_piwo_', '_piwa_', '_wino_', '_wina_', 'wódk', 'alkohol', 'koktajl', '_zupa_', '_zupę_', '_zupy_', 'kanapk', 'frytk', 'burger', 'naleśnik', 'schabow', 'drożdż', 'croissant', 'smoothie', 'kakao', 'owsian', 'płatki śniadaniowe', 'bar mleczny', 'stołówk', 'mięsny_', 'auchan', 'carrefour', 'kaufland', '_dino_', '_netto_', 'stokrotk', '_spar_', 'pyszne.pl', 'glovo', 'wolt', 'uber eats', 'bolt food', 'frisco', 'supermarket', 'mcdonald', '_kfc_', 'starbucks'
    ],
    home: ['czynsz', 'mieszkani', '_prąd_', '_gaz_', 'za wodę', 'ogrzewani', 'rachunek', 'internet', 'za telefon', 'abonament', 'mebl', 'ikea', 'remont', 'roślin', '_kwiaty_', 'kredyt', '_woda_', '_wodę_', 'śmieci', 'sprzątani', 'proszek do prania', 'płyn do naczyń', 'płyn do płukania', 'papier toaletowy', 'ręcznik', 'żarówk', '_baterie_', 'zasłon', 'firank', 'pościel', 'poduszk', '_kołdr', '_koc_', 'patelni', '_garnek', '_garnki', 'czajnik', 'odkurzacz', 'lodówk', 'pralk', 'narzędzi', 'hydraulik', 'elektryk', '_farba_', '_farbę_', '_farby_', 'castorama', 'leroy merlin', '_obi_', '_jysk_', '_play_', 't-mobile', 'karma dla', '_karma_', '_karmę_', 'żwirek', 'weterynarz', 'kwiaciarni', 'środki czystości'],
    travel: ['tramwaj', 'autobus', '_bus_', 'metro', 'pociąg', '_pkp_', 'taksówk', 'taxi', '_uber_', '_bolt_', 'paliwo', 'benzyn', 'tankowani', 'parking', 'bilet miesięczny', 'samolot', '_lot_', '_mpk_', '_ztm_', 'jakdojade', 'trolejbus', 'intercity', 'flixbus', 'blablacar', '_freenow_', 'hulajnog', '_rower', 'diesel', 'olej napędowy', '_orlen_', '_shell_', '_bp_', 'myjni', '_opony', '_opon_', 'warsztat', 'mechanik', 'przegląd samochodu', 'przegląd auta', '_oc_', 'ubezpieczenie auta', 'mandat', 'autostrad', 'winiet', 'hotel', 'nocleg', 'airbnb', 'booking', 'lotnisk', '_wiza_', '_wizę_', '_prom_', 'ryanair', 'wizz', 'bilet na'],
    style: ['ubrani', '_buty_', 'kozaki', 'trampki', 'sneakers', 'sukienk', 'spódnic', 'spodnie', 'jeans', 'dżins', 'kurtk', 'płaszcz', 'sweter', 'bluz', 'koszul', 'skarpet', 'torebk', 'sandał', 'klapki', 'kapcie', 'bielizn', '_majtk', 'biustonosz', '_stanik', 'rajstop', '_czapk', '_szalik', 'rękawiczk', '_pasek', 'okulary przeciwsłoneczne', 'zegarek', 'kolczyk', 'pierścion', 'bransolet', 'naszyjnik', 'biżuteri', 'garnitur', '_szorty', 'spodenk', 'legginsy', 'plecak', 'portfel', 'pralni', 'krawcow', 'krawiec', '_zara_', '_h&m_', 'reserved', '_ccc_', 'zalando', 'vinted', 'sinsay', 'pepco', 'deichmann', 'decathlon'],
    care: ['fryzjer', 'aptek', '_leki_', 'lekarz', 'dentyst', 'stomatolog', 'kosmety', 'paznokci', 'manicure', '_krem_', 'szampon', 'rossmann', 'masaż', 'terapi', 'siłowni', 'fitness', '_joga_', '_jogę_', 'karnet', 'pasta do zębów', 'pastę do zębów', 'szczoteczk', '_tabletki', 'witamin', 'szpital', 'klinik', 'przychodni', 'badani', 'fizjoterap', 'psycholog', 'okulist', 'soczewk', 'optyk', 'barber', 'pedicure', 'depilacj', 'wosk_', 'solarium', '_spa_', 'saun', '_basen', 'trener', 'pilates', 'dezodorant', '_mydło', 'żel pod prysznic', 'podpask', 'tampon', 'maszynk', 'żyletk', 'perfum', 'makijaż', 'szminka', 'szminkę', 'tusz do rzęs', 'krem z filtrem', '_hebe_', 'super-pharm', 'sephora', 'notino']
  },

  today: typed('dziś', 'dzisiaj', 'na dziś', 'na dzisiaj'),
  tonight: typed('dziś wieczorem', 'dzisiaj wieczorem'),
  tomorrow: ['jutro', 'na jutro'],
  dayAfterTomorrow: ['pojutrze', 'na pojutrze'],
  partsOfDay: typed('rano', 'przed południem', 'po południu', 'wieczorem', 'w nocy'),

  weekdays: [
    typed('niedziela', 'niedzielę', 'niedzieli'),
    typed('poniedziałek', 'poniedziałku'),
    ['wtorek', 'wtorku'],
    typed('środa', 'środę'),
    ['czwartek', 'czwartku'],
    typed('piątek', 'piątku'),
    typed('sobota', 'sobotę')
  ],
  /** „Środy” is also a genitive, „do środy”, but far more often it is every week: „joga w środy”. */
  weekdaysRepeated: [['niedziele'], typed('poniedziałki'), ['wtorki'], typed('środy'), ['czwartki'], typed('piątki'), ['soboty']],
  weekdaysShort: [['nd', 'nd.', 'ndz', 'niedz', 'niedz.'], ['pn', 'pn.', 'pon', 'pon.'], ['wt', 'wt.'], ['śr', 'śr.', 'sr'], ['czw', 'czw.', 'cz'], ['pt', 'pt.'], ['sob', 'sob.', 'sb', 'so']],
  beforeWeekday: typed(
    'w',
    'we',
    'na',
    'do',
    'od',
    'w tę',
    'w tą',
    'w ten',
    'w następną',
    'w następny',
    'w przyszłą',
    'w przyszły',
    'w najbliższą',
    'w najbliższy',
    'na przyszłą',
    'na przyszły'
  ),
  every: typed('co', 'każdy', 'każdą', 'w każdy', 'w każdą'),

  months: [
    typed('stycznia', 'styczeń', 'sty'),
    ['lutego', 'luty', 'lut'],
    ['marca', 'marzec', 'mar'],
    typed('kwietnia', 'kwiecień', 'kwi'),
    ['maja', 'maj'],
    ['czerwca', 'czerwiec', 'cze'],
    ['lipca', 'lipiec', 'lip'],
    typed('sierpnia', 'sierpień', 'sie'),
    typed('września', 'wrzesień', 'wrz'),
    typed('października', 'październik', 'paź'),
    ['listopada', 'listopad', 'lis'],
    typed('grudnia', 'grudzień', 'gru')
  ],
  monthsWithAnotherMeaning: [],
  monthFirst: false,
  beforeDate: ['na', 'do', 'od'],
  ordinals: ['.', '-go', 'go'],
  shortDates: true,
  ofMonth: [],

  at: ['o', 'od', 'około', 'o godz.', 'o godzinie', 'godz.', 'godzina', 'na godzinę', 'na godz.'],
  oclock: [],
  hourWords: [],
  halfTo: typed('wpół do', 'w pół do'),
  am: ['rano', 'nad ranem', 'w nocy'],
  pm: typed('wieczorem', 'po południu', 'popołudniu'),
  noon: typed('w południe', 'południe'),
  afterHour: ['z', 'ze', 'w', 'we', 'na', 'u', 'do', 'i', 'przy', 'online'],
  evening: ['wieczór', 'wieczorem', 'kolacja', 'kino', 'film', 'teatr', 'spektakl', 'opera', 'balet', 'koncert', 'impreza', 'domówka', 'wino', 'piwo', 'drinki', 'randka'],

  birthday: ['urodziny', 'imieniny'],
  looseEnd: ['o', 'od', 'na', 'do', 'za', 'w', 'we', 'z', 'i'],
  beforeAccount: ['z', 'ze', 'na', 'w', 'przez', 'mojej', 'moja', 'mojego', 'moje', 'konta'],
  /** None: „do banku”, „na zakupy” and „w góry” begin with one for a reason. */
  looseStart: [],
  beforeThing: ['na', 'za'],

  pictures: {
    japan: ['kioto', 'tokio', 'osaka', 'japoni', 'fudżi', 'fuji'],
    paris: ['paryż', 'francj', 'prowansj', 'lyon', 'lion'],
    london: ['londyn', 'angli', 'brytani', 'szkocj', 'irlandi', 'edynburg'],
    italy: ['rzym', 'włoch', 'włosz', 'wenecj', 'florencj', 'mediolan', 'neapol', 'sycyli', 'toskani', 'bergamo'],
    newyork: ['nowy jork', 'nowego jorku', 'usa', 'ameryk', 'chicago', 'dubaj', 'singapur', 'city break'],
    africa: ['afryk', 'safari', 'kenia', 'kenii', 'tanzani', 'zanzibar', 'marok'],
    egypt: ['egipt', 'kair', 'hurghad', 'sharm', 'jordani'],
    greece: ['grecj', 'santorini', 'ateny', 'aten', 'kreta', 'kretę', 'korfu', 'rodos', 'cypr', 'portugali', 'lizbon'],
    beach: ['plaż', 'morze', 'morzem', 'bałtyk', 'ocean', 'wyspa', 'wyspy', 'sopot', 'mazury', 'chorwacj', 'hiszpani', 'barcelon', 'malta', 'albani', 'bułgari', 'bali', 'malediw', 'tajlandi', 'phuket', 'wakacje', 'urlop', 'lato'],
    mountains: ['góry', 'gór', 'górach', 'tatry', 'tatrach', 'zakopan', 'bieszczad', 'karkonosz', 'alpy', 'alpach', 'narty', 'nart', 'snowboard', 'biwak', 'pod namiot', 'szwajcari', 'norwegi', 'islandi', 'austri', 'nepal', 'kanad', 'dolomit'],
    balloons: ['podróż', 'wycieczk', 'wyjazd', 'turcj', 'kapadocj', 'stambuł', 'gruzj', 'ferie', 'majówk', 'kraków', 'gdańsk', 'wrocław', 'praga', 'wiedeń'],
    birthday: ['urodzin', 'imienin', 'rocznic'],
    wedding: ['ślub', 'wesele', 'zaręczyn', 'miodowy', 'panieńsk', 'panna młoda'],
    party: ['impreza', 'sylwest', 'rok', 'świętowani', 'festiwal', 'festyn', 'karnawał', 'fajerwerk', 'zjazd'],
    christmas: ['święta', 'boże narodzenie', 'wigili', 'mikołaj', 'zima', 'choink', 'śnieg'],
    concert: ['koncert', 'teatr', 'opera', 'operę', 'balet', 'musical', 'spektakl'],
    baby: ['dziecko', 'dzidziuś', 'maluch', 'poród', 'narodziny', 'chrzest', 'chrzciny', 'baby'],
    home: ['dom', 'domu', 'mieszkani', 'przeprowadzk', 'parapetówk', 'remont', 'pracowni', 'kawalerk'],
    study: ['dyplom', 'egzamin', 'matur', 'obrona', 'absolutori', 'studia', 'studiów', 'szkoł', 'licencjat', 'magist', 'sesja'],
    race: ['maraton', 'triathlon', 'zawody', 'mecz', 'turniej', 'wyścig', 'runmageddon']
  },

  nameless: { plan: 'Coś miłego', expense: 'Wydatek', habit: 'Nowy nawyk' },
  weekly: (name, weekday) => `${name}, ${EACH_WEEKDAY[weekday]}`
};
