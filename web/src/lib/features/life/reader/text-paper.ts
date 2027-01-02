import { BOOK_ROOT } from "../../../life/reading/book-css";
import { TextIndex } from "../../../life/reading/text-index";
import type { Chapter, Spot, Target, TextBook } from "../../../life/reading/types";
import type { Box, Opening, Paper, Sheet } from "./paper";
import type { ReaderSettings } from "./settings";

// A text on paper: a section stands in CSS columns, one a page, and a sheet moves along them. So a turn inside a section
// lays nothing out; only another section, another size or another look does, once a sheet.

interface TextSheet extends Sheet {
  flow: HTMLElement;
  s: number;
  /** 0: they have to be counted again. */
  columns: number;
  length: number;
  index: TextIndex | null;
}

/** The longest line that is easy to come back from, in sizes of the text. */
const LONGEST_LINE = 36;

export class TextPaper implements Paper {
  #width = 0;
  #double = false;
  readonly #sheets: TextSheet[] = [];
  readonly #css = new CSSStyleSheet();
  /** How often a section was laid out, for the test that counts it. */
  laid = 0;

  constructor(readonly book: TextBook) {
    this.#css.replaceSync(book.css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.#css];
  }

  sheet(): Sheet {
    const el = document.createElement("div");
    el.className = "sheet";
    const flow = document.createElement("div");
    flow.className = BOOK_ROOT.slice(1);
    if (this.book.lang) flow.lang = this.book.lang;
    el.append(flow);
    const sheet: TextSheet = { el, flow, at: null, s: -1, columns: 0, length: 0, index: null };
    this.#sheets.push(sheet);
    return sheet;
  }

