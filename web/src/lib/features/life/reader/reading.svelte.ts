import { tick, untrack } from "svelte";
import type { DeviceStorage } from "../../../life/device";
import type { Book, Mark } from "../../../life/domain/types";
import type { Planner } from "../../../life/planner.svelte";
import { bookmarksWithin, isQuote, LONGEST_QUOTE, marksOf, quoteAt } from "../../../life/reading/marks";
import { openBook, type OpenBook } from "../../../life/reading/open";
import { measureOf, opensAt, pageOfShare, sectionAt, shareOf, type Measure } from "../../../life/reading/place";
import { search, type Found } from "../../../life/reading/search";
import { readable } from "../../../life/reading/text-index";
import { BookError, type BookProblem, type QuoteColour, type Spot, type Target } from "../../../life/reading/types";
import { paint, wipe, type Passage } from "./ink";
import type { Box, Paper } from "./paper";
import { PdfPaper } from "./pdf-paper";
import { familyOf, readSettings, stepped, STEPS, writeSettings, type ReaderSettings, type Stepped } from "./settings";
import { Stage } from "./stage";
import { TextPaper } from "./text-paper";
import { Voice } from "./voice.svelte";

// Everything the reader knows and does, for both of its faces: the phone's and the computer's only show it (own books spec §5).

const isSame = (one: Spot, other: Spot): boolean => one.s === other.s && one.o === other.o;

/** Where the reader is, in the words of the page. */
export interface Place {
  from: Spot;
  to: Spot;
  /** Of the whole book, 0 to 1. */
  share: number;
  /** As people count: the first one is 1. */
  page: number;
  /** Turns until the chapter is over; null in a PDF. */
  left: number | null;
  /** The line of the contents it is under, or -1. */
  line: number;
  isFirst: boolean;
  isLast: boolean;
}

/** A passage that is selected, or a quote that was pressed. */
export interface Chosen {
  passage: Passage;
  text: string;
  mark?: Mark;
  /** On the screen. */
  box: { left: number; top: number; width: number; height: number };
}

export type ReaderState = { is: "opening"; share: number | null } | { is: "open" } | { is: "missing"; why: "offline" | "absent" } | { is: "broken"; why: BookProblem };

/** How long a page is looked at before it is written down. */
const SAVE_MS = 3_000;
/** Two pages need this much room, in pixels. */
const DOUBLE_FROM = 1_000;
const LOOKS: ReadonlySet<keyof ReaderSettings> = new Set(["font", "size", "weight", "line", "gap", "indent", "margin", "justify", "hyphens", "double", "zoom", "trim"]);

export interface ReadingOptions {
  planner: Planner;
  id: string;
  storage: DeviceStorage;
  device: { phone: boolean; still: boolean };
  /** What the bars take of the page, in pixels. */
  edges(): { top: number; bottom: number };
}

export class Reading {
  state = $state.raw<ReaderState>({ is: "opening", share: null });
  settings = $state.raw() as ReaderSettings;
  doc = $state.raw<OpenBook | null>(null);
  place = $state.raw<Place | null>(null);
  /** Where the reader was before a jump. */
  back = $state.raw<{ spot: Spot; page: number } | null>(null);
  chosen = $state.raw<Chosen | null>(null);
  /** A footnote, shown where it was asked for. */
  note = $state.raw<{ content: HTMLElement; box: Chosen["box"]; href: string } | null>(null);
  /** Turned past the last page. */
  isOver = $state(false);
  query = $state("");
  found = $state.raw<Found[]>([]);
  isSearching = $state(false);
  /** Which of them is looked at, or -1. */
  looked = $state(-1);
  spoken = $state.raw<Passage | null>(null);
  voice = $state.raw<Voice | null>(null);
  readonly marks: Mark[];

  readonly #o: ReadingOptions;
  #stage: Stage | null = null;
  #paper: Paper | null = null;
  #measure: Measure = { starts: [0, 1] };
  #host: HTMLElement | null = null;
  /** What a new size or look opens again. Not the page it came to: small steps to and fro would walk away. */
  #anchor: Target = { s: 0, o: 0 };
  #isTouched = false;
  #saving: ReturnType<typeof setTimeout> | undefined;
  #searching: AbortController | null = null;
  #layout = 0;
  #isClosed = false;
  #lock: WakeLockSentinel | null = null;
  readonly #stop = new AbortController();

