import { describe, expect, it } from 'vitest';
import type { PlanNote } from '../../../../life/plan';
import { beginning, readMarkdown } from './markdown';
import { ENGLISH_PLANNER } from '../../../../life/words/en/speech';
import { agoIn, findNotes, type NoteFilter } from './search';

const plain = (text: string) => [{ text, bold: false }];

describe('readMarkdown', () => {
  it('reads headings, lists and paragraphs', () => {
    expect(readMarkdown('# Songs\n1. Blackbird\n2. Dust\n\n- a\n* b\nThe end')).toEqual([
      { kind: 'heading', pieces: plain('Songs') },
      { kind: 'numbers', items: [plain('Blackbird'), plain('Dust')] },
      { kind: 'bullets', items: [plain('a'), plain('b')] },
      { kind: 'paragraph', pieces: plain('The end') }
    ]);
  });

  it('starts a new list when the kind changes', () => {
    expect(readMarkdown('- a\n1. b').map((block) => block.kind)).toEqual(['bullets', 'numbers']);
  });

  it('finds bold words and leaves lonely stars alone', () => {
    expect(readMarkdown('Bread. **Do not skip** it')).toEqual([
      { kind: 'paragraph', pieces: [{ text: 'Bread. ', bold: false }, { text: 'Do not skip', bold: true }, { text: ' it', bold: false }] }
    ]);
    for (const line of ['2 ** 3 ** 4', '** a **', 'a **** b']) expect(readMarkdown(line)).toEqual([{ kind: 'paragraph', pieces: plain(line) }]);
  });

  it('keeps HTML as the text it is', () => {
    const html = '<img src=x onerror=alert(1)>';
    expect(readMarkdown(html)).toEqual([{ kind: 'paragraph', pieces: plain(html) }]);
  });

  it('has nothing to say about nothing', () => expect(readMarkdown('\n  \n')).toEqual([]));

  it('reads what the editor writes: things to tick, lists in lists, links, code, quotes and tables as plain words', () => {
    const texts = (markdown: string) => readMarkdown(markdown).flatMap((block) => ('items' in block ? block.items : [block.pieces]).map((pieces) => pieces.map(({ text }) => text).join('')));
    expect(texts('- [ ] Milk\n- [x] Bread\n  - rye')).toEqual(['Milk', 'Bread', 'rye']);
    expect(texts('See [the map](https://example.com/a) and *this* `code_here`, ==now==')).toEqual(['See the map and this code_here, now']);
    expect(texts('> Said\n> > twice')).toEqual(['Said', 'twice']);
    expect(texts('| A | B |\n| --- | :-: |\n| 1 | 2 |')).toEqual(['A · B', '1 · 2']);
    expect(texts('```js\nlet a;\n```\n---\nEnd')).toEqual(['let a;', 'End']);
    expect(texts('Fish &amp; chips\n![photo.png](att:0193f5a2-7c1d-7b3e-9f00-1a2b3c4d5e6f)')).toEqual(['Fish & chips']);
  });
});

describe('the beginning of a note', () => {
  it('is all of a short one', () => {
    for (const text of ['', 'Soup', '- a\n- b']) expect(beginning(text)).toBe(text);
  });

  it('of a long one ends at a word, or after so many lines, and never inside a link', () => {
    const words = beginning('word '.repeat(1000));
    expect(words.length).toBeLessThan(710);
    expect(words).toMatch(/word…$/);
    expect(beginning(Array.from({ length: 60 }, (_, line) => `- ${line}`).join('\n')).split('\n').length).toBeLessThan(25);
    expect(beginning(`${'word '.repeat(138)}[a link with words](https://example.com/${'a'.repeat(80)})`)).toMatch(/word…$/);
    expect(beginning('x'.repeat(5000)).length).toBeLessThan(710);
  });
});

describe('finding notes', () => {
  const [home, trips] = [{ id: 'home', name: 'Home', c: '' }, { id: 'trips', name: 'Trips', c: '' }];
  const note = (id: string, patch: Partial<PlanNote>): PlanNote => ({ id, title: '', text: '', list: home, pinned: false, at: 0, ...patch });
  const notes = [note('dinner', { title: 'Dinner', text: 'White beans', pinned: true }), note('kyoto', { title: 'Kyoto', text: 'Nishiki Market', list: trips })];
  const ids = (filter: NoteFilter, query = '') => findNotes(notes, filter, query).map(({ id }) => id);

  it('filters by pin and list', () => {
    expect(ids({ kind: 'all' })).toEqual(['dinner', 'kyoto']);
    expect(ids({ kind: 'pinned' })).toEqual(['dinner']);
    expect(ids({ kind: 'list', list: 'trips' })).toEqual(['kyoto']);
  });

  it('looks for every word in the title and the text', () => {
    expect(ids({ kind: 'all' }, 'market KYOTO ')).toEqual(['kyoto']);
    expect(ids({ kind: 'all' }, 'kyoto beans')).toEqual([]);
  });
});

describe('ago', () => {
  const minute = 60_000;
  it.each([
    [0, 'just now'],
    [minute, '1 minute ago'],
    [59 * minute, '59 minutes ago'],
    [60 * minute, '1 h ago'],
    [3 * 1440 * minute, '3 d ago'],
    // The server has not answered yet.
    [-Infinity, 'just now']
  ])('%d ms → %s', (past, text) => expect(agoIn(ENGLISH_PLANNER.pages.notes, 10 ** 12 - past, 10 ** 12)).toBe(text));
});
