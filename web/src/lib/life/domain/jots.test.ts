import { describe, expect, it } from 'vitest';
import { randomLists } from '../../../../test/random-texts';
import { withoutWords, type Grammar } from '../words/grammar';
import { readJotsIn, type Jot } from './jots';

/** Wednesday 30 December 2026, ten in the morning. */
const now = new Date(2026, 11, 30, 10);
const nameless = { plan: 'Etwas Schönes', expense: 'Ausgabe', habit: 'Neue Gewohnheit' };
const reader = (grammar: Grammar) => (text: string) => {
  const jots = readJotsIn(grammar, text, now);
  expect(jots).toHaveLength(1);
  return jots[0]!;
};

/** Just enough of two languages to show that the table fits them. They are not translations. */
const GERMAN_DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const german: Grammar = {
  ...withoutWords(nameless),
  note: ['notiz:'],
  everyDay: ['jeden tag', 'täglich'],
  everyMorning: ['jeden morgen'],
  spent: ['für'],
  money: { EUR: ['euro'] },
  categories: { food: ['kaffee', 'bäcker'], home: ['miete'], travel: [], style: [], care: [] },
  today: ['heute'],
  tomorrow: ['morgen'],
  partsOfDay: ['früh', 'abend'],
  weekdays: [['sonntag'], ['montag'], ['dienstag'], ['mittwoch'], ['donnerstag'], ['freitag'], ['samstag', 'sonnabend']],
  weekdaysRepeated: [['sonntags'], ['montags'], ['dienstags'], ['mittwochs'], ['donnerstags'], ['freitags'], ['samstags']],
  weekdaysShort: [['so'], ['mo'], ['di'], ['mi'], ['do'], ['fr'], ['sa']],
  beforeWeekday: ['am', 'nächsten'],
  every: ['jeden'],
  months: [['januar', 'jan'], ['februar', 'feb'], ['märz'], ['april'], ['mai'], ['juni'], ['juli'], ['august'], ['september'], ['oktober'], ['november'], ['dezember']],
  beforeDate: ['am'],
  ordinals: ['.'],
  at: ['um'],
  oclock: ['uhr'],
  birthday: ['geburtstag'],
  looseEnd: ['am', 'um', 'für'],
  looseStart: ['am', 'um', 'für'],
  weekly: (name, weekday) => `${name}, jeden ${GERMAN_DAYS[weekday]}`
};
const russian: Grammar = {
  ...withoutWords({ plan: 'Что-то хорошее', expense: 'Трата', habit: 'Новая привычка' }),
  everyDay: ['каждый день'],
  today: ['сегодня'],
  tomorrow: ['завтра'],
  partsOfDay: ['утром', 'вечером'],
  weekdays: [['воскресенье'], ['понедельник'], ['вторник'], ['среда', 'среду'], ['четверг'], ['пятница', 'пятницу'], ['суббота', 'субботу']],
  weekdaysRepeated: [['по воскресеньям'], ['по понедельникам'], ['по вторникам'], ['по средам'], ['по четвергам'], ['по пятницам'], ['по субботам']],
  beforeWeekday: ['в', 'во'],
  months: [['января'], ['февраля'], ['марта'], ['апреля'], ['мая'], ['июня'], ['июля'], ['августа'], ['сентября'], ['октября'], ['ноября'], ['декабря']],
  at: ['в'],
  looseEnd: ['в', 'на']
};

