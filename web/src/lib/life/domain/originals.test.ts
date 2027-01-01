import { describe, expect, it } from 'vitest';
import { formatsFor } from '../words/formats';
import { planner as german } from '../words/de/planner';
import { DEFAULT_BUDGETS } from './blank';
import { categoryName, habitName, ORIGINALS, spendName } from './originals';
import { habitSuggestions, STARTER_NAMES } from './suggestions';

const other = german(formatsFor('de-DE'));

describe('what we named', () => {
  it('keeps its first English wording for ever: it is what every planner has stored', () => {
    expect(STARTER_NAMES).toEqual({
      water: 'Drink water',
      stretch: 'Morning stretch',
      walk: 'Walk outside',
      read: 'Read ten pages',
      pages: 'Write a few lines',
      tidy: 'Tidy for ten minutes',
      cook: 'Cook at home',
      friend: 'Message a friend',
      move: 'Move your body',
      plants: 'Water the plants',
      practise: 'Practise something',
      phone: 'No phone in bed'
    });
    expect(Object.fromEntries(DEFAULT_BUDGETS.map(({ id, name }) => [id, name]))).toEqual({ home: 'Home', food: 'Food', fun: 'Fun', travel: 'Getting around', style: 'Style', care: 'Care' });
    expect(ORIGINALS).toEqual({ expense: 'Expense', unwritten: 'Not written down' });
  });

  it('is shown in the language of the screen', () => {
    for (const habit of habitSuggestions('2027-01-04')) expect(habitName(habit, other)).toBe(other.starters[habit.id as 'water']);
    for (const budget of DEFAULT_BUDGETS) expect(categoryName(budget, other)).toBe(other.categories[budget.id as 'food']);
    expect(spendName({ cat: 'food', name: 'Food' }, other)).toBe(other.categories.food);
    expect(spendName({ cat: 'gone', name: 'Expense' }, other)).toBe(other.expenseForm.nameless);
  });

  it('belongs to the person once they rename it, and their own things always do', () => {
    expect(habitName({ id: 'water', name: 'Tea, too' }, other)).toBe('Tea, too');
    expect(habitName({ id: 'my-own', name: 'Drink water' }, other)).toBe('Drink water');
    expect(habitName({ id: 'toString', name: 'Odd' }, other)).toBe('Odd');
    expect(categoryName({ id: 'food', name: 'Feasts' }, other)).toBe('Feasts');
    expect(spendName({ cat: 'food', name: 'Soup' }, other)).toBe('Soup');
  });
});
