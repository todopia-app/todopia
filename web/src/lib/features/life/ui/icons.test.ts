import { expect, it } from 'vitest';
import { habitSuggestions } from '../../../life/domain/suggestions';
import { sampleState } from '../../../life/domain/sample';
import { GOAL_ICONS } from '../../../life/domain/goals';
import { AREA_IDS } from '../../../life/domain/areas';
import { ENGLISH_PLANNER } from '../../../life/words/en/speech';
import { areaItems } from './areas';
import { HABIT_ICONS, ICONS } from './icons';

it('draws every icon that data can name', () => {
  const { habits } = sampleState(new Date(2026, 11, 27));
  const named = [...habits, ...habitSuggestions('2026-12-27')].map(({ icon }) => icon);
  for (const icon of [...named, ...HABIT_ICONS.map(([name]) => name), ...GOAL_ICONS]) expect(ICONS, icon).toHaveProperty(icon);
});

it('offers every life area by its name', () => {
  const items = areaItems(ENGLISH_PLANNER.pages.areas);
  expect(items.map(([id]) => id)).toEqual(AREA_IDS);
  expect(items[2]).toEqual(['work', 'Craft']);
});