describe('the table fits other languages', () => {
  it.each<[string, Jot]>([
    ['Zahnarzt am 3. Februar um 9 Uhr', { kind: 'event', title: 'Zahnarzt', date: '2027-02-03', start: 9 }],
    ['schwimmen morgen früh 7:30', { kind: 'event', title: 'Schwimmen', date: '2026-12-31', start: 7.5 }],
    ['Yoga montags um 19', { kind: 'event', title: 'Yoga, jeden Montag', date: '2027-01-04', start: 19 }],
    ['jeden Freitag Pizza', { kind: 'event', title: 'Pizza, jeden Freitag', date: '2027-01-01' }],
    ['Oma anrufen am Sa', { kind: 'event', title: 'Oma anrufen', date: '2027-01-02' }],
    ['Bäcker 4,50 €', { kind: 'expense', title: 'Bäcker', amount: 4.5, category: 'food', currency: 'EUR' }],
    ['12 Euro Miete', { kind: 'expense', title: 'Miete', amount: 12, category: 'home', currency: 'EUR' }],
    ['zehn Seiten jeden Tag', { kind: 'habit', title: 'Zehn Seiten' }],
    ['jeden Morgen dehnen', { kind: 'habit', title: 'Dehnen', when: 'Morning' }],
    ['Notiz: Fensterplatz', { kind: 'note', title: 'Fensterplatz' }],
    ['Annas Geburtstag heute', { kind: 'event', title: 'Annas Geburtstag', date: '2026-12-30' }],
    ['Übermorgen planen', { kind: 'task', title: 'Übermorgen planen' }],
    ['morgen', { kind: 'event', title: 'Etwas Schönes', date: '2026-12-31' }]
  ])('German: %s', (text, jot) => expect(reader(german)(text)).toEqual(jot));

  it.each<[string, Jot]>([
    ['врач завтра в 15:00', { kind: 'event', title: 'Врач', date: '2026-12-31', start: 15 }],
    ['кино в пятницу в 19', { kind: 'event', title: 'Кино', date: '2027-01-01', start: 19 }],
    ['отпуск 5 июня 2028', { kind: 'event', title: 'Отпуск', date: '2028-06-05' }],
    ['гулять каждый день', { kind: 'habit', title: 'Гулять' }],
    ['послезавтра позвонить', { kind: 'task', title: 'Послезавтра позвонить' }]
  ])('Russian: %s', (text, jot) => expect(reader(russian)(text)).toEqual(jot));
});

