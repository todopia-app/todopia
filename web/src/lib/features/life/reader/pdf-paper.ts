import type { PdfBook } from "../../../life/reading/pdf";
import { TextIndex } from "../../../life/reading/text-index";
import type { Spot, Target } from "../../../life/reading/types";
import type { Box, Opening, Paper, Sheet } from "./paper";
import type { ReaderSettings } from "./settings";

// The pages of a PDF on paper. A page is drawn once for a size and kept for a while; a sheet gets a copy of it, its words and links
// over it. Two pages lie as in a book: the first one alone, on the right.

interface Leaf {
  el: HTMLElement;
  page: number | null;
  words: HTMLElement | null;
  /** Its words are all there. */
  index: TextIndex | null;
}
interface PdfSheet extends Sheet {
  leaves: Leaf[];
}
/** What of a page is shown, in shares of it. */
interface Cut {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const WHOLE: Cut = { left: 0, top: 0, right: 1, bottom: 1 };
/** Drawn pages: what is open, and two openings around it. */
const KEPT = 8;

export class PdfPaper implements Paper {
  #box: Box = { width: 1, height: 1, top: 0, bottom: 0, double: false };
  #zoom = 1;
  #trim = false;
  #pad = 0;
  readonly #sheets: PdfSheet[] = [];
  readonly #drawn = new Map<string, Promise<HTMLCanvasElement>>();
  readonly #cuts = new Map<number, Promise<Cut>>();

  constructor(
    readonly book: PdfBook,
    /** The words of a page have come, for what is marked on them. */
    private readonly onwords: () => void = () => {},
  ) {}

  sheet(): Sheet {
    const el = document.createElement("div");
    el.className = "sheet pdf";
    const leaves = [0, 1].map(() => {
      const leaf = document.createElement("div");
      leaf.className = "leaf";
      el.append(leaf);
      return { el: leaf, page: null, words: null, index: null };
    });
    const sheet: PdfSheet = { el, leaves, at: null };
    this.#sheets.push(sheet);
    return sheet;
  }

  layout(box: Box, { zoom, trim, margin }: ReaderSettings): void {
    this.#box = box;
    this.#zoom = zoom;
    this.#trim = trim;
    // A page has margins of its own: of ours a little is enough.
    this.#pad = Math.min(margin / 3, 24);
    this.#drawn.clear();
    for (const sheet of this.#sheets) {
      sheet.at = null;
      sheet.el.classList.toggle("double", box.double);
      sheet.el.classList.toggle("zoomed", zoom > 1);
      Object.assign(sheet.el.style, { paddingTop: `${box.top}px`, paddingBottom: `${box.bottom}px` });
      for (const leaf of sheet.leaves) leaf.page = null;
    }
  }

