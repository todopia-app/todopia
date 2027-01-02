import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { epub, paragraphs } from '../../../../../../test/books';
import { openPage } from '../../../../../../test/life-harness';
import type { Book } from '../../../../life/domain/types';
import { PictureError } from '../../../../life/photos';
import type { Photos } from '../../../../life/planner.svelte';

const book = (title: string, shelf: Book['shelf'], more: Partial<Book> = {}): Book => ({ id: title.toLowerCase(), title, author: 'Somebody', c: '#2b9482', art: 'hill', shelf, page: shelf === 'done' ? 100 : 0, pages: 100, stars: 0, ...more });
const books = [book('Emma', 'now', { page: 40 }), book('Walden', 'want'), book('Ulysses', 'want'), book('Dracula', 'want'), book('Hamlet', 'done')];
const known = { keepsakes: { 'last-page': '2026-01-01' } };
const DOT = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const picture = (type = 'image/png') => new File(['x'], 'cover.png', { type });
const keeper = () => ({ add: vi.fn<Photos['add']>(async () => ({ id: 'cover-1', ar: 0.7 })), addFrom: vi.fn<Photos['addFrom']>(async () => ({ id: 'cover-2', ar: 0.7 })), url: vi.fn<Photos['url']>(async () => DOT) });

/** Three shelves with a few books. */
const open = (photos: Photos = keeper()) => openPage('library', { as: 'blank', state: { books, ...known }, photos });
type Opened = Awaited<ReturnType<typeof open>>;
const shelves = ({ planner }: Opened) => (['now', 'want', 'done'] as const).map((shelf) => planner.s.books.filter((one) => one.shelf === shelf).map(({ title }) => title).join(' '));
const START = ['Emma', 'Walden Ulysses Dracula', 'Hamlet'];

const stand = (title: string) => document.querySelector<HTMLElement>(`[data-book="${title.toLowerCase()}"]:not(.away)`)!;
const cover = (title: string) => page.getByRole('button', { name: title, exact: true });
const pointer = (target: EventTarget, type: string, { x, y }: { x: number; y: number }) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, button: 0 }));
const middle = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
/** Holds a book over a place, without letting it go. */
function hold(title: string, over: { x: number; y: number }) {
  pointer(stand(title), 'pointerdown', middle(stand(title)));
  pointer(window, 'pointermove', over);
}
/** Letting go also sends a click, as a browser does; the page swallows it. */
function drop(at: { x: number; y: number }, on: Element = document.body) {
  pointer(window, 'pointerup', at);
  (on as HTMLElement).click();
}

// Books slide in and dialogs rise: every click would wait for that.
const still = document.createElement('style');
still.textContent = '.pp * { animation: none !important; }';
beforeAll(() => void document.head.append(still));
afterAll(() => still.remove());

describe('library', () => {
  it('shows the shelves and opens a book', async () => {
    await openPage('library');
    await expect.element(page.getByText(/8 read, 4 waiting/)).toBeVisible();
    await cover('Walden').click();
    await expect.element(page.getByRole('dialog').getByText('Page 58 of 352')).toBeVisible();
  });

  it('chooses one of the waiting books', async () => {
    const { planner } = await openPage('library');
    await page.getByRole('button', { name: 'Choose for me' }).click();
    await expect.element(page.getByRole('dialog'), { timeout: 8000 }).toBeVisible();
    const title = page.getByRole('dialog').getByRole('heading').element().textContent;
    expect(planner.s.books.filter((one) => one.shelf === 'want').map((one) => one.title)).toContain(title);
  });

  it('starts with one book on a new account', async () => {
    await openPage('library', { as: 'blank' });
    await page.getByRole('button', { name: 'Add a book' }).click();
    await page.getByPlaceholder('Title').fill('Emma');
    await page.getByRole('dialog').getByRole('button', { name: 'Add book' }).click();
    await expect.element(cover('Emma')).toBeVisible();
    await expect.element(page.getByText(/0 read, 1 waiting/)).toBeVisible();
  });
});