  layout({ width, height, top, bottom, double }: Box, { size, margin }: ReaderSettings, read: Sheet): void {
    this.#double = double;
    // Whole pixels: a column a fraction off is a page off after a hundred of them.
    this.#width = Math.floor(double ? width / 2 : width);
    const line = Math.max(60, Math.min(this.#width - 2 * margin, LONGEST_LINE * size));
    const text = Math.floor(line);
    const gap = this.#width - text;
    for (const sheet of this.#sheets) {
      sheet.at = null;
      sheet.columns = 0;
      // Empty, or all three would be laid out anew for the one that is seen.
      if (sheet !== read) this.#empty(sheet);
      Object.assign(sheet.flow.style, {
        left: `${Math.floor(gap / 2)}px`,
        top: `${top}px`,
        width: `${double ? 2 * text + gap : text}px`,
        height: `${Math.max(40, height - top - bottom)}px`,
        columnWidth: `${text}px`,
        columnGap: `${gap}px`,
      });
      sheet.flow.style.setProperty("--page-h", `${Math.max(40, height - top - bottom)}px`);
    }
  }

  async open(on: Sheet, target: Target): Promise<Opening> {
    const sheet = on as TextSheet;
    const s = Math.min(Math.max(0, target.s), this.book.weights.length - 1);
    if (sheet.s !== s) this.#put(sheet, s, await this.#chapter(s));
    else if (!sheet.columns) this.#measure(sheet);
    const column = "id" in target ? this.#columnOfId(sheet, target.id) : this.#columnOf(sheet, "o" in target ? target.o : Math.floor(target.share * sheet.length));
    return this.#show(sheet, Math.floor(column / this.#across));
  }

  step(on: Sheet, { s, n }: Opening, by: 1 | -1): Opening | null | Promise<Opening | null> {
    const sheet = on as TextSheet;
    const inSection = (chapter?: Chapter): Opening | null => {
      if (chapter) this.#put(sheet, s, chapter);
      const to = n + by;
      if (to >= 0 && to < this.#openings(sheet)) return this.#show(sheet, to);
      return null;
    };
    const beyond = async (): Promise<Opening | null> => {
      const next = s + by;
      if (next < 0 || next >= this.book.weights.length) return null;
      if (sheet.s !== next) this.#put(sheet, next, await this.#chapter(next));
      return this.#show(sheet, by > 0 ? 0 : this.#openings(sheet) - 1);
    };
    // A sheet that already has the next section would lose it to find out that this one is over.
    const other = this.#sheets.find((one) => one !== sheet && one.s === s);
    if (other && (n + by < 0 || n + by >= this.#openings(other))) return beyond();
    if (sheet.s === s) return inSection() ?? beyond();
    return this.#chapter(s).then(inSection).then((to) => to ?? beyond());
  }

  mirror(on: Sheet, as: Sheet): void {
    const [sheet, model] = [on as TextSheet, as as TextSheet];
    if (!model.at) return;
    if (sheet.s !== model.s) {
      sheet.flow.replaceChildren(...[...model.flow.childNodes].map((node) => node.cloneNode(true)));
      Object.assign(sheet, { s: model.s, columns: model.columns, length: model.length, index: null });
      this.laid++;
    }
    this.#show(sheet, model.at.n);
  }

  from(on: Sheet): Spot {
    const sheet = on as TextSheet;
    return { s: sheet.s, o: this.#firstIn(sheet, (sheet.at?.n ?? 0) * this.#across) };
  }
  to(on: Sheet): Spot {
    const sheet = on as TextSheet;
    const next = ((sheet.at?.n ?? 0) + 1) * this.#across;
    return next < sheet.columns ? { s: sheet.s, o: this.#firstIn(sheet, next) } : { s: sheet.s + 1, o: 0 };
  }
  inside(sheet: Sheet, { o }: Spot): number {
    const { length } = sheet as TextSheet;
    return length ? o / length : 0;
  }
  left(on: Sheet): number {
    const sheet = on as TextSheet;
    return this.#openings(sheet) - 1 - (sheet.at?.n ?? 0);
  }
  texts(on: Sheet): { s: number; index: TextIndex }[] {
    const sheet = on as TextSheet;
    return sheet.s < 0 ? [] : [{ s: sheet.s, index: this.#indexOf(sheet) }];
  }

  close(): void {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== this.#css);
    this.book.close();
  }

  get #across(): number {
    return this.#double ? 2 : 1;
  }
  #openings(sheet: TextSheet): number {
    return Math.max(1, Math.ceil(sheet.columns / this.#across));
  }
  #indexOf(sheet: TextSheet): TextIndex {
    return (sheet.index ??= new TextIndex(sheet.flow));
  }

  /** A section that cannot be read is an empty page, and the book goes on behind it. */
  #chapter(s: number): Promise<Chapter> {
    return this.book.load(s).catch((error: unknown) => {
      console.warn(`reader: section ${s} cannot be read`, error);
      return { root: document.createElement("div"), length: 0 };
    });
  }

  #empty(sheet: TextSheet): void {
    sheet.flow.replaceChildren();
    sheet.index = null;
    sheet.s = -1;
  }
  #put(sheet: TextSheet, s: number, chapter: Chapter): void {
    sheet.flow.replaceChildren(chapter.root.cloneNode(true));
    Object.assign(sheet, { s, length: chapter.length, index: null });
    this.#measure(sheet);
  }
  #measure(sheet: TextSheet): void {
    sheet.flow.style.transform = "";
    sheet.columns = Math.max(1, Math.ceil((sheet.flow.scrollWidth - 1) / this.#width));
    this.laid++;
  }

  #show(sheet: TextSheet, n: number): Opening {
    const at = { s: sheet.s, n: Math.min(Math.max(0, n), this.#openings(sheet) - 1) };
    sheet.at = at;
    sheet.flow.style.transform = `translateX(${-at.n * this.#across * this.#width}px)`;
    return at;
  }

  /** The column a box of the text is in. The page's own scale and turn do not count: both are measured alike. */
  #columnAt(sheet: TextSheet, box: DOMRect): number {
    return Math.max(0, Math.floor((box.left - sheet.flow.getBoundingClientRect().left + 1) / this.#width));
  }
  /** Where a character stands; letters that are not drawn (a space at a line's end) stand where the next one does. */
  #columnOf(sheet: TextSheet, offset: number, tries = 40): number {
    const index = this.#indexOf(sheet);
    for (let at = Math.min(offset, index.length - 1); at < index.length && tries-- > 0; at++) {
      const box = index.range(at, at + 1)?.getClientRects()[0];
      if (box) return this.#columnAt(sheet, box);
    }
    return offset >= index.length - 1 ? sheet.columns - 1 : this.#columnOfNode(sheet, offset);
  }
  /** After many undrawn letters: the next text that is drawn at all. */
  #columnOfNode(sheet: TextSheet, offset: number): number {
    const index = this.#indexOf(sheet);
    const node = index.point(offset)?.node;
    for (let i = node ? index.nodes.indexOf(node) + 1 : 0; i < index.nodes.length; i++) {
      const range = document.createRange();
      range.selectNodeContents(index.nodes[i]!);
      const box = range.getClientRects()[0];
      if (box) return this.#columnAt(sheet, box);
    }
    return sheet.columns - 1;
  }
  #columnOfId(sheet: TextSheet, id: string): number {
    const element = sheet.flow.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!element) return 0;
    const box = element.getClientRects()[0];
    return box ? this.#columnAt(sheet, box) : this.#columnOf(sheet, this.#indexOf(sheet).offset(element, 0));
  }
  /** The first character of a column: the text goes only forward through them. */
  #firstIn(sheet: TextSheet, column: number): number {
    if (column <= 0) return 0;
    let [low, high] = [0, this.#indexOf(sheet).length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#columnOf(sheet, middle) >= column) high = middle;
      else low = middle + 1;
    }
    return low;
  }
}
