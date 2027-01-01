import { describe, expect, it } from 'vitest';
import { randomLists } from '../../../../test/random-texts';
import { planner } from '../words/en/planner';
import { ENGLISH } from '../words/english';
import { priceIn } from './currency';
import { readJots } from './parse';

/** Wednesday 30 December 2026, ten in the morning. */
const now = new Date(2026, 11, 30, 10);
const read = (text: string) => readJots(text, now);
const one = (text: string) => {
  const jots = read(text);
  expect(jots).toHaveLength(1);
  return jots[0]!;
};

describe('jotting things down', () => {
  it('finds a place for each', () => {
    expect(read('swim tomorrow 7am, $12 coffee, call mum, ten pages every day, note: that soup recipe')).toEqual([
      { kind: 'event', title: 'Swim', date: '2026-12-31', start: 7 },
      { kind: 'expense', title: 'Coffee', amount: 12, category: 'food' },
      { kind: 'task', title: 'Call mum' },
      { kind: 'habit', title: 'Ten pages' },
      { kind: 'note', title: 'that soup recipe' }
    ]);
  });

  it('knows rupees as India writes them', () => {
    expect(one('Rs 200 coffee')).toEqual({ kind: 'expense', title: 'Coffee', amount: 200, category: 'food', currency: 'INR' });
    expect(one('rent Rs. 1,20,000')).toMatchObject({ title: 'Rent', amount: 120000, currency: 'INR' });
    expect(one('call 3 colleagues')).toMatchObject({ kind: 'task' });
  });

  it('understands the example in the empty field, in every currency with a sign or a code of its own', () => {
    const { placeholder } = planner(ENGLISH.f).quickAdd;
    for (const currency of ['USD', 'EUR', 'GBP', 'RUB', 'AED', 'CHF', 'INR', 'ILS'] as const) {
      const price = priceIn(currency, 4);
      expect(read(placeholder(ENGLISH.f.money(price, currency))), currency).toEqual([
        { kind: 'event', title: 'Swim', date: '2026-12-31', start: 7 },
        { kind: 'expense', title: 'Coffee', amount: price, category: 'food', ...(currency !== 'USD' && { currency }) },
        { kind: 'task', title: 'Call the bank' }
      ]);
    }
  });

  it.each([['a, b'], ['a,b'], ['a; b'], ['a\nb']])('separates things in %j', (text) => {
    expect(read(text)).toEqual([
      { kind: 'task', title: 'A' },
      { kind: 'task', title: 'B' }
    ]);
  });

  it('ignores empty lines', () => expect(read(' \n, ;')).toEqual([]));
  it('names what has no name', () => expect(one('tomorrow 7am')).toEqual({ kind: 'event', title: 'Something nice', date: '2026-12-31', start: 7 }));

  it('never throws and never loses a thing', () => {
    for (const pieces of randomLists(100, /[,;\n\r]/)) {
      const jots = read(pieces.join('\n'));
      expect(jots, JSON.stringify(pieces)).toHaveLength(pieces.length);
      for (const jot of jots) expect(jot.title.trim()).not.toBe('');
    }
  });
});

describe('money', () => {
  it.each([
    ['$12 coffee', 12, 'Coffee'],
    ['coffee 6$', 6, 'Coffee'],
    ['coffee 6 $', 6, 'Coffee'],
    ['coffee for $6', 6, 'Coffee'],
    ['spent $4.50 on a bun', 4.5, 'A bun'],
    ['12 dollars lunch', 12, 'Lunch'],
    ['€40 groceries', 40, 'Groceries'],
    ['groceries 12,50€', 12.5, 'Groceries'],
    ['£1,200 rent', 1200, 'Rent'],
    ['$5', 5, 'Expense']
  ])('%s', (text, amount, title) => expect(one(text)).toMatchObject({ kind: 'expense', amount, title }));

  it.each([
    ['$9 latte', 'food'],
    ['$630 rent', 'home'],
    ['$26 tram card', 'travel'],
    ['$70 shoes', 'style'],
    ['$42 haircut', 'care'],
    ['$20 cinema', 'fun']
  ])('%s goes to %s', (text, category) => expect(one(text)).toMatchObject({ category }));

  it.each([
    ['8€ lunch', 'EUR'],
    ['€40 groceries', 'EUR'],
    ['12 euros lunch', 'EUR'],
    ['£3 tea', 'GBP'],
    ['tea 3 pounds', 'GBP']
  ])('%s says which money it was', (text, currency) => expect(one(text)).toMatchObject({ currency }));

  it('leaves a dollar sign to the planner: many countries write one', () => {
    expect(one('$12 coffee')).not.toHaveProperty('currency');
    expect(one('12 dollars lunch')).not.toHaveProperty('currency');
  });

  it('does not take every number for a price', () => {
    expect(one('read 12 pages')).toEqual({ kind: 'task', title: 'Read 12 pages' });
    expect(one('rent 630')).toEqual({ kind: 'task', title: 'Rent 630' });
  });
});

