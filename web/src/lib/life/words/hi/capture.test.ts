import { describe, expect, it } from 'vitest';
import { readJotsIn, type Jot } from '../../domain/jots';
import { placeFor } from '../../domain/trip-places';
import { formatsFor } from '../formats';
import { grammar } from './capture';
import { planner } from './planner';

/** Wednesday 30 December 2026, ten in the morning. */
const now = new Date(2026, 11, 30, 10);
const all = (text: string) => readJotsIn(grammar, text, now);
function one(text: string): Jot {
  const jots = all(text);
  expect(jots).toHaveLength(1);
  return jots[0]!;
}

it('understands its own example', () => {
  expect(all(planner(formatsFor('hi')).quickAdd.placeholder(formatsFor('hi-IN').money(200, 'INR')))).toEqual([
    { kind: 'event', title: 'स्विमिंग', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'कॉफ़ी', amount: 200, category: 'food', currency: 'INR' },
    { kind: 'task', title: 'बैंक को कॉल करना' }
  ]);
});

describe('days', () => {
  it.each([
    ['कल डॉक्टर', '2026-12-31', 'डॉक्टर'],
    ['कल सुबह जिम', '2026-12-31', 'जिम'],
    ['डॉक्टर कल', '2026-12-31', 'डॉक्टर'],
    ['परसों पार्सल लेना', '2027-01-01', 'पार्सल लेना'],
    ['शुक्रवार को पार्लर', '2027-01-01', 'पार्लर'],
    ['अगले मंगलवार डेंटिस्ट', '2027-01-05', 'डेंटिस्ट'],
    ['डेंटिस्ट 3 फ़रवरी', '2027-02-03', 'डेंटिस्ट'],
    ['डेंटिस्ट 3 फरवरी को', '2027-02-03', 'डेंटिस्ट'],
    ['3 feb dentist', '2027-02-03', 'Dentist'],
    ['डेंटिस्ट 3/2', '2027-02-03', 'डेंटिस्ट'],
    ['टैक्स 31 जुलाई तक', '2027-07-31', 'टैक्स'],
    ['मम्मी का जन्मदिन 8 मार्च', '2027-03-08', 'मम्मी का जन्मदिन'],
    ['kal doctor', '2026-12-31', 'Doctor'],
    ['friday ko parlour', '2027-01-01', 'Parlour']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it.each([
    ['आज दूध लाना', 'दूध लाना'],
    ['कला क्लास', 'कला क्लास'],
    ['कल्पना को कॉल', 'कल्पना को कॉल']
  ])('%s stays among the tasks', (text, title) => expect(one(text)).toEqual({ kind: 'task', title }));
});

describe('times', () => {
  it.each([
    ['कल सुबह 7 बजे योग', '2026-12-31', 7, 'योग'],
    ['कल सुबह 6 बजे जिम', '2026-12-31', 6, 'जिम'],
    ['कल शाम 7 बजे मूवी', '2026-12-31', 19, 'मूवी'],
    ['शाम को 7 बजे कबीर से मिलना', '2026-12-30', 19, 'कबीर से मिलना'],
    ['आज रात 9 बजे डिनर', '2026-12-30', 21, 'डिनर'],
    ['दोपहर 2 बजे मीटिंग', '2026-12-30', 14, 'मीटिंग'],
    ['दोपहर 12 बजे लंच', '2026-12-30', 12, 'लंच'],
    ['शनिवार सुबह 11 बजे ब्रंच', '2027-01-02', 11, 'ब्रंच'],
    ['कल सुबह 7:30 बजे डॉक्टर', '2026-12-31', 7.5, 'डॉक्टर'],
    ['शाम 7:30 बजे मूवी', '2026-12-30', 19.5, 'मूवी'],
    ['कल 3:30 बजे डॉक्टर', '2026-12-31', 15.5, 'डॉक्टर'],
    ['साढ़े 7 बजे योग', '2026-12-30', 7.5, 'योग'],
    ['कल रात साढ़े 9 बजे डिनर', '2026-12-31', 21.5, 'डिनर'],
    ['कल शाम पौने 8 बजे मूवी', '2026-12-31', 19.75, 'मूवी'],
    ['3 बजे मीटिंग', '2026-12-30', 15, 'मीटिंग'],
    ['सुबह 7 बजे से पहले उठना', '2026-12-30', 7, 'उठना'],
    ['kal subeh sade 7 baje gym', '2026-12-31', 7.5, 'Gym'],
    ['मीटिंग कल सुबह 11', '2026-12-31', 11, 'मीटिंग'],
    ['kal subah 7 baje gym', '2026-12-31', 7, 'Gym'],
    ['kal shaam 7 baje movie', '2026-12-31', 19, 'Movie'],
    ['meeting at 3', '2026-12-30', 15, 'Meeting'],
    ['डॉक्टर 5 pm', '2026-12-30', 17, 'डॉक्टर']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each([
    '2 घंटे पढ़ना',
    '12 पन्ने पढ़ना',
    'रात 2 घंटे पढ़ना',
    'सुबह 12 पन्ने पढ़ना'
  ])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it.each([
    ['हर बुधवार शाम 7 बजे योग', { title: 'योग, हर बुधवार', date: '2027-01-06', start: 19 }],
    ['हर शुक्रवार पिज़्ज़ा', { title: 'पिज़्ज़ा, हर शुक्रवार', date: '2027-01-01' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

it.each<[string, Jot]>([
  ['बैंक जाना', { kind: 'task', title: 'बैंक जाना' }],
  ['मम्मी के लिए गिफ़्ट लेना', { kind: 'task', title: 'मम्मी के लिए गिफ़्ट लेना' }]
])('%s keeps the small words it begins with', (text, jot) => expect(one(text)).toEqual(jot));

describe('money', () => {
  it.each([
    ['कॉफ़ी ₹200', 200, 'कॉफ़ी', 'food'],
    ['कॉफी 200 रुपये', 200, 'कॉफी', 'food'],
    ['₹200 की कॉफ़ी', 200, 'कॉफ़ी', 'food'],
    ['ऑटो 80 रु', 80, 'ऑटो', 'travel'],
    ['किराया ₹15,000', 15000, 'किराया', 'home'],
    ['किराया ₹1,20,000', 120000, 'किराया', 'home'],
    ['Rs 200 coffee', 200, 'Coffee', 'food'],
    ['Rs.200 coffee', 200, 'Coffee', 'food'],
    ['रु 200 कॉफ़ी', 200, 'कॉफ़ी', 'food'],
    ['जूते 2499 rs', 2499, 'जूते', 'style'],
    ['दवाई ₹350.50', 350.5, 'दवाई', 'care'],
    ['कॉफ़ी के लिए ₹200', 200, 'कॉफ़ी', 'food'],
    ['₹300', 300, 'खर्च', 'fun'],
    ['मूवी ₹400', 400, 'मूवी', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'INR' }));

  it.each([
    ['लंच 12 यूरो', 'EUR'],
    ['कॉफ़ी $4', undefined]
  ])('%s says which money it was, or nothing', (text, currency) => expect((one(text) as { currency?: string }).currency).toBe(currency));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['रोज़ टहलना', { kind: 'habit', title: 'टहलना' }],
    ['रोज टहलना', { kind: 'habit', title: 'टहलना' }],
    ['हर सुबह स्ट्रेचिंग', { kind: 'habit', title: 'स्ट्रेचिंग', when: 'Morning' }],
    ['रोज़ रात पढ़ना', { kind: 'habit', title: 'पढ़ना', when: 'Evening' }],
    ['आदत पानी पीना', { kind: 'habit', title: 'पानी पीना' }],
    ['नोट सूप वाली रेसिपी', { kind: 'note', title: 'सूप वाली रेसिपी' }],
    ['आइडिया: खिड़की वाली सीट', { kind: 'note', title: 'खिड़की वाली सीट' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['क्योटो', 'japan'],
  ['नेहा की शादी', 'wedding'],
  ['मम्मी का जन्मदिन', 'birthday'],
  ['दिवाली', 'party'],
  ['गोवा', 'beach'],
  ['मनाली ट्रिप', 'mountains'],
  ['goa trip', 'beach'],
  ['कुछ और', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