describe('what a table can say beyond the English one', () => {
  const plain = withoutWords(nameless);
  const dutch = reader({ ...plain, at: ['om'], halfTo: ['half'], evening: ['bioscoop'] });
  const polish = reader({ ...plain, today: ['dziś'], dayAfterTomorrow: ['pojutrze'], at: ['o'], hourWords: ['godz'], pm: ['wieczorem'], am: ['rano'], shortDates: true, beforeThing: ['na'], money: { PLN: ['zł'] } });

  it.each<[string, Jot]>([
    ['yoga om half 8', { kind: 'event', title: 'Yoga', date: '2026-12-30', start: 7.5 }],
    ['half 1 lunch', { kind: 'event', title: 'Lunch', date: '2026-12-30', start: 12.5 }],
    ['bioscoop om half 8', { kind: 'event', title: 'Bioscoop', date: '2026-12-30', start: 19.5 }],
    ['half brood', { kind: 'task', title: 'Half brood' }]
  ])('half past by the coming hour: %s', (text, jot) => expect(dutch(text)).toEqual(jot));

  it.each<[string, Jot]>([
    ['dentysta pojutrze', { kind: 'event', title: 'Dentysta', date: '2027-01-01' }],
    ['dentysta 03.02', { kind: 'event', title: 'Dentysta', date: '2027-02-03' }],
    ['pociąg o 19.10', { kind: 'event', title: 'Pociąg', date: '2026-12-30', start: 19 + 1 / 6 }],
    ['wersja 3.2', { kind: 'task', title: 'Wersja 3.2' }],
    ['o 3 godz joga', { kind: 'event', title: 'Joga', date: '2026-12-30', start: 15 }],
    ['joga 3 godz', { kind: 'task', title: 'Joga 3 godz' }],
    ['o 7 joga', { kind: 'event', title: 'Joga', date: '2026-12-30', start: 7 }],
    ['joga o 19', { kind: 'event', title: 'Joga', date: '2026-12-30', start: 19 }],
    ['1 200 zł na czynsz', { kind: 'expense', title: 'Czynsz', amount: 1200, category: 'fun', currency: 'PLN' }],
    ['12 345,50 zł', { kind: 'expense', title: 'Ausgabe', amount: 12345.5, category: 'fun', currency: 'PLN' }]
  ])('%s', (text, jot) => expect(polish(text)).toEqual(jot));

  it.each<[string, Jot]>([
    ['fogorvos 02.03.', { kind: 'event', title: 'Fogorvos', date: '2027-02-03' }],
    ['fogorvos 2028.02.03.', { kind: 'event', title: 'Fogorvos', date: '2028-02-03' }],
    ['fogorvos 12. 31.', { kind: 'event', title: 'Fogorvos', date: '2026-12-31' }],
    ['fogorvos 31.12.', { kind: 'task', title: 'Fogorvos 31.12.' }],
    ['verzió 3.2', { kind: 'task', title: 'Verzió 3.2' }]
  ])('the month first, with dots: %s', (text, jot) => expect(reader({ ...plain, shortDates: 'month first' })(text)).toEqual(jot));

  it.each<[string, Jot]>([
    ['kl 7 yoga', { kind: 'event', title: 'Yoga', date: '2026-12-30', start: 7 }],
    ['simma kl 7 hos Teo', { kind: 'event', title: 'Simma hos Teo', date: '2026-12-30', start: 7 }],
    ['simma kl 7.30 hos Teo', { kind: 'event', title: 'Simma hos Teo', date: '2026-12-30', start: 7.5 }],
    ['simma vid 7 hos Teo', { kind: 'task', title: 'Simma vid 7 hos Teo' }],
    ['simma imorgon bitti kl 6', { kind: 'event', title: 'Simma', date: '2026-12-31', start: 6 }],
    ['simma imorgon kl 6', { kind: 'event', title: 'Simma', date: '2026-12-31', start: 18 }],
    ['bio imorgon kl 8', { kind: 'event', title: 'Bio', date: '2026-12-31', start: 20 }],
    ['bio imorgon bitti kl 8', { kind: 'event', title: 'Bio', date: '2026-12-31', start: 8 }]
  ])('words of the clock and of the morning: %s', (text, jot) => {
    const swedish = reader({ ...plain, tomorrow: ['imorgon'], partsOfDay: ['bitti'], at: ['kl', 'vid'], clockWords: ['kl'], am: ['fm'], morning: ['bitti'], evening: ['bio'] });
    expect(swedish(text)).toEqual(jot);
  });

  it('knows the signs of money', () => {
    expect(reader(plain)('czynsz 200 ₽')).toMatchObject({ amount: 200, currency: 'RUB' });
    expect(reader(plain)('₴90 kawa')).toMatchObject({ amount: 90, currency: 'UAH' });
    expect(reader(plain)('AED 15 kawa')).toEqual({ kind: 'expense', title: 'Kawa', amount: 15, category: 'fun', currency: 'AED' });
    expect(reader(plain)('kawa 15 aed')).toMatchObject({ amount: 15, currency: 'AED' });
    expect(['café R$ 4,50', 'café R$4,50', 'café 4,50 R$'].map((text) => reader(plain)(text))).toEqual(Array(3).fill({ kind: 'expense', title: 'Café', amount: 4.5, category: 'fun', currency: 'BRL' }));
    expect(reader(plain)('café S/ 4.50')).toMatchObject({ title: 'Café', amount: 4.5, currency: 'PEN' });
    expect(reader(plain)('US$ 12 café')).toMatchObject({ title: 'Café', amount: 12, currency: 'USD' });
    expect(reader(plain)('try 3 recipes')).toMatchObject({ kind: 'task' });
  });
  it('a dot before three digits is one of the thousands', () => {
    expect(reader(plain)('czynsz 1.200 €')).toMatchObject({ amount: 1200 });
    expect(reader(plain)('czynsz 1.200,50 €')).toMatchObject({ amount: 1200.5 });
    expect(reader(plain)("Miete CHF 1'200")).toMatchObject({ title: 'Miete', amount: 1200 });
    expect(reader(plain)('Miete CHF 1’200.50')).toMatchObject({ title: 'Miete', amount: 1200.5 });
    expect(reader(plain)('rent $1\u00a0200')).toMatchObject({ title: 'Rent', amount: 1200 });
    expect(reader(plain)('$3 200 g cheese')).toMatchObject({ title: '200 g cheese', amount: 3 });
  });
  it('a piece between two lines is a word of its own', () => {
    const german = reader({ ...plain, categories: { food: ['_eis_'], home: [], travel: ['_bahn'], style: [], care: [] } });
    expect(['Eis 4 €', 'Reis 4 €', 'Bahnticket 4 €', 'Autobahn 4 €'].map((text) => german(text))).toMatchObject([{ category: 'food' }, { category: 'fun' }, { category: 'travel' }, { category: 'fun' }]);
  });
});

