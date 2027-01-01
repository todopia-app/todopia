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

it.each([
  ['fr-FR', 'EUR'],
  ['fr-CH', 'CHF']
] as const)('understands its own example in %s', (locale, currency) => {
  expect(all(planner(formatsFor('fr')).quickAdd.placeholder(formatsFor(locale).money(4.5, currency)))).toEqual([
    { kind: 'event', title: 'Natation', date: '2026-12-31', start: 7 },
    { kind: 'expense', title: 'Café', amount: 4.5, category: 'food', currency },
    { kind: 'task', title: 'Appeler la banque' }
  ]);
});

describe('days', () => {
  it.each([
    ['dentiste demain', '2026-12-31', 'Dentiste'],
    ['demain soir ciné', '2026-12-31', 'Ciné'],
    ['demain après-midi courses', '2026-12-31', 'Courses'],
    ['après-demain récupérer le colis', '2027-01-01', 'Récupérer le colis'],
    ['coiffeur vendredi', '2027-01-01', 'Coiffeur'],
    ['yoga lundi matin', '2027-01-04', 'Yoga'],
    ['mardi prochain chez le dentiste', '2027-01-05', 'Chez le dentiste'],
    ['coiffeur ven.', '2027-01-01', 'Coiffeur'],
    ['dentiste le 3 février', '2027-02-03', 'Dentiste'],
    ['dentiste 3 févr.', '2027-02-03', 'Dentiste'],
    ['dentiste le 3/2', '2027-02-03', 'Dentiste'],
    ['impôts avant le 1er juin 2027', '2027-06-01', 'Impôts'],
    ['anniversaire d’Anna 8 mars', '2027-03-08', 'Anniversaire d’Anna']
  ])('%s', (text, date, title) => expect(one(text)).toEqual({ kind: 'event', title, date }));

  it.each(["aujourd'hui acheter du lait", 'aujourd’hui acheter du lait'])('today stays among the tasks: %s', (text) => expect(one(text)).toEqual({ kind: 'task', title: 'Acheter du lait' }));
  it.each(['voir la mer', 'acheter un jeu'])('no day in %j', (text) => expect(one(text)).toMatchObject({ kind: 'task' }));
});

describe('times', () => {
  it.each([
    ['demain 7h30 yoga', '2026-12-31', 7.5, 'Yoga'],
    ['yoga 19h30', '2026-12-30', 19.5, 'Yoga'],
    ['yoga à 7h et demie', '2026-12-30', 7.5, 'Yoga'],
    ['réunion à 11 heures moins le quart', '2026-12-30', 10.75, 'Réunion'],
    ['demain ciné à 20h avec Anna', '2026-12-31', 20, 'Ciné avec Anna'],
    ['dîner à 8h', '2026-12-30', 20, 'Dîner'],
    ['ce soir à 21h dîner chez maman', '2026-12-30', 21, 'Dîner chez maman'],
    ['train 8h30 du soir', '2026-12-30', 20.5, 'Train'],
    ['footing à 6h du matin', '2026-12-30', 6, 'Footing'],
    ['poterie vendredi 18:30', '2027-01-01', 18.5, 'Poterie'],
    ['appel à 3 heures', '2026-12-30', 15, 'Appel'],
    ['déjeuner à midi avec Théo', '2026-12-30', 12, 'Déjeuner avec Théo'],
    ['dentiste le 3 février à 9h15', '2027-02-03', 9.25, 'Dentiste'],
    ['dim. 11h brunch', '2027-01-03', 11, 'Brunch']
  ])('%s', (text, date, start, title) => expect(one(text)).toEqual({ kind: 'event', title, date, start }));

  it.each(['marcher 2 heures', 'marcher 2h', 'courir 1h30', 'lire 12 pages', 'aller à la plage', '1/2 kilo de fromage', 'sieste l’après-midi', 'réserver une table pour 6'])('none in %j', (text) =>
    expect(one(text)).toMatchObject({ kind: 'task' })
  );

  it.each([
    ['yoga le lundi à 19h', { title: 'Yoga, chaque lundi', date: '2027-01-04', start: 19 }],
    ['chaque vendredi pizza', { title: 'Pizza, chaque vendredi', date: '2027-01-01' }],
    ['tous les dimanches brocante', { title: 'Brocante, chaque dimanche', date: '2027-01-03' }]
  ])('%s goes on saying that it repeats', (text, event) => expect(one(text)).toEqual({ kind: 'event', ...event }));
});

describe('money', () => {
  it.each([
    ['café 4,50 €', 4.5, 'Café', 'food'],
    ['loyer 1 200 €', 1200, 'Loyer', 'home'],
    ['12 € de pizza', 12, 'Pizza', 'food'],
    ['pizza pour 12 euros', 12, 'Pizza', 'food'],
    ['payé 30 € d’essence', 30, 'Essence', 'travel'],
    ["30 € d'électricité", 30, 'Électricité', 'home'],
    ['chaussures 60€', 60, 'Chaussures', 'style'],
    ['coiffeur 42 €', 42, 'Coiffeur', 'care'],
    ['5 €', 5, 'Dépense', 'fun']
  ])('%s', (text, amount, title, category) => expect(one(text)).toEqual({ kind: 'expense', title, amount, category, currency: 'EUR' }));

  it('francs are francs', () => expect(one('fromage 12 francs')).toMatchObject({ amount: 12, currency: 'CHF' }));
  it('livres are books', () => expect(one('rendre 3 livres')).toMatchObject({ kind: 'task' }));
});

describe('habits and notes', () => {
  it.each<[string, Jot]>([
    ['marcher tous les jours', { kind: 'habit', title: 'Marcher' }],
    ['chaque matin étirements', { kind: 'habit', title: 'Étirements', when: 'Morning' }],
    ['lire tous les soirs', { kind: 'habit', title: 'Lire', when: 'Evening' }],
    ['habitude boire de l’eau', { kind: 'habit', title: 'Boire de l’eau' }],
    ['note : place côté fenêtre', { kind: 'note', title: 'place côté fenêtre' }],
    ['note la recette de la soupe', { kind: 'note', title: 'la recette de la soupe' }]
  ])('%s', (text, jot) => expect(one(text)).toEqual(jot));
});

it.each([
  ['Kyoto', 'japan'],
  ['Mariage de Théo', 'wedding'],
  ['Anniversaire de mamie', 'birthday'],
  ['Nouvel an à Rome', 'party'],
  ['Une semaine au ski', 'mountains'],
  ['Une semaine à la mer', 'beach'],
  ['Week-end', 'balloons']
])('a countdown to %j is drawn as %s', (title, place) => expect(placeFor(title, grammar.pictures)).toBe(place));