describe('carrying a book', () => {
  // A drag that is still held would take the next test's click.
  afterEach(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));

  it('to another shelf with the mouse: it lands where the gap stood, and does not open', async () => {
    const opened = await open();
    await expect.element(cover('Emma')).toBeVisible();
    await userEvent.dragAndDrop(cover('Emma'), cover('Ulysses'), { targetPosition: { x: 4, y: 40 } });
    expect(shelves(opened)).toEqual(['', 'Walden Emma Ulysses Dracula', 'Hamlet']);
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(page.getByText('Drag a book here')).toBeVisible();
    await expect.element(page.getByRole('status').filter({ hasText: 'Emma: Want to read, 2' })).toBeInTheDocument();
  });

  it('along its own shelf', async () => {
    const opened = await open();
    await expect.element(cover('Walden')).toBeVisible();
    const { right, top } = stand('Dracula').getBoundingClientRect();
    hold('Walden', { x: right + 20, y: top + 30 });
    await expect.poll(() => document.querySelectorAll('.gap').length).toBe(1);
    drop({ x: right + 20, y: top + 30 });
    expect(shelves(opened)).toEqual(['Emma', 'Ulysses Dracula Walden', 'Hamlet']);
  });

  it('to the finished ones finishes it, and back from there opens it again', async () => {
    const opened = await open();
    const { planner } = opened;
    await expect.element(cover('Hamlet')).toBeVisible();
    hold('Emma', middle(stand('Hamlet')));
    drop(middle(stand('Hamlet')));
    expect(planner.s.books.find(({ id }) => id === 'emma')).toMatchObject({ shelf: 'done', page: 100, done: '2026-12-27' });
    await expect.element(page.getByText('Drag a book here')).toBeVisible();
    const empty = middle(document.querySelector('.r-now')!);
    hold('Emma', empty);
    drop(empty);
    expect(planner.s.books.find(({ id }) => id === 'emma')).toMatchObject({ shelf: 'now', page: 0 });
  });

  it('Escape puts it back', async () => {
    const opened = await open();
    await expect.element(cover('Emma')).toBeVisible();
    hold('Emma', middle(stand('Dracula')));
    await expect.poll(() => document.querySelector('.flying')).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.flying, .gap')).toBeNull();
    pointer(window, 'pointerup', middle(stand('Dracula')));
    expect(shelves(opened)).toEqual(START);
  });

  /** The book in the air, without its tilt: where it is drawn from. */
  const flying = () => new DOMMatrix(getComputedStyle(document.querySelector('.flying')!).transform);
  const bookOn = (title: string) => stand(title).querySelector<HTMLElement>('.cover, .spine')!;
  /** Everything that stands on the shelves and the shelves themselves, at rest. */
  const heights = () => [...document.querySelectorAll<HTMLElement>('.lib > *:not(.flying)')].map(({ offsetTop, offsetHeight }) => [offsetTop, offsetHeight]);
  const inOrder = (rack: string) =>
    [...document.querySelectorAll<HTMLElement>(`.${rack} .stand:not(.away)`)].sort((a, b) => a.offsetLeft - b.offsetLeft).map((one) => (one.matches('.gap') ? '_' : one.dataset.book!)).join(' ');
  const settled = () => expect.poll(() => document.querySelector('.flying')).toBeNull();

  it('leaves one empty place for it, under the hand, and draws nothing there', async () => {
    await open();
    await expect.element(cover('Emma')).toBeVisible();
    hold('Emma', middle(bookOn('Ulysses')));
    await expect.poll(() => inOrder('r-want')).toBe('walden _ ulysses dracula');
    expect(inOrder('r-now')).toBe('');
    const gap = document.querySelectorAll<HTMLElement>('.gap');
    expect(gap).toHaveLength(1);
    // The gap has the size the book has on this shelf, and nothing of it is seen.
    expect(gap[0]!.offsetWidth).toBe(stand('Walden').offsetWidth);
    expect([...gap[0]!.children].every((one) => getComputedStyle(one).visibility === 'hidden')).toBe(true);
    for (const one of [gap[0]!, gap[0]!.closest('.rack')!, gap[0]!.closest('.board')!]) {
      const { backgroundColor, boxShadow, borderStyle, outlineStyle } = getComputedStyle(one);
      expect([backgroundColor, boxShadow, borderStyle, outlineStyle]).toEqual(['rgba(0, 0, 0, 0)', 'none', 'none', 'none']);
    }
    await userEvent.keyboard('{Escape}');
  });

  it('closes the old gap when a new one opens, in both directions', async () => {
    await open();
    await expect.element(cover('Walden')).toBeVisible();
    const [first, , last] = ['Walden', 'Ulysses', 'Dracula'].map((title) => middle(bookOn(title))) as [{ x: number; y: number }, unknown, { x: number; y: number }];
    hold('Walden', first);
    expect(inOrder('r-want')).toBe('_ ulysses dracula');
    pointer(window, 'pointermove', last);
    await expect.poll(() => inOrder('r-want')).toBe('ulysses dracula _');
    pointer(window, 'pointermove', first);
    await expect.poll(() => inOrder('r-want')).toBe('_ ulysses dracula');
    await userEvent.keyboard('{Escape}');
  });

  it('never moves a shelf, whatever the book is carried over', async () => {
    await open();
    await expect.element(cover('Emma')).toBeVisible();
    const rest = heights();
    hold('Emma', middle(bookOn('Emma')));
    for (const over of ['Walden', 'Dracula', 'Hamlet', 'Ulysses']) {
      pointer(window, 'pointermove', middle(bookOn(over)));
      await expect.poll(() => document.querySelector('.r-now .gap')).toBeNull();
      expect(heights()).toEqual(rest);
    }
    drop(middle(bookOn('Ulysses')));
    await settled();
    expect(heights()).toEqual(rest);
  });

  it('keeps the point that was taken hold of under the pointer', async () => {
    await open();
    await expect.element(cover('Dracula')).toBeVisible();
    const { left, top } = bookOn('Dracula').getBoundingClientRect();
    const from = { x: left + 20, y: top + 30 };
    pointer(stand('Dracula'), 'pointerdown', from);
    for (const by of [{ x: 7, y: 3 }, { x: -240, y: -90 }, { x: 130, y: 160 }]) {
      pointer(window, 'pointermove', { x: from.x + by.x, y: from.y + by.y });
      // At once, not a frame or an easing later.
      expect(flying().m41).toBeCloseTo(left + by.x, 0);
      expect(flying().m42).toBeCloseTo(top + by.y, 0);
    }
    await userEvent.keyboard('{Escape}');
  });

  it('keeps its own picture in the hand and after it', async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 7, height: 10 });
    canvas.getContext('2d')!.fillRect(0, 0, 7, 10);
    const address = URL.createObjectURL(await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!))));
    const opened = await open({ ...keeper(), url: async () => address });
    opened.planner.upd('books', 'walden', { cover: 'cover-1' });
    await expect.poll(() => stand('Walden').querySelector('img')?.naturalWidth).toBe(7);
    hold('Walden', middle(bookOn('Dracula')));
    const pictures = () => [...document.querySelectorAll<HTMLImageElement>('.flying .front, [data-book=walden]:not(.away) .front')].map((front) => {
      const image = front.querySelector('img');
      return image !== null && image.complete && image.naturalWidth === 7 && getComputedStyle(image).opacity === '1';
    });
    // In the very turn it is picked up in, and in the one it is let go in.
    expect(pictures()).toEqual([true, true]);
    drop(middle(bookOn('Dracula')));
    await expect.poll(() => shelves(opened)[1]).toBe('Ulysses Dracula Walden');
    expect(pictures()).toEqual([true, true]);
    await settled();
    expect(pictures()).toEqual([true]);
  });

  it('changes the planner once, when it is let go, and not at all where it was', async () => {
    const { planner } = await open();
    await expect.element(cover('Emma')).toBeVisible();
    const set = vi.spyOn(planner, 'set');
    hold('Emma', middle(bookOn('Ulysses')));
    pointer(window, 'pointermove', middle(bookOn('Dracula')));
    pointer(window, 'pointermove', middle(bookOn('Hamlet')));
    pointer(window, 'pointermove', middle(bookOn('Ulysses')));
    expect(set).not.toHaveBeenCalled();
    drop(middle(bookOn('Ulysses')));
    expect(set).toHaveBeenCalledOnce();
    await settled();
    hold('Hamlet', middle(bookOn('Hamlet')));
    drop(middle(bookOn('Hamlet')));
    await settled();
    expect(set).toHaveBeenCalledOnce();
  });

  it('comes back when it is let go beside the shelves', async () => {
    const opened = await open();
    await expect.element(cover('Walden')).toBeVisible();
    const away = { x: -60, y: middle(stand('Walden')).y };
    hold('Walden', middle(bookOn('Dracula')));
    pointer(window, 'pointermove', away);
    await expect.poll(() => inOrder('r-want')).toBe('_ ulysses dracula');
    drop(away);
    await settled();
    expect(shelves(opened)).toEqual(START);
  });

  it('another one can be taken while the first still glides, and the first one again', async () => {
    const opened = await open();
    await expect.element(cover('Emma')).toBeVisible();
    hold('Emma', middle(bookOn('Dracula')));
    drop(middle(bookOn('Dracula')));
    hold('Hamlet', middle(document.querySelector('.r-now')!));
    expect(document.querySelectorAll('.flying').length).toBe(2);
    drop(middle(document.querySelector('.r-now')!));
    hold('Hamlet', middle(document.querySelector('.r-now')!));
    drop(middle(document.querySelector('.r-now')!));
    await settled();
    expect(shelves(opened)).toEqual(['Hamlet', 'Walden Ulysses Emma Dracula', '']);
    for (const title of ['Hamlet', 'Emma']) await expect.element(cover(title)).toBeVisible();
  });

  it('goes on along the next board of a full shelf, and the shelf keeps that board until it is let go', async () => {
    const { planner } = await openPage('library', { as: 'blank', state: { books: [book('Emma', 'now'), book('a', 'want')], ...known }, size: [860, 900] });
    await expect.element(cover('Emma')).toBeVisible();
    // As many as one board holds.
    const shelf = document.querySelector('.r-want')!;
    const between = parseFloat(getComputedStyle(shelf).columnGap);
    const room = Math.floor((shelf.clientWidth - 2 * stand('a').offsetLeft + between) / (stand('a').offsetWidth + between));
    const many = Array.from({ length: room }, (_, index) => book(String.fromCharCode(97 + index), 'want'));
    planner.set({ books: [book('Emma', 'now'), ...many] });
    await expect.element(cover(many.at(-1)!.title)).toBeVisible();
    expect(new Set(many.map(({ title }) => stand(title).offsetTop)).size).toBe(1);
    const rack = document.querySelector<HTMLElement>('.r-want')!;
    const before = rack.offsetHeight;
    hold('Emma', middle(bookOn('a')));
    await expect.poll(() => rack.offsetHeight).toBeGreaterThan(before);
    const grown = rack.offsetHeight;
    const books = many.map(({ title }) => stand(title));
    expect(new Set(books.map(({ offsetTop }) => offsetTop)).size).toBe(2);
    pointer(window, 'pointermove', middle(document.querySelector('.r-now')!));
    await expect.poll(() => document.querySelector('.r-now .gap')).not.toBeNull();
    expect(rack.offsetHeight).toBe(grown);
    await userEvent.keyboard('{Escape}');
    await settled();
    expect(rack.offsetHeight).toBe(before);
  });

  it('a press that goes nowhere opens the book', async () => {
    const opened = await open();
    await cover('Emma').click();
    await expect.element(page.getByRole('dialog', { name: 'Emma' })).toBeVisible();
    expect(shelves(opened)).toEqual(START);
  });

  it('with Alt and the arrow keys, and the focus goes along', async () => {
    const opened = await open();
    await expect.element(cover('Walden')).toBeVisible();
    cover('Walden').element().focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(shelves(opened)[1]).toBe('Ulysses Walden Dracula');
    await expect.element(cover('Walden')).toHaveFocus();
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(shelves(opened)).toEqual(['Walden Emma', 'Ulysses Dracula', 'Hamlet']);
    await expect.element(cover('Walden')).toHaveFocus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{ArrowDown}{/Alt}');
    expect(shelves(opened)).toEqual(['Emma', 'Ulysses Dracula', 'Walden Hamlet']);
    // Without Alt the arrows belong to the page.
    await userEvent.keyboard('{ArrowUp}');
    expect(shelves(opened)[2]).toBe('Walden Hamlet');
  });

  it('is not possible in a planner that can only be read', async () => {
    const opened = await open();
    opened.planner.locked = true;
    await expect.element(cover('Emma')).toBeVisible();
    hold('Emma', middle(stand('Dracula')));
    expect(document.querySelector('.flying')).toBeNull();
    drop(middle(stand('Dracula')));
    expect(shelves(opened)).toEqual(START);
  });
});

