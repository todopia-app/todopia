import { describe, expect, it } from 'vitest';
import { LANGUAGES as INTERFACE } from '../../core/i18n/languages';
import { grammar } from './en/capture';
import { moments } from './en/moments';
import { planner, type PlannerTexts } from './en/planner';
import { sample } from './en/sample';
import { ENGLISH } from './english';
import { formatsFor, type Formats } from './formats';
import { LANGUAGES, loadPlannerSpeech, loadSample, spokenLanguage } from './speech';
import { allTexts, dropped } from './testing';
import { guarded, piecesOf } from './texts';

const { f } = ENGLISH;
const parts = { moments: moments(f), planner: planner(f), sample: sample() };

describe('English, the source', () => {
  it('has no empty text and none that ends in a space', () => {
    for (const text of allTexts(parts)) expect(text, JSON.stringify(text)).toMatch(/^\S(.*\S)?$/s);
  });
  it('counts', () => {
    expect([0, 1, 2].map(parts.planner.inARow.days)).toEqual(['0 days', '1 day', '2 days']);
    expect(piecesOf(parts.planner.water.today(3, 8))).toEqual(['', '3', ' of 8 glasses today']);
    expect(piecesOf(parts.planner.hero.next(guarded('5*3 squats'), '7 am'))).toEqual(['Next: 5*3 squats', ', 7 am', '']);
  });
  it('knows the words of quick capture', () => expect(grammar.months).toHaveLength(12));
});

describe('every language', () => {
  it('is one of the 29 the interface has; anything else speaks English', () => {
    expect([...LANGUAGES].sort()).toEqual(INTERFACE.map(({ code }) => code).sort());
    expect([spokenLanguage('de'), spokenLanguage('eo'), spokenLanguage('toString')]).toEqual(['de', 'en', 'en']);
  });

  it.each(LANGUAGES)('%s says everything the English texts say', async (id) => {
    const speech = await loadPlannerSpeech(id);
    const said = { moments: speech.moments, planner: speech.pages, sample: await loadSample(id) };
    expect(dropped(parts, said)).toEqual([]);
    expect(speech.capture.weekdays.every((names) => names.length > 0) || speech.capture.weekdays.every((names) => names.length === 0)).toBe(true);
  });

  it.each(LANGUAGES.filter((id) => id !== 'en'))('%s is typeset, calm and has no loose spaces', async (id) => {
    const speech = await loadPlannerSpeech(id);
    const said = allTexts({ moments: speech.moments, planner: speech.pages, sample: await loadSample(id) });
    expect(said.filter((text) => !/^\S(.*\S)?$/s.test(text) || /\.\.\.|["']| - |  /.test(text))).toEqual([]);
    expect(said.filter((text) => text.includes('!'))).toEqual([]);
  });
  it.each(LANGUAGES)('%s has short names for the first habits', async (id) => {
    const { starters } = (await loadPlannerSpeech(id)).pages;
    expect(Object.values(starters).filter((name) => name.length > 22)).toEqual([]);
  });

  it('is caught when it forgets a parameter or a star', () => {
    const forgetful = { ...parts.planner, goals: { ...parts.planner.goals, by: () => 'bald' }, water: { ...parts.planner.water, less: ' ' } };
    expect(dropped(parts.planner, forgetful)).toEqual(['water.less', 'goals.by']);
  });
});

/* Compile-time promises: these lines fail `pnpm check` when they stop being errors. */
type Two = Formats<'one' | 'other'>;
const russian = formatsFor('ru') as Formats<'one' | 'few' | 'many' | 'other'>;
// @ts-expect-error a plural category is missing
void (() => russian.count(3, { one: '# день', other: '# дня' }));
// @ts-expect-error a text is missing
void ((_f: Two): PlannerTexts['boardPeek'] => ({}));
// @ts-expect-error a text too many
void ((_f: Two): PlannerTexts['boardPeek'] => ({ title: 'Irgendwann', extra: '' }));
// @ts-expect-error a wrong parameter
void ((_f: Two): Pick<PlannerTexts['goals'], 'by'> => ({ by: (date: number) => String(date) }));
// @ts-expect-error a list that is one line short
void ((_f: Two): Pick<PlannerTexts, 'moods'> => ({ moods: ['a', 'b', 'c', 'd'] }));
