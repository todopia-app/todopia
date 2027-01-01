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
const { hero, money } = planner(formatsFor('el'));

it('understands its own example', () => {
  expect(all(planner(formatsFor('el')).quickAdd.placeholder(formatsFor('el-GR').money(3.5, 'EUR')))).toEqual([
    { kind: 'event', title: 'Κολύμπι', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Καφές', amount: 3.5, category: 'food', currency: 'EUR' },
    { kind: 'task', title: 'Τηλέφωνο στην τράπεζα' }
  ]);
});

it('bends the months, however the browser hands them over', () => {
  expect(['Ιουνίου', 'Ιούνιος', 'Ιουνίο'].map(money.leftIn)).toEqual(Array(3).fill('έμειναν τον Ιούνιο'));
  expect(money.leftIn('Μαΐου')).toBe('έμειναν τον Μάιο');
  expect(hero.now('Κολύμπι', '1 μ.μ.')).toBe('Τώρα: Κολύμπι*, ως τη 1 μ.μ.*');
  expect(hero.now('Κολύμπι', '11 π.μ.')).toBe('Τώρα: Κολύμπι*, ως τις 11 π.μ.*');
});

it('calls a man by his name, or not at all', () => {
  expect(['Άρια', 'Γιάννης', 'Κώστας', 'Νίκος', ''].map(hero.greetings.afternoon)).toEqual(['Γεια σου, Άρια', 'Γεια σου, Γιάννη', 'Γεια σου, Κώστα', 'Γεια σου', 'Γεια σου']);
});

describe('days', () => {
  it.each([
    ['οδοντίατρος αύριο', '2026-12-31', 'Οδοντίατρος'],
    ['αυριο το βραδυ σινεμα', '2026-12-31', 'Σινεμα'],
    ['μεθαύριο δέμα', '2027-01-01', 'Δέμα'],
    ['την Παρασκευή κομμωτήριο', '2027-01-01', 'Κομμωτήριο'],
    ['Παρασκευή βράδυ ταινία', '2027-01-01', 'Ταινία'],
    ['το Σάββατο στη μαμά', '2027-01-02', 'Στη μαμά'],
    ['οδοντίατρος στις 3 Φεβρουαρίου', '2027-02-03', 'Οδοντίατρος'],
    ['οδοντίατρος 3 φεβ', '2027-02-03', 'Οδοντίατρος'],
    ['οδοντίατρος 3/2', '2027-02-03', 'Οδοντίατρος'],
    ['εκδρομή 1η Μαΐου', '2027-05-01', 'Εκδρομή'],
    ['γενέθλια της Άννας 8 Μαρτίου', '2027-03-08', 'Γενέθλια της Άννας']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it('today stays among the tasks', () => expect(one('σήμερα παίρνω γάλα')).toEqual({ kind: 'task', title: 'Παίρνω γάλα' }));
});

describe('times', () => {
  it.each([
    ['αύριο στις 7 γιόγκα', '2026-12-31', 7, 'Γιόγκα'],
    ['αύριο το βράδυ στις 8 σινεμά με την Άννα', '2026-12-31', 20, 'Σινεμά με την Άννα'],
    ['απόψε στις 9 ποτό', '2026-12-30', 21, 'Ποτό'],
    ['Παρασκευή 18:30 κεραμική', '2027-01-01', 18.5, 'Κεραμική'],
    ['ραντεβού στις 7 και μισή το πρωί', '2026-12-30', 7.5, 'Ραντεβού'],
    ['δείπνο στις 9 παρά τέταρτο', '2026-12-30', 20.75, 'Δείπνο'],
    ['αύριο το πρωί στις 6 τρέξιμο', '2026-12-31', 6, 'Τρέξιμο'],
    ['τηλέφωνο στις 3', '2026-12-30', 15, 'Τηλέφωνο'],
    ['καφές στη 1', '2026-12-30', 13, 'Καφές'],
    ['τρένο 5 π.μ.', '2026-12-30', 5, 'Τρένο'],
    ['πιάνο στις 8 μ.μ.', '2026-12-30', 20, 'Πιάνο'],
    ['φαγητό στις 2 το μεσημέρι', '2026-12-30', 14, 'Φαγητό']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['3 ώρες περπάτημα', 'διαβάζω 12 σελίδες', 'τηλέφωνο στη μαμά', 'για ψώνια'])('none in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));

  it('goes on saying that it repeats', () => {
    expect(one('κάθε Παρασκευή πίτσα')).toEqual({ kind: 'event', title: 'Πίτσα, κάθε Παρασκευή', date: '2027-01-01' });
    expect(one('γιόγκα τις Δευτέρες στις 19:00')).toEqual({ kind: 'event', title: 'Γιόγκα, κάθε Δευτέρα', date: '2027-01-04', start: 19 });
  });
});

describe('money', () => {
  it.each([
    ['καφές 3,50 €', 3.5, 'Καφές', 'food'],
    ['νοίκι 450 ευρώ', 450, 'Νοίκι', 'home'],
    ['έδωσα 12€ για πίτσα', 12, 'Πίτσα', 'food'],
    ['πίτσα με 12 ευρω', 12, 'Πίτσα', 'food'],
    ['ταξί 9 €', 9, 'Ταξί', 'travel'],
    ['παλτό 74 €', 74, 'Παλτό', 'style'],
    ['κούρεμα 15 €', 15, 'Κούρεμα', 'care'],
    ['5 €', 5, 'Έξοδο', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['κάθε μέρα περπάτημα', { kind: 'habit', title: 'Περπάτημα' }],
    ['διατάσεις κάθε πρωί', { kind: 'habit', title: 'Διατάσεις', when: 'Morning' }],
    ['διαβαζω καθε βραδυ', { kind: 'habit', title: 'Διαβαζω', when: 'Evening' }],
    ['συνήθεια πίνω νερό', { kind: 'habit', title: 'Πίνω νερό' }],
    ['σημείωση: θέση στο παράθυρο', { kind: 'note', title: 'θέση στο παράθυρο' }],
    ['σημειωση η συνταγή της σούπας', { kind: 'note', title: 'η συνταγή της σούπας' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Κιότο', 'japan'],
  ['Ο γάμος της Ελένης', 'wedding'],
  ['Γενέθλια του Θοδωρή', 'birthday'],
  ['Νάξος', 'greece'],
  ['Πρωτοχρονιά στη Ρώμη', 'party'],
  ['Πήλιο', 'mountains'],
  ['Ορκωμοσία', 'study']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