/** A file dragged in from the computer. */
function dragIn(on: Element, file: File) {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(file);
  for (const type of ['dragover', 'drop']) on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
}
const imageOn = (title: string) => stand(title).querySelector('img')?.getAttribute('src');

describe('a picture dropped on the shelves', () => {
  it('becomes the cover of the book under it', async () => {
    const photos = keeper();
    const { planner } = await open(photos);
    await expect.element(cover('Walden')).toBeVisible();
    dragIn(stand('Walden').querySelector('button')!, picture());
    await expect.poll(() => imageOn('Walden')).toBe(DOT);
    expect(planner.s.books.map(({ cover: id }) => id)).toEqual([undefined, 'cover-1', undefined, undefined, undefined]);
    expect(photos.add).toHaveBeenCalledOnce();
  });

  it('shows whose cover it would be by that book alone', async () => {
    await open();
    await expect.element(cover('Walden')).toBeVisible();
    const over = (on: Element, type = 'dragover', relatedTarget: Element | null = null) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(picture());
      on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, relatedTarget }));
    };
    const aimed = () => [...document.querySelectorAll<HTMLElement>('.aim')].map((one) => one.dataset.book);
    over(stand('Walden').querySelector('button')!);
    await expect.poll(aimed).toEqual(['walden']);
    expect(getComputedStyle(stand('Walden').querySelector('.front')!).outlineStyle).toBe('none');
    over(stand('Walden'), 'dragleave', stand('Ulysses'));
    over(stand('Ulysses').querySelector('button')!);
    await expect.poll(aimed).toEqual(['ulysses']);
    over(stand('Ulysses'), 'dragleave');
    await expect.poll(aimed).toEqual([]);
  });

  it('beside the books starts a new one with it', async () => {
    const { planner } = await open();
    await expect.element(cover('Walden')).toBeVisible();
    dragIn(document.querySelector('.lib h2')!, picture());
    await page.getByRole('dialog', { name: 'Add a book' }).getByRole('textbox', { name: 'Title' }).fill('Dune');
    await page.getByRole('dialog').getByRole('button', { name: 'Add book' }).click();
    expect(planner.s.books.find(({ title }) => title === 'Dune')).toMatchObject({ cover: 'cover-1', shelf: 'want' });
  });

  it('that is none changes nothing, and says so when it cannot be read', async () => {
    const photos = keeper();
    const { planner } = await open(photos);
    await expect.element(cover('Walden')).toBeVisible();
    dragIn(stand('Walden'), new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(photos.add).not.toHaveBeenCalled();
    photos.add.mockRejectedValueOnce(new PictureError('not-a-picture'));
    dragIn(stand('Walden'), picture());
    await expect.element(page.getByText('This file is not a picture.')).toBeVisible();
    expect(planner.s.books.every((one) => one.cover === undefined)).toBe(true);
  });
});