describe('what Spanish, French and Italian say their own way', () => {
  const plain = withoutWords(nameless);
  const spanish = reader({
    ...plain,
    tomorrow: ['mañana'],
    notTomorrowAfter: ['la'],
    weekdays: [['domingo'], ['lunes', 'lunes por la mañana'], ['martes'], ['miércoles'], ['jueves'], ['viernes'], ['sábado']],
    beforeWeekday: ['el'],
    months: [['enero'], ['febrero'], ['marzo'], ['abril'], ['mayo'], ['junio'], ['julio'], ['agosto'], ['septiembre'], ['octubre'], ['noviembre'], ['diciembre']],
    beforeDate: ['el'],
    ofMonth: ['de'],
    slashDates: true,
    at: ['a las'],
    hourWords: ['horas'],
    pastHour: { 'y media': 30, 'y cuarto': 15, 'menos cuarto': -15 },
    am: ['de la mañana'],
    pm: ['de la tarde'],
    evening: ['cena']
  });
  const french = reader({ ...plain, tomorrow: ['demain'], at: ['à', 'jusqu’à'], hourMark: ['h'], hourWords: ['heures'], pastHour: { 'et demie': 30 }, evening: ['dîner'], am: ['du matin'], pm: ['du soir'], noon: ['midi'], beforeThing: ['d’'] });
  const italian = reader({ ...plain, months: [['gennaio'], ['febbraio'], ['marzo'], ['aprile'], ['maggio'], ['giugno'], ['luglio'], ['agosto'], ['settembre'], ['ottobre'], ['novembre'], ['dicembre']], beforeDate: ['l’', 'il'], at: ['alle', 'all’'] });

  it.each<[string, Jot]>([
    ['correr a las 7 de la mañana', { kind: 'event', title: 'Correr', date: '2026-12-30', start: 7 }],
    ['correr mañana a las 7 de la mañana', { kind: 'event', title: 'Correr', date: '2026-12-31', start: 7 }],
    ['yoga el lunes por la mañana', { kind: 'event', title: 'Yoga', date: '2027-01-04' }],
    ['yoga el martes a las 9 de la mañana', { kind: 'event', title: 'Yoga', date: '2027-01-05', start: 9 }],
    ['regar por la mañana', { kind: 'task', title: 'Regar por la mañana' }]
  ])('the word for tomorrow is also the morning: %s', (text, jot) => expect(spanish(text)).toEqual(jot));

  it.each<[string, Jot]>([
    ['yoga a las 7 y media', { kind: 'event', title: 'Yoga', date: '2026-12-30', start: 7.5 }],
    ['a las 7 y media yoga', { kind: 'event', title: 'Yoga', date: '2026-12-30', start: 7.5 }],
    ['cena a las 8 y cuarto', { kind: 'event', title: 'Cena', date: '2026-12-30', start: 20.25 }],
    ['cita a las 11 menos cuarto', { kind: 'event', title: 'Cita', date: '2026-12-30', start: 10.75 }],
    ['cita a las 5 y media de la tarde', { kind: 'event', title: 'Cita', date: '2026-12-30', start: 17.5 }],
    ['caminar 2 horas y media', { kind: 'task', title: 'Caminar 2 horas y media' }]
  ])('minutes said behind the hour: %s', (text, jot) => expect(spanish(text)).toEqual(jot));

  it.each<[string, Jot]>([
    ['cita 3/2', { kind: 'event', title: 'Cita', date: '2027-02-03' }],
    ['cita el 3/2 a las 9', { kind: 'event', title: 'Cita', date: '2027-02-03', start: 9 }],
    ['cita 3/2/28', { kind: 'event', title: 'Cita', date: '2028-02-03' }],
    ['cita 03/02/2028', { kind: 'event', title: 'Cita', date: '2028-02-03' }],
    ['cita 1/2', { kind: 'event', title: 'Cita', date: '2027-02-01' }],
    ['el 1/2 cita', { kind: 'event', title: 'Cita', date: '2027-02-01' }],
    ['1/2 kilo de queso', { kind: 'task', title: '1/2 kilo de queso' }],
    ['luz 50/50', { kind: 'task', title: 'Luz 50/50' }],
    ['cita el 3 de febrero de 2028', { kind: 'event', title: 'Cita', date: '2028-02-03' }],
    ['cita el 3 de febrero', { kind: 'event', title: 'Cita', date: '2027-02-03' }]
  ])('dates: %s', (text, jot) => expect(spanish(text)).toEqual(jot));

  it.each<[string, Jot]>([
    ['yoga demain 19h30', { kind: 'event', title: 'Yoga', date: '2026-12-31', start: 19.5 }],
    ['yoga demain à 7h', { kind: 'event', title: 'Yoga', date: '2026-12-31', start: 7 }],
    ['dentiste 15 h', { kind: 'event', title: 'Dentiste', date: '2026-12-30', start: 15 }],
    ['dîner à 8h30', { kind: 'event', title: 'Dîner', date: '2026-12-30', start: 20.5 }],
    ['train à 1h05', { kind: 'event', title: 'Train', date: '2026-12-30', start: 1 + 1 / 12 }],
    ['yoga à 7 heures et demie', { kind: 'event', title: 'Yoga', date: '2026-12-30', start: 7.5 }],
    ['yoga à 7h et demie', { kind: 'event', title: 'Yoga', date: '2026-12-30', start: 7.5 }],
    ['train 8h30 du soir', { kind: 'event', title: 'Train', date: '2026-12-30', start: 20.5 }],
    ['train à 5h du matin', { kind: 'event', title: 'Train', date: '2026-12-30', start: 5 }],
    ['déjeuner à midi', { kind: 'event', title: 'Déjeuner', date: '2026-12-30', start: 12 }],
    ['sieste après-midi', { kind: 'task', title: 'Sieste après-midi' }],
    ['30 € d’essence', { kind: 'expense', title: 'Essence', amount: 30, category: 'fun', currency: 'EUR' }],
    ['marcher 2h', { kind: 'task', title: 'Marcher 2h' }],
    ['marcher 1h30', { kind: 'task', title: 'Marcher 1h30' }]
  ])('an h between hours and minutes: %s', (text, jot) => expect(french(text)).toEqual(jot));

  it.each(["festa l'8 marzo", 'festa l’8 marzo'])('no space behind an apostrophe, whichever it is: %s', (text) => expect(italian(text)).toEqual({ kind: 'event', title: 'Festa', date: '2027-03-08' }));

  it('a vowel sign belongs to its word, and India sets lakhs apart', () => {
    const hindi = reader({ ...plain, tomorrow: ['कल'], money: { INR: ['रुपये'] } });
    expect(hindi('कला क्लास')).toEqual({ kind: 'task', title: 'कला क्लास' });
    expect(hindi('कल क्लास')).toMatchObject({ kind: 'event', date: '2026-12-31' });
    expect(['rent ₹1,20,000', 'rent ₹12,34,567.50', 'rent 1,20,000 रुपये'].map((text) => hindi(text))).toMatchObject([{ title: 'Rent', amount: 120000 }, { title: 'Rent', amount: 1234567.5 }, { title: 'Rent', amount: 120000 }]);
  });

  it.each<[string, number]>([
    ['class subah 12 baje', 0],
    ['class shaam 7:30 baje', 19.5],
    ['class raat 2 baje', 2],
    ['class raat paune 12 baje', 23.75],
    ['class subah paune 12 baje', 11.75],
    ['class 3 baje', 15],
    ['class 3:30', 15.5],
    ['class 3:30 baje', 15.5]
  ])('a part of the day before the hour: %s', (text, start) => {
    const latin = reader({ ...plain, amBefore: ['subah'], pmBefore: ['shaam'], nightBefore: ['raat'], minutesBefore: { paune: -15 }, oclock: ['baje'], am: ['am'], twelveHours: true });
    expect(latin(text)).toEqual({ kind: 'event', title: 'Class', date: '2026-12-30', start });
  });

  it.each<[string, number]>([
    ['class 3 baje', 15],
    ['class 3:30', 3.5],
    ['class 3:30 baje', 3.5],
    ['class film 7:30 baje', 19.5]
  ])('a colon says it as it is, where the table says so: %s', (text, start) => {
    const latin = reader({ ...plain, oclock: ['baje'], am: ['am'], evening: ['film'], twelveHours: true, colonAsWritten: true });
    expect(latin(text)).toMatchObject({ kind: 'event', date: '2026-12-30', start });
  });

  it.each<[string, string, number]>([
    ['cake raat 12 baje', '2026-12-31', 0],
    ['cake raat 12:30 baje', '2026-12-31', 0.5],
    ['cake aaj raat 12 baje', '2026-12-31', 0],
    ['cake kal raat 12 baje', '2027-01-01', 0],
    ['cake 3/2 raat 12 baje', '2027-02-04', 0],
    ['cake aaj raat 9 baje', '2026-12-30', 21],
    ['cake aaj raat 9:30 baje', '2026-12-30', 21.5]
  ])('twelve at night is the midnight to come: %s', (text, date, start) => {
    const latin = reader({ ...plain, tonight: ['aaj raat'], tomorrow: ['kal'], slashDates: true, nightBefore: ['raat'], oclock: ['baje'], am: ['am'], twelveHours: true });
    expect(latin(text)).toEqual({ kind: 'event', title: 'Cake', date, start });
  });

  it('knows the sign of the planner itself, in its own capitals', () => {
    const read = (text: string, currency: 'SEK' | 'BAM' | 'ZAR', sign: string) => readJotsIn(plain, text, now, { currency, sign })[0];
    expect(read('kaffe 45 kr', 'SEK', 'kr')).toEqual({ kind: 'expense', title: 'Kaffe', amount: 45, category: 'fun', currency: 'SEK' });
    expect(read('kaffe kr 1.200', 'SEK', 'kr')).toMatchObject({ title: 'Kaffe', amount: 1200 });
    expect(read('kaffe 4 €', 'SEK', 'kr')).toMatchObject({ amount: 4, currency: 'EUR' });
    expect(read('kava 5 KM', 'BAM', 'KM')).toMatchObject({ title: 'Kava', amount: 5, currency: 'BAM' });
    expect(read('run 5 km', 'BAM', 'KM')).toMatchObject({ kind: 'task' });
    expect(read('coffee R$ 60', 'ZAR', 'R')).toMatchObject({ title: 'Coffee', currency: 'BRL' });
    expect(read('coffee R 60', 'ZAR', 'R')).toMatchObject({ title: 'Coffee', amount: 60 });
    expect(readJotsIn(plain, 'kaffe 45 kr', now)[0]).toMatchObject({ kind: 'task' });
  });

  it('says nothing where the table is silent', () => {
    const silent = reader({ ...plain, at: ['um'] });
    expect(['yoga 19h30', 'yoga 3/2', 'yoga um 7 y media'].map((text) => silent(text).kind)).toEqual(['task', 'task', 'task']);
  });
});

describe('a language nobody has written down yet', () => {
  const one = reader(withoutWords(nameless));

  it('understands signs and numbers', () => {
    expect(one('café €4')).toEqual({ kind: 'expense', title: 'Café', amount: 4, category: 'fun', currency: 'EUR' });
    expect(one('nuoto 15:00')).toEqual({ kind: 'event', title: 'Nuoto', date: '2026-12-30', start: 15 });
    expect(one('dentista 3.2.')).toEqual({ kind: 'event', title: 'Dentista', date: '2027-02-03' });
  });

  it('files everything else as a task and loses nothing', () => {
    expect(one('chiamare la banca domani')).toEqual({ kind: 'task', title: 'Chiamare la banca domani' });
    for (const grammar of [withoutWords(nameless), german, russian]) {
      for (const pieces of randomLists(100, /[,;、。，；\n\r]/)) {
        const jots = readJotsIn(grammar, pieces.join('\n'), now);
        expect(jots, JSON.stringify(pieces)).toHaveLength(pieces.length);
        for (const { title } of jots) expect(title.trim()).not.toBe('');
      }
    }
  });
});