  constructor(options: ReadingOptions) {
    this.#o = options;
    this.settings = readSettings(options.storage, options.device);
    this.marks = $derived(marksOf(options.planner.s.marks, options.id));
  }

  get book(): Book | undefined {
    return this.#o.planner.s.books.find(({ id }) => id === this.#o.id);
  }
  /** The stretch of speech the hyphens, the sentences and the voice go by. */
  get lang(): string {
    return (this.doc?.kind === "text" && this.doc.lang) || this.#guessed;
  }
  #guessed = navigator.language || "en";
  get isPdf(): boolean {
    return this.doc?.kind === "pdf";
  }
  get canMark(): boolean {
    return !this.#o.planner.locked;
  }
  readonly bookmarks = $derived.by(() => this.marks.filter((mark) => !isQuote(mark)));
  readonly quotes = $derived.by(() => this.marks.filter(isQuote));
  readonly isBookmarked = $derived.by(() => this.place !== null && bookmarksWithin(this.marks, this.place.from, this.place.to).length > 0);
  /** Where each line of the contents begins, as a share of the book: the slider's ticks. */
  readonly chapters = $derived.by(() => (this.doc?.toc ?? []).filter(({ depth }) => depth === 0).map(({ s }) => shareOf(this.#measure, s, 0)));

  /* ---------- Opening and closing ---------- */

  /** The book's page is there: fetches the file, opens it and shows the place it was left at. */
  async open(host: HTMLElement): Promise<void> {
    this.#host = host;
    const { book } = this;
    if (!book?.file) return void (this.state = { is: "missing", why: "absent" });
    this.state = { is: "opening", share: null };
    const answer = await this.#o.planner.files.read(book.file.id, (share) => (this.state = { is: "opening", share }));
    if (this.#isClosed) return;
    if ("missing" in answer) return void (this.state = { is: "missing", why: answer.missing });
    try {
      const doc = await openBook(answer.file, book.file.type);
      if (this.#isClosed) return doc.close();
      await this.#show(doc, host);
    } catch (error) {
      console.warn("reader: the book does not open", error);
      this.state = error instanceof BookError ? { is: "broken", why: error.reason } : { is: "missing", why: "offline" };
    }
  }

  async #show(doc: OpenBook, host: HTMLElement): Promise<void> {
    this.doc = doc;
    this.#measure = measureOf(doc.kind === "pdf" ? Array<number>(doc.pages).fill(1) : doc.weights);
    this.#paper = doc.kind === "pdf" ? new PdfPaper(doc, () => this.#paint()) : new TextPaper(doc);
    this.#stage = new Stage(host, this.#paper, {
      settings: () => this.settings,
      onmoved: () => this.#moved(),
      onend: (by) => by > 0 && (this.isOver = true),
      onpress: (x, event) => this.onpress?.(x, event),
    });
    if (doc.kind === "text" && !doc.lang) this.#guessed = await guessLanguage(doc);
    const at = opensAt(this.book!);
    this.#anchor = "share" in at ? sectionAt(this.#measure, at.share) : at;
    await this.#letters();
    if (this.#isClosed) return;
    await this.#lay();
    this.state = { is: "open" };
    this.voice = Voice.isHere
      ? new Voice({
          book: doc,
          lang: () => this.lang,
          settings: () => this.settings,
          onsentence: (passage) => void this.#follow(passage),
        })
      : null;

    const { signal } = this.#stop;
    const sizes = new ResizeObserver(() => this.#relay());
    sizes.observe(host);
    signal.addEventListener("abort", () => sizes.disconnect());
    // A slanted or a bold face is fetched when the first word of it is met, and its letters are wider.
    document.fonts.addEventListener("loadingdone", () => this.#relay(), { signal });
    document.addEventListener("selectionchange", () => this.#selecting(), { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") this.save();
        else void this.#wake();
      },
      { signal },
    );
    addEventListener("pagehide", () => this.save(), { signal });
    void this.#wake();
  }

  close(): void {
    if (this.#isClosed) return;
    this.save();
    this.#isClosed = true;
    this.#stop.abort();
    this.#searching?.abort();
    clearTimeout(this.#saving);
    clearTimeout(this.#selected);
    cancelAnimationFrame(this.#layout);
    this.voice?.close();
    void this.#lock?.release().catch(() => {});
    this.#stage?.close();
    wipe();
  }

  /** What a press on the page does; the page's face says it. */
  onpress: ((x: number, event: PointerEvent) => void) | undefined;

  /* ---------- Going ---------- */

  next(): void {
    this.#leave();
    void this.#stage?.turn(1);
  }
  previous(): void {
    this.#leave();
    void this.#stage?.turn(-1);
  }

  /** Goes somewhere else, and remembers from where. */
  async jump(to: Target): Promise<void> {
    const was = this.place;
    this.#leave();
    await this.#stage?.go(to);
    const is = this.place;
    if (was && is && !isSame(is.from, was.from)) this.back = { spot: was.from, page: was.page };
  }
  goToShare(share: number): Promise<void> {
    return this.jump(sectionAt(this.#measure, Math.min(share, 0.999999)));
  }
  goToLine(line: number): Promise<void> {
    const item = this.doc?.toc[line];
    return item ? this.jump(item.id === undefined ? { s: item.s, o: 0 } : { s: item.s, id: item.id }) : Promise.resolve();
  }
  goToMark({ s, o }: Mark): Promise<void> {
    return this.jump({ s, o });
  }
  async goBack(): Promise<void> {
    const { back } = this;
    this.back = null;
    this.#leave();
    if (back) await this.#stage?.go(back.spot);
  }

  /** Where the reader has been, one after another, and which of these places is open: ⌘Z and ⇧⌘Z walk here. */
  #trail: Spot[] = [];
  #step = 0;
  #walking: symbol | null = null;
  undo(): Promise<void> {
    return this.#walk(-1);
  }
  redo(): Promise<void> {
    return this.#walk(1);
  }
  async #walk(by: 1 | -1): Promise<void> {
    // A page in the air comes down first: it is a step too.
    this.#stage?.settle();
    const to = this.#trail[this.#step + by];
    if (!to) return;
    this.#step += by;
    this.#leave();
    if (this.back && isSame(this.back.spot, to)) this.back = null;
    const mine = (this.#walking = Symbol("walk"));
    await this.#stage?.go(to);
    if (this.#walking === mine) this.#walking = null;
  }
  /** Another place is a new step, and what was ahead is gone. A new size or a walk only says anew where the step is. */
  #track(from: Spot): void {
    const here = this.#trail[this.#step];
    if (here && isSame(here, from)) return;
    if (here && !this.#isLaying && !this.#walking) {
      this.#trail.length = ++this.#step;
      this.#trail.push(from);
    } else this.#trail[this.#step] = from;
  }

  #leave(): void {
    this.#isTouched = true;
    this.isOver = false;
    this.note = null;
    this.looked = -1;
    this.unchoose();
  }

  #moved(): void {
    const [stage, paper, doc] = [this.#stage, this.#paper, this.doc];
    if (!stage?.sheet.at || !paper || !doc) return;
    const from = paper.from(stage.sheet);
    const to = paper.to(stage.sheet);
    if (!this.#isLaying) this.#anchor = from;
    this.#track(from);
    const pages = this.book?.pages ?? 1;
    const share = shareOf(this.#measure, from.s, paper.inside(stage.sheet, from));
    const last = this.#measure.starts.length - 1;
    this.place = {
      from,
      to,
      share,
      page: doc.kind === "pdf" ? from.s + 1 : pageOfShare(share, pages) + 1,
      left: paper.left(stage.sheet),
      line: this.#lineAt(from),
      isFirst: from.s === 0 && from.o === 0,
      isLast: to.s >= last,
    };
    this.#paint();
    if (!this.#isTouched) return;
    clearTimeout(this.#saving);
    this.#saving = setTimeout(() => this.save(), SAVE_MS);
  }

  /** The last line of the contents that begins at or before a place. */
  #lineAt({ s, o }: Spot): number {
    const toc = this.doc?.toc ?? [];
    const index = this.#paper?.texts(this.#stage!.sheet).find((text) => text.s === s)?.index;
    const starts = (id: string): number => {
      const element = index?.root instanceof Element ? index.root.querySelector(`[data-id="${CSS.escape(id)}"]`) : null;
      return element ? index!.offset(element, 0) : 0;
    };
    let line = -1;
    toc.forEach((item, i) => {
      if (item.s < s || (item.s === s && (item.id === undefined || starts(item.id) <= o))) line = i;
    });
    return line;
  }

  /** Writes the place into the book on the shelf. */
  save(): void {
    clearTimeout(this.#saving);
    const { place, book } = this;
    if (!this.#isTouched || !place || !book) return;
    this.#o.planner.readTo(book.id, { page: place.page - 1, ...place.from });
  }

  /** The person has read it to its end. */
  finish(): void {
    const { book } = this;
    this.save();
    if (book) this.#o.planner.putOnShelf(book.id, "done");
  }

  /* ---------- The look ---------- */

  set<K extends keyof ReaderSettings>(key: K, value: ReaderSettings[K]): void {
    if (this.settings[key] === value) return;
    this.settings = { ...this.settings, [key]: value };
    writeSettings(this.#o.storage, this.settings);
    if (key === "font") void this.#letters().then(() => this.#relay());
    else if (LOOKS.has(key)) this.#relay();
    if (key === "awake") void this.#wake();
    if (key === "voice" || key === "rate") this.voice?.again();
  }
  step(key: Stepped, by: 1 | -1): void {
    this.set(key, stepped(key, this.settings[key], by));
  }
  canStep(key: Stepped, by: 1 | -1): boolean {
    const [low, high] = STEPS[key];
    return by > 0 ? this.settings[key] < high : this.settings[key] > low;
  }

  /** Waits for the typeface, or the pages would be laid out twice; a slow network is not waited for long. */
  async #letters(): Promise<void> {
    const { font, weight, size } = this.settings;
    const text = this.doc?.kind === "text" ? ((await this.doc.load(0).catch(() => null))?.root.textContent ?? "").slice(0, 400) : "";
    const faces = ["normal", "italic"].map((style) => document.fonts.load(`${style} ${weight} ${size}px ${familyOf(font)}`, text || "a"));
    await Promise.race([Promise.all(faces).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1_500))]);
  }

  #isLaying = false;
  #relay(): void {
    if (!this.#stage || this.#isClosed) return;
    cancelAnimationFrame(this.#layout);
    this.#layout = requestAnimationFrame(() => void this.#lay());
  }
  async #lay(): Promise<void> {
    if (!this.#stage || !this.#host) return;
    // The styles of a new look come first: what is measured is what will be seen.
    await tick();
    const { clientWidth: width, clientHeight: height } = this.#host;
    if (!width || !height) return;
    this.#isLaying = true;
    try {
      await this.#stage.layout(this.#box(width, height), this.#anchor);
    } finally {
      this.#isLaying = false;
    }
  }
  #box(width: number, height: number): Box {
    return { width, height, ...this.#o.edges(), double: this.settings.double && width >= DOUBLE_FROM && width > height * 1.15 };
  }

  async #wake(): Promise<void> {
    try {
      if (!this.settings.awake) await this.#lock?.release();
      else if (document.visibilityState === "visible" && (!this.#lock || this.#lock.released)) this.#lock = (await navigator.wakeLock?.request("screen")) ?? null;
      if (this.#isClosed) await this.#lock?.release();
    } catch {
      // A battery that is low says no; the screen then goes dark as it always does.
    }
  }

  /* ---------- Marks ---------- */

  #paint(): void {
    if (!this.#stage || !this.#paper) return;
    const looked = this.found[this.looked];
    paint(this.#paper, this.#stage.sheets, { quotes: this.quotes, found: looked ? { s: looked.s, from: looked.o, to: looked.e } : null, spoken: this.spoken });
  }
  /** Call it from an effect: paints again whatever of this changes. */
  watch(): void {
    void [this.quotes, this.found, this.looked, this.spoken];
    untrack(() => this.#paint());
  }

  toggleBookmark(): void {
    const { place, book } = this;
    if (!place || !book || !this.canMark) return;
    const here = bookmarksWithin(this.marks, place.from, place.to);
    if (here.length) return here.forEach(({ id }) => this.#o.planner.del("marks", id));
    this.#o.planner.addMark({ book: book.id, ...place.from, p: place.page, text: this.#beginning(place.from) });
  }
  /** The first words of what is open. */
  #beginning({ s, o }: Spot): string {
    const index = this.#paper?.texts(this.#stage!.sheet).find((text) => text.s === s)?.index;
    return index ? readable(index, this.isPdf).from(o).slice(0, 160).replace(/\s+/g, " ").trim().slice(0, 120) : "";
  }

  /** Marks the chosen passage, or gives a mark another colour. */
  quote(c: QuoteColour): Mark | undefined {
    const { chosen, book } = this;
    if (!chosen || !book || !this.canMark) return undefined;
    if (chosen.mark) {
      this.#o.planner.upd("marks", chosen.mark.id, { c });
      this.chosen = { ...chosen, mark: { ...chosen.mark, c } };
      return this.chosen.mark;
    }
    const { s, from, to } = chosen.passage;
    const made = this.#o.planner.addMark({ book: book.id, s, o: from, e: to, c, p: this.place?.page ?? 1, text: chosen.text.slice(0, LONGEST_QUOTE) });
    document.getSelection()?.removeAllRanges();
    this.chosen = { ...chosen, mark: made };
    return made;
  }
  annotate(id: string, note: string): void {
    const said = note.trim().slice(0, LONGEST_QUOTE);
    this.#o.planner.upd("marks", id, ({ note: _old, ...mark }) => ({ ...mark, note: said || undefined }) as Partial<Mark>);
  }
  removeMark(id: string): void {
    this.#o.planner.removeWithUndo("marks", id);
    if (this.chosen?.mark?.id === id) this.chosen = null;
  }

  /** A press on the text: true when something of the text answered it. */
  press(event: PointerEvent): boolean {
    const link = event.target instanceof Element ? event.target.closest<HTMLElement>("a") : null;
    if (link?.hasAttribute("href")) return true; // leaves the app, in a tab of its own
    if (link?.dataset.page) return void this.jump({ s: Number(link.dataset.page), o: 0 }), true;
    if (link?.dataset.href) return void this.#followLink(link), true;
    const at = this.#spotUnder(event.clientX, event.clientY);
    const mark = at && quoteAt(this.marks, at);
    if (!mark || mark.e === undefined) return false;
    const range = this.#rangeOf({ s: mark.s, from: mark.o, to: mark.e });
    if (range) this.chosen = { passage: { s: mark.s, from: mark.o, to: mark.e }, text: mark.text, mark, box: boxOf(range) };
    return true;
  }
  unchoose(): void {
    if (!this.chosen) return;
    if (!this.chosen.mark) document.getSelection()?.removeAllRanges();
    this.chosen = null;
  }

  async #followLink(link: HTMLElement): Promise<void> {
    const { doc, place } = this;
    if (doc?.kind !== "text" || !place) return;
    const href = link.dataset.href!;
    const { s } = place.from;
    const content = await doc.note(href, s).catch(() => null);
    if (content) this.note = { content, href, box: boxOf(link) };
    else await this.#goToHref(href, s);
  }
  async #goToHref(href: string, s: number): Promise<void> {
    const to = this.doc?.kind === "text" ? this.doc.follow(href, s) : null;
    if (to) await this.jump(to.id === undefined ? { s: to.s, o: 0 } : { s: to.s, id: to.id });
  }

  #rangeOf({ s, from, to }: Passage): Range | null {
    return this.#paper?.texts(this.#stage!.sheet).find((text) => text.s === s)?.index.range(from, to) ?? null;
  }
  #spotUnder(x: number, y: number): Spot | null {
    const point = document.caretPositionFromPoint?.(x, y);
    const old = point ? null : document.caretRangeFromPoint?.(x, y);
    const [node, at] = point ? [point.offsetNode, point.offset] : [old?.startContainer, old?.startOffset ?? 0];
    return node ? this.#spotOf(node, at) : null;
  }
  #spotOf(node: Node, at: number): Spot | null {
    const text = this.#paper?.texts(this.#stage!.sheet).find(({ index }) => index.root.contains(node));
    return text ? { s: text.s, o: text.index.offset(node, at) } : null;
  }

  #selected: ReturnType<typeof setTimeout> | undefined;
  /** The selection rests: its toolbar comes. */
  #selecting(): void {
    clearTimeout(this.#selected);
    this.#selected = setTimeout(() => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) {
        if (this.chosen && !this.chosen.mark) this.chosen = null;
        return;
      }
      const range = selection.getRangeAt(0);
      const from = this.#spotOf(range.startContainer, range.startOffset);
      if (!from) return;
      const end = this.#spotOf(range.endContainer, range.endOffset);
      // Pulled past the page: what is marked ends with the page's words.
      const length = this.#paper!.texts(this.#stage!.sheet).find(({ s }) => s === from.s)!.index.length;
      const to = end?.s === from.s ? end.o : length;
      const text = selection.toString().trim();
      if (text && to > from.o) this.chosen = { passage: { s: from.s, from: from.o, to }, text, box: boxOf(range) };
    }, 220);
  }

  /* ---------- Search ---------- */

  async find(query: string): Promise<void> {
    this.query = query;
    this.#searching?.abort();
    this.found = [];
    this.looked = -1;
    if (!this.doc || !query.trim()) return void (this.isSearching = false);
    const mine = (this.#searching = new AbortController());
    this.isSearching = true;
    const batch: Found[] = [];
    let shownAt = performance.now();
    for await (const one of search(this.doc, query, mine.signal)) {
      batch.push(one);
      if (performance.now() - shownAt < 120) continue;
      this.found = [...batch];
      shownAt = performance.now();
      // The page stays alive between the chapters.
      await new Promise((resolve) => setTimeout(resolve));
    }
    if (mine.signal.aborted) return;
    this.found = batch;
    this.isSearching = false;
  }
  look(at: number): void {
    const one = this.found[at];
    if (!one) return;
    void this.jump({ s: one.s, o: one.o }).then(() => (this.looked = at));
  }
  /** A place as a page people know; `inside`: how far into its section it is. */
  pageOf(s: number, inside = 0): number {
    if (this.doc?.kind === "pdf") return s + 1;
    return pageOfShare(shareOf(this.#measure, s, inside), this.book?.pages ?? 1) + 1;
  }

  /* ---------- Aloud ---------- */

  listen(): void {
    const { voice, place, chosen } = this;
    if (!voice || !place) return;
    if (voice.state === "on") voice.pause();
    else if (voice.state === "paused") voice.resume();
    else void voice.start(chosen ? { s: chosen.passage.s, o: chosen.passage.from } : place.from);
    this.unchoose();
  }
  async #follow(passage: Passage | null): Promise<void> {
    this.spoken = passage;
    const { place } = this;
    if (!passage || !place) return;
    const isHere = (spot: Spot) => (spot.s > place.from.s || (spot.s === place.from.s && spot.o >= place.from.o)) && (spot.s < place.to.s || (spot.s === place.to.s && spot.o < place.to.o));
    if (isHere({ s: passage.s, o: passage.from })) return;
    this.#isTouched = true;
    if (passage.s === place.to.s && passage.from >= place.to.o && passage.from < place.to.o + 1_500) await this.#stage?.turn(1);
    else await this.#stage?.go({ s: passage.s, o: passage.from });
  }
}

const boxOf = (what: Range | Element): Chosen["box"] => {
  const { left, top, width, height } = what.getBoundingClientRect();
  return { left, top, width, height };
};

/** A text that does not say its language: by its letters, and by the person's own when they are of the same kind. */
async function guessLanguage(book: OpenBook & { kind: "text" }): Promise<string> {
  const text = (await book.load(Math.min(1, book.weights.length - 1)).catch(() => null))?.root.textContent?.slice(0, 2_000) ?? "";
  const own = navigator.language || "en";
  if (/[\u0400-\u04ff]{3}/.test(text)) return /^(ru|uk|be|bg|sr|mk)/.test(own) ? own : "ru";
  return /^(ru|uk|be|bg|sr|mk|ja|ko|zh|el|hi|ar|he)/.test(own) ? "en" : own;
}

