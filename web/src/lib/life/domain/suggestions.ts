import { newHabit } from './habits';
import type { PlannerTexts } from '../words/en/planner';
import type { Day, Habit } from './types';

export type StarterId = keyof PlannerTexts['starters'];

/** What the first-run offers: small, common, one tap to finish except water. Their names are ids, see `originals.ts`. */
const SUGGESTIONS: (Partial<Habit> & { id: StarterId; name: string })[] = [
  { id: 'water', name: 'Drink water', icon: 'droplets', c: '#5f9fcf', flower: 'tulip', area: 'body', when: 'Day', goal: 8, unit: 'glasses' },
  { id: 'stretch', name: 'Morning stretch', icon: 'person', c: '#e59a5c', flower: 'daisy', area: 'body', when: 'Morning' },
  { id: 'walk', name: 'Walk outside', icon: 'footprints', c: '#cf6f58', flower: 'tulip', area: 'body', when: 'Day' },
  { id: 'read', name: 'Read ten pages', icon: 'book', c: '#b98a62', flower: 'cosmos', area: 'mind', when: 'Evening', goal: 10, unit: 'pages', step: 5 },
  { id: 'pages', name: 'Write a few lines', icon: 'pen', c: '#d9776a', flower: 'poppy', area: 'mind', when: 'Morning' },
  { id: 'tidy', name: 'Tidy for ten minutes', icon: 'home', c: '#d9ab52', flower: 'daisy', area: 'home', when: 'Evening', goal: 10, unit: 'min', step: 5 },
  { id: 'cook', name: 'Cook at home', icon: 'cook', c: '#d9ab52', flower: 'cosmos', area: 'home', when: 'Evening' },
  { id: 'friend', name: 'Message a friend', icon: 'message', c: '#d98aa8', flower: 'poppy', area: 'social', when: 'Day' },
  { id: 'move', name: 'Move your body', icon: 'dumbbell', c: '#c9657f', flower: 'cosmos', area: 'body', when: 'Day', goal: 20, unit: 'min', step: 10 },
  { id: 'plants', name: 'Water the plants', icon: 'sprout', c: '#77a877', flower: 'bell', area: 'home', when: 'Morning' },
  { id: 'practise', name: 'Practise something', icon: 'music', c: '#9a7fc4', flower: 'pansy', area: 'growth', when: 'Evening', goal: 15, unit: 'min', step: 5 },
  { id: 'phone', name: 'No phone in bed', icon: 'moon', c: '#7a74b8', flower: 'spire', area: 'mind', when: 'Evening' }
];

export const STARTER_NAMES = Object.fromEntries(SUGGESTIONS.map(({ id, name }) => [id, name])) as Record<StarterId, string>;

export const habitSuggestions = (today: Day): Habit[] => SUGGESTIONS.map((habit, index) => newHabit(index, { ...habit, since: today }));