describe('days', () => {
  it.each([
    ['call mom sunday', '2027-01-03', 'Call mom'],
    ['dentist on Friday', '2027-01-01', 'Dentist'],
    ['yoga wednesday', '2027-01-06', 'Yoga'],
    ['yoga sat', '2027-01-02', 'Yoga'],
    ['pay rent on fri', '2027-01-01', 'Pay rent'],
    ['museum tmrw', '2026-12-31', 'Museum'],
    ['museum tomorrow morning', '2026-12-31', 'Museum'],
    ['museum the day after tomorrow', '2027-01-01', 'Museum']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('keeps today among the tasks', () => expect(one('buy milk today')).toEqual({ kind: 'task', title: 'Buy milk' }));
  it.each(['sun cream', 'sat with Ana', 'wed planning notes', 'sunny mood'])('leaves %j alone', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );
});

describe('dates', () => {
  it.each([
    ['dentist 3 feb', '2027-02-03', 'Dentist'],
    ['dentist feb 3', '2027-02-03', 'Dentist'],
    ['dentist 3.2.', '2027-02-03', 'Dentist'],
    ['dentist on the 3rd of February', '2027-02-03', 'Dentist'],
    ['dinner on 3 feb with Ana', '2027-02-03', 'Dinner with Ana'],
    ['February 21st concert', '2027-02-21', 'Concert'],
    ['taxes 31.12.', '2026-12-31', 'Taxes'],
    ['trip 29 dec', '2027-12-29', 'Trip'], // yesterday: the next one
    ['wedding 5 june 2028', '2028-06-05', 'Wedding'],
    ['wedding 5.6.2028', '2028-06-05', 'Wedding'],
    ['party 29 feb', '2028-02-29', 'Party'], // the next leap year
    ['picnic may 5', '2027-05-05', 'Picnic']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('go together with a time', () => {
    expect(one('dentist 3 feb 9am')).toEqual({ kind: 'event', title: 'Dentist', date: '2027-02-03', start: 9 });
    expect(one('feb 3 at 15:00 dentist')).toEqual({ kind: 'event', title: 'Dentist', date: '2027-02-03', start: 15 });
  });

  it('make a birthday last all day, also when it is today', () => {
    expect(one('Theo’s birthday 3 feb')).toEqual({ kind: 'event', title: 'Theo’s birthday', date: '2027-02-03' });
    expect(one('birthday Theo 30 dec')).toEqual({ kind: 'event', title: 'Birthday Theo', date: '2026-12-30' });
    expect(one('mum’s birthday today')).toEqual({ kind: 'event', title: 'Mum’s birthday', date: '2026-12-30' });
    expect(one('buy a birthday card')).toEqual({ kind: 'task', title: 'Buy a birthday card' });
  });

  it.each(['walk 3.2 km', 'version 3.2.1', 'march 3 miles', 'may 3 people come', 'party 31 feb', 'read 40 mar', 'room 14.15.', 'buy 2 decorations'])('are not seen in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );
});

describe('ideas', () => {
  it('are notes', () => {
    expect(one('idea: a window seat')).toEqual({ kind: 'note', title: 'a window seat' });
    expect(one('Ideas for the garden')).toEqual({ kind: 'task', title: 'Ideas for the garden' });
  });
});

describe('times', () => {
  it.each([
    ['gym 7am tomorrow', '2026-12-31', 7, 'Gym'],
    ['movie tonight 8pm', '2026-12-30', 20, 'Movie'],
    ['call at 12am', '2026-12-30', 0, 'Call'],
    ['lunch 12:30 pm', '2026-12-30', 12.5, 'Lunch'],
    ['dentist at 15:00 on friday', '2027-01-01', 15, 'Dentist'],
    ['train 6:45', '2026-12-30', 6.75, 'Train'],
    ['lunch with Ana sat 1pm', '2027-01-02', 13, 'Lunch with Ana'],
    ['sat brunch 11am', '2027-01-02', 11, 'Brunch'],
    ['lunch at noon', '2026-12-30', 12, 'Lunch'],
    ['dinner at 7', '2026-12-30', 19, 'Dinner'],
    ['run at 7 tomorrow', '2026-12-31', 7, 'Run'],
    ['coffee with Theo at 4', '2026-12-30', 16, 'Coffee with Theo'],
    ['tomorrow at 7 yoga', '2026-12-31', 7, 'Yoga'],
    ['yoga at 7.30', '2026-12-30', 7.5, 'Yoga'],
    ['yoga at 19', '2026-12-30', 19, 'Yoga']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each([
    ['team standup every monday 9:30', { title: 'Team standup, every Monday', date: '2027-01-04', start: 9.5 }],
    ['every friday pizza', { title: 'Pizza, every Friday', date: '2027-01-01' }],
    ['yoga mondays 7pm', { title: 'Yoga, every Monday', date: '2027-01-04', start: 19 }],
    ['choir on thursdays', { title: 'Choir, every Thursday', date: '2026-12-31' }],
    ['swim every sat', { title: 'Swim, every Saturday', date: '2027-01-02' }]
  ])('%s keeps saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));

  it('does not read a place or a count as a time', () => {
    expect(one('meet at 5 corners cafe')).toMatchObject({ kind: 'task' });
    expect(one('buy 3 lemons')).toMatchObject({ kind: 'task' });
  });
});

describe('habits', () => {
  it.each([
    ['water plants every day', { title: 'Water plants' }],
    ['daily walk', { title: 'Walk' }],
    ['stretch every morning', { title: 'Stretch', when: 'Morning' }],
    ['no phone every night', { title: 'No phone', when: 'Evening' }],
    ['habit: ten pages', { title: 'Ten pages' }]
  ])('%s', (text, habit) => expect(one(text)).toEqual({ kind: 'habit', ...habit }));
});
