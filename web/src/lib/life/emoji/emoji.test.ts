import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '../words/speech';
import list from './all.json';
import { emojiFinder, type EmojiWords } from './index';

const wordsOf = (language: string) => JSON.parse(readFileSync(join(import.meta.dirname, '../words', language, 'emoji.json'), 'utf8')) as EmojiWords;
const USUAL = ['🛒', '☕', '🏠', '👶', '🐾', '📚', '🎁', '❤️'];
const finderIn = (language: string) => emojiFinder(list, wordsOf(language), USUAL);

describe('the emoji', () => {
  it.each(LANGUAGES)('have a name each in %s, and so have their groups', (language) => {
    const words = wordsOf(language);
    const lines = words.emoji.split('\n');
    expect(lines).toHaveLength(list.flatMap(({ emoji }) => emoji.split(' ')).length);
    expect(lines.filter((line) => !line.split('\t')[0])).toEqual([]);
    expect(words.groups).toHaveLength(list.length);
    expect(words.groups).not.toContain('');
  });

  it('are there once each', () => {
    const all = list.flatMap(({ emoji }) => emoji.split(' '));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('the search', () => {
  const ru = finderIn('ru');

  it('finds by the beginning of a word, and what is called so first', () => {
    expect(ru.find('соб').slice(0, 2)).toEqual(['🐕', '🐶']);
    expect(ru.find('дом')[0]).toBe('🏠');
  });

  it('of several that fit puts the usual one first', () => {
    expect(ru.find('сердце')[0]).toBe('❤️');
  });

  it('reads ё as е, capitals and accents as plain letters', () => {
    expect(ru.find('РЕБЕНОК')).toEqual(ru.find('ребёнок'));
    expect(finderIn('fr').find('cafe')).toEqual(finderIn('fr').find('Café'));
  });

  it('wants every word, and nothing for nothing', () => {
    expect(ru.find('кошка абвг')).toEqual([]);
    expect(ru.find('  ')).toEqual([]);
  });

  it('finds inside words of a language without spaces', () => {
    expect(finderIn('ja').find('猫').length).toBeGreaterThan(0);
  });
});

describe('the picture for a name', () => {
  it.each([
    ['ru', 'Кошка', '🐈'],
    ['ru', 'Подарки', '🎁'],
    ['ru', 'Книги', '📚'],
    ['en', 'Cats', '🐈'],
    ['en', 'Books', '📚'],
    ['de', 'Geschenke', '🎁'],
    ['ko', '선물', '🎁']
  ])('in %s %s is %s', (language, name, emoji) => {
    expect(finderIn(language).suggest(name)).toBe(emoji);
  });

  it('is never a word that only looks alike', () => {
    // It was the loaf of bread.
    expect(finderIn('en').suggest('Loan')).toBeUndefined();
  });

  it('is the one given instead before one that is only near', () => {
    const ru = finderIn('ru');
    expect(ru.suggest('Здоровье', '💊')).toBe('💊');
    expect(ru.suggest('Кошка', '💊')).toBe('🐈');
    expect(ru.suggest('Абвг')).toBeUndefined();
  });
});