  open(sheet: Sheet, { s }: Target): Promise<Opening> {
    return Promise.resolve(this.#show(sheet as PdfSheet, this.#first(Math.min(Math.max(0, s), this.book.pages - 1))));
  }

  step(sheet: Sheet, { s }: Opening, by: 1 | -1): Opening | null {
    const to = by > 0 ? this.#after(s) : s - 1;
    return to < 0 || to >= this.book.pages ? null : this.#show(sheet as PdfSheet, this.#first(to));
  }

  mirror(sheet: Sheet, as: Sheet): void {
    if (as.at) this.#show(sheet as PdfSheet, as.at.s);
  }

  from(sheet: Sheet): Spot {
    return { s: sheet.at?.s ?? 0, o: 0 };
  }
  to(sheet: Sheet): Spot {
    return { s: this.#after(sheet.at?.s ?? 0), o: 0 };
  }
  inside(): number {
    return 0;
  }
  left(): null {
    return null;
  }
  texts(sheet: Sheet): { s: number; index: TextIndex }[] {
    return (sheet as PdfSheet).leaves.flatMap(({ page, index }) => (page !== null && index ? [{ s: page, index }] : []));
  }

  close(): void {
    this.#drawn.clear();
    this.book.close();
  }

  /** The first page of the opening a page is in. */
  #first(page: number): number {
    return this.#box.double && page > 0 && page % 2 === 0 ? page - 1 : page;
  }
  #after(first: number): number {
    return first + (this.#box.double && first > 0 ? 2 : 1);
  }

  #show(sheet: PdfSheet, first: number): Opening {
    sheet.at = { s: first, n: 0 };
    sheet.el.scrollTo?.(0, 0);
    // The first page is a book's front: it has nothing on its left.
    const pages = !this.#box.double ? [first, null] : first === 0 ? [null, 0] : [first, first + 1];
    sheet.leaves.forEach((leaf, i) => {
      const page = pages[i] ?? null;
      const shown = page !== null && page < this.book.pages ? page : null;
      if (leaf.page !== shown || shown === null) void this.#fill(leaf, shown);
    });
    for (const near of [this.#after(first), this.#after(first) + 1, first - 1, first - 2]) if (near >= 0 && near < this.book.pages) void this.#scale(near).then((scale) => this.#draw(near, scale), () => {});
    return sheet.at;
  }

  async #scale(page: number): Promise<number> {
    const { width, height } = await this.book.size(page);
    const cut = await this.#cutOf(page);
    const { double, top, bottom, width: across, height: down } = this.#box;
    const room = { width: (double ? across / 2 : across) - (double ? 1 : 2) * this.#pad, height: down - top - bottom };
    return Math.min(room.width / (width * (cut.right - cut.left)), room.height / (height * (cut.bottom - cut.top))) * this.#zoom;
  }

  async #fill(leaf: Leaf, page: number | null): Promise<void> {
    leaf.page = page;
    leaf.index = leaf.words = null;
    leaf.el.replaceChildren();
    if (page === null) return;
    try {
      const [{ width, height }, cut, scale] = await Promise.all([this.book.size(page), this.#cutOf(page), this.#scale(page)]);
      if (leaf.page !== page) return;
      const [w, h] = [width * scale, height * scale];
      const sheet = document.createElement("div");
      sheet.className = "pdf-page";
      Object.assign(sheet.style, { width: `${w}px`, height: `${h}px`, left: `${-cut.left * w}px`, top: `${-cut.top * h}px` });
      const frame = document.createElement("div");
      frame.className = "pdf-frame";
      Object.assign(frame.style, { width: `${w * (cut.right - cut.left)}px`, height: `${h * (cut.bottom - cut.top)}px` });
      frame.append(sheet);
      leaf.el.replaceChildren(frame);

      const drawn = await this.#draw(page, scale);
      if (leaf.page !== page || !frame.isConnected) return;
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [drawn.width, drawn.height];
      canvas.getContext("2d")!.drawImage(drawn, 0, 0);
      const words = document.createElement("div");
      words.className = "textLayer";
      sheet.append(canvas, words);
      await this.book.lay(page, scale, words);
      if (leaf.page !== page) return;
      leaf.words = words;
      leaf.index = new TextIndex(words);
      for (const { box, to } of await this.book.links(page)) {
        const link = document.createElement("a");
        link.className = "pdf-link";
        if (typeof to === "string") Object.assign(link, { href: to, target: "_blank", rel: "noopener noreferrer nofollow" });
        else link.dataset.page = String(to);
        Object.assign(link.style, { left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` });
        sheet.append(link);
      }
      this.onwords();
    } catch (error) {
      console.warn(`reader: page ${page + 1} cannot be drawn`, error);
    }
  }

  #draw(page: number, scale: number): Promise<HTMLCanvasElement> {
    const sharp = scale * Math.min(devicePixelRatio || 1, 3);
    const key = `${page}@${sharp}`;
    let drawn = this.#drawn.get(key);
    if (drawn) this.#drawn.delete(key);
    else drawn = this.book.draw(page, sharp);
    this.#drawn.set(key, drawn);
    drawn.catch(() => this.#drawn.delete(key));
    while (this.#drawn.size > KEPT) this.#drawn.delete(this.#drawn.keys().next().value!);
    return drawn;
  }

  /**
   * What of a page is shown when its margins are cut. All pages are cut alike, by what a few of them have on them, or the letters
   * would grow and shrink from one to the next; a page that has more is shown as far as it goes.
   */
  async #cutOf(page: number): Promise<Cut> {
    if (!this.#trim) return WHOLE;
    const { pages } = this.book;
    const some = Array.from({ length: Math.min(6, pages) }, (_, i) => Math.floor(((i + 0.5) * pages) / Math.min(6, pages)));
    const cuts = await Promise.all([...some, page].map((one) => this.#inked(one)));
    const seen = cuts.filter((cut) => cut !== WHOLE);
    if (!seen.length || cuts.at(-1) === WHOLE) return WHOLE;
    return { left: Math.min(...seen.map(({ left }) => left)), top: Math.min(...seen.map(({ top }) => top)), right: Math.max(...seen.map(({ right }) => right)), bottom: Math.max(...seen.map(({ bottom }) => bottom)) };
  }
  /** What of it is more than white, seen on a small picture of it, with a little air left around. */
  #inked(page: number): Promise<Cut> {
    let cut = this.#cuts.get(page);
    if (!cut) this.#cuts.set(page, (cut = this.book.size(page).then(({ width }) => this.book.draw(page, 200 / width)).then(cutOf, () => WHOLE)));
    return cut;
  }
}

const AIR = 0.02;

export function cutOf(canvas: HTMLCanvasElement): Cut {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (data[at]! > 242 && data[at + 1]! > 242 && data[at + 2]! > 242) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  // An empty page is shown whole, and so is one with nothing but a number on it.
  if (right - left < width * 0.3 || bottom - top < height * 0.3) return WHOLE;
  return { left: Math.max(0, left / width - AIR), top: Math.max(0, top / height - AIR), right: Math.min(1, (right + 1) / width + AIR), bottom: Math.min(1, (bottom + 1) / height + AIR) };
}