describe('the cover in the form', () => {
  const dialog = page.getByRole('dialog');
  const link = dialog.getByRole('textbox', { name: 'Link to a picture' });
  const edit = async (photos = keeper()) => {
    const opened = await open(photos);
    await cover('Walden').click();
    await dialog.getByRole('button', { name: 'Edit' }).click();
    await expect.element(page.getByRole('dialog', { name: 'Edit the book' })).toBeVisible();
    return { ...opened, photos, walden: () => opened.planner.s.books.find(({ id }) => id === 'walden')! };
  };
  const save = () => dialog.getByRole('button', { name: 'Save' }).click();

  it('is a file from this computer', async () => {
    const { walden, photos } = await edit();
    await userEvent.upload(document.querySelector<HTMLInputElement>('dialog input[type=file][accept^=image]')!, picture());
    await expect.element(dialog.getByRole('button', { name: 'Remove the picture' })).toBeVisible();
    expect(walden().cover).toBeUndefined();
    await save();
    expect(photos.add).toHaveBeenCalledOnce();
    expect(walden().cover).toBe('cover-1');
  });

  it('is a picture behind a link, with or without its https://', async () => {
    const { walden, photos } = await edit();
    await dialog.getByRole('button', { name: 'By link' }).click();
    await expect.element(link).toHaveFocus();
    await link.fill('example.com/walden.jpg');
    // Enter fetches the picture; it does not save the form.
    await userEvent.keyboard('{Enter}');
    await expect.element(dialog.getByRole('button', { name: 'Remove the picture' })).toBeVisible();
    expect(photos.addFrom).toHaveBeenCalledExactlyOnceWith('https://example.com/walden.jpg');
    await expect.element(link).not.toBeInTheDocument();
    await save();
    expect(walden().cover).toBe('cover-2');
  });

  it.each([['not-reached', 'There is no picture behind this link.'], ['offline', 'No connection: try the link again later, or choose a file.'], ['not-a-picture', 'This file is not a picture.']] as const)('says why a link gave no picture (%s), and keeps the link to be mended', async (reason, said) => {
    const { photos } = await edit();
    photos.addFrom.mockRejectedValueOnce(new PictureError(reason));
    await dialog.getByRole('button', { name: 'By link' }).click();
    await link.fill('https://example.com/none');
    await dialog.getByRole('button', { name: 'Get it' }).click();
    await expect.element(dialog.getByRole('alert')).toHaveTextContent(said);
    await expect.element(link).toHaveValue('https://example.com/none');
    await dialog.getByRole('button', { name: 'Get it' }).click();
    await expect.element(dialog.getByRole('button', { name: 'Remove the picture' })).toBeVisible();
    await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
  });

  it('is a picture that is pasted; pasted words go where they belong', async () => {
    const { walden, photos } = await edit();
    const paste = (fill: (data: DataTransfer) => void) => {
      const clipboardData = new DataTransfer();
      fill(clipboardData);
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(paste((data) => data.setData('text/plain', 'Walden Pond'))).toBe(false);
    expect(photos.add).not.toHaveBeenCalled();
    expect(paste((data) => data.items.add(picture()))).toBe(true);
    await expect.element(dialog.getByRole('button', { name: 'Remove the picture' })).toBeVisible();
    await save();
    expect(walden().cover).toBe('cover-1');
  });

  it('can be taken off again: the drawn one comes back', async () => {
    const { walden, planner } = await edit();
    await dialog.getByRole('button', { name: 'Close' }).click();
    planner.upd('books', 'walden', { cover: 'cover-1' });
    await dialog.getByRole('button', { name: 'Edit' }).click();
    await dialog.getByRole('button', { name: 'Remove the picture' }).click();
    await dialog.getByRole('button', { name: 'Sun', exact: true }).click();
    await save();
    expect(walden()).toMatchObject({ art: 'sun' });
    expect(walden().cover).toBeUndefined();
  });

  it('is only part of it: title, author, pages and shelf are changed there, too', async () => {
    const { walden, planner } = await edit();
    planner.upd('books', 'walden', { stars: 4 });
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Walden, or Life in the Woods');
    await dialog.getByRole('spinbutton', { name: 'Pages' }).fill('352');
    await dialog.getByRole('combobox', { name: 'Shelf' }).selectOptions('Finished');
    await save();
    expect(walden()).toMatchObject({ title: 'Walden, or Life in the Woods', author: 'Somebody', pages: 352, page: 352, shelf: 'done', stars: 4, done: '2026-12-27' });
    await expect.element(page.getByRole('dialog', { name: 'Walden, or Life in the Woods' })).toBeVisible();
  });
});

describe('a book of one\'s own', () => {
  const small = async (name = 'small.epub') => new File([await epub({ chapters: [paragraphs(20)] })], name);
  const choose = (file: File, input: Element) => {
    const data = new DataTransfer();
    data.items.add(file);
    (input as HTMLInputElement).files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const dropOn = (target: Element, file: File) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  };

  it('comes from a file with its name, author, pages and cover, and is read from its window', async () => {
    const { planner, read } = await open();
    choose(await small(), document.querySelector('input[type=file][multiple]')!);
    await cover('A Small Book').click();
    const book = planner.s.books[0]!;
    expect(book).toMatchObject({ title: 'A Small Book', author: 'Ann Author, Ben Second', shelf: 'want', page: 0, cover: 'cover-1', file: { type: 'epub', name: 'small.epub' } });
    expect(book.pages).toBeGreaterThan(2);
    await page.getByRole('dialog').getByRole('button', { name: 'Read', exact: true }).click();
    expect(read).toHaveBeenCalledExactlyOnceWith(book.id);
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });
  it('dropped on a book without a file is that book\'s, as far as it was read', async () => {
    const { planner } = await open();
    await expect.element(cover('Emma')).toBeVisible();
    dropOn(stand('Emma'), await small());
    await expect.poll(() => planner.s.books.find(({ id }) => id === 'emma')?.file?.type).toBe('epub');
    const emma = planner.s.books.find(({ id }) => id === 'emma')!;
    expect(emma).toMatchObject({ title: 'Emma', shelf: 'now', page: Math.round(emma.pages * 0.4) });
    expect(planner.s.books.length).toBe(books.length);
  });
  it('that is none is said to be none, and nothing is added', async () => {
    const { planner } = await open();
    choose(new File(['<!doctype html>'], 'page.epub'), document.querySelector('input[type=file][multiple]')!);
    await expect.element(page.getByText('This file is not a book we can open. EPUB, FB2, PDF and TXT are.')).toBeVisible();
    expect(planner.s.books.length).toBe(books.length);
  });
  it('fills an empty form, leaves what was written, and can be taken away', async () => {
    const { planner } = await open();
    await page.getByRole('button', { name: 'Book', exact: true }).click();
    const form = page.getByRole('dialog');
    await form.getByRole('textbox', { name: 'Title' }).fill('My title');
    choose(await small(), document.querySelector('dialog input[type=file][accept^=".epub"]')!);
    await expect.element(form.getByRole('button', { name: 'Remove the file small.epub' })).toBeVisible();
    await expect.element(form.getByRole('textbox', { name: 'Author' })).toHaveValue('Ann Author, Ben Second');
    await form.getByRole('button', { name: 'Add book' }).click();
    expect(planner.s.books[0]).toMatchObject({ title: 'My title', file: { type: 'epub' } });
    planner.readTo(planner.s.books[0]!.id, { page: 2, s: 0, o: 9 });
    await cover('My title').click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('button', { name: 'Remove the file small.epub' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    expect(planner.s.books.find(({ title }) => title === 'My title')).toMatchObject({ file: undefined, spot: undefined, page: 2 });
  });
});
