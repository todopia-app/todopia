import type { Target } from "../../../life/reading/types";
import type { Box, Paper, Sheet } from "./paper";
import type { ReaderSettings, Turn } from "./settings";

// The open book: two sheets, the one that is read and the one under it, and the paper that bends between them. A turn
// moves layers and draws nothing anew, so it follows a finger at the screen's own pace.
//
// How a page curls: the paper is folded back along an upright line at `fold`, counted from the spine. Left of the fold lies the old page,
// right of it the next one is already seen, and the part that is folded over shows its back: the next page's left half where two
// pages are open, blank paper where one is. The free edge is as far left of the fold as it was right of it.

export interface StageOptions {
  settings(): ReaderSettings;
  /** Another opening is on top, or the same one after a new layout. */
  onmoved(): void;
  /** There is nothing further that way. */
  onend(by: 1 | -1): void;
  /** A press that turned nothing: where, as a share of the width. */
  onpress(x: number, event: PointerEvent): void;
}

interface Layer {
  sheet: Sheet;
  /** Cuts the sheet off at the fold. */
  clip: HTMLElement;
}

const TURN_MS = 520;
const SLIDE_MS = 260;
/** A finger has turned the page when it has gone so far, in shares of it, or so fast, in pixels a millisecond. */
const ENOUGH = 0.22;
const FAST = 0.35;
/** A press that moves less is no swipe. */
const SLACK = 9;
const LONGEST_PRESS_MS = 450;

/** Lifted quickly, laid down softly. */
const ease = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

interface Turning {
  by: 1 | -1;
  /** How far it is, 0 to 1. */
  at: number;
  /** Where it goes by itself; a finger still has it without one. */
  to?: 0 | 1;
  mode: Exclude<Turn, "none">;
}

export class Stage {
  #top: Layer;
  #under: Layer;
  /** The left page on the back of the paper. */
  readonly #back: Layer;
  readonly #blank: HTMLElement;
  readonly #shade: Record<"next" | "bend" | "edge", HTMLElement>;
  #box: Box = { width: 1, height: 1, top: 0, bottom: 0, double: false };
  #turning: Turning | null = null;
  #frame = 0;
  /** What was asked for last: an older answer that comes later is not shown. */
  #asked = 0;
  #isBusy = false;
  #queued: 1 | -1 | undefined;
  #isLaid = false;
  readonly #stop = new AbortController();

  constructor(
    private readonly host: HTMLElement,
    private readonly paper: Paper,
    private readonly o: StageOptions,
  ) {
    const layer = (): Layer => {
      const clip = document.createElement("div");
      clip.className = "clip";
      const sheet = paper.sheet();
      clip.append(sheet.el);
      host.append(clip);
      return { sheet, clip };
    };
    [this.#under, this.#top, this.#back] = [layer(), layer(), layer()];
    this.#back.clip.classList.add("back");
    const piece = (name: string) => {
      const element = document.createElement("div");
      element.className = name;
      host.append(element);
      return element;
    };
    this.#blank = piece("blank");
    this.#shade = { next: piece("shade next"), bend: piece("shade bend"), edge: piece("shade edge") };
    this.#rest();
    this.#listen();
  }

  /** What is read now. */
  get sheet(): Sheet {
    return this.#top.sheet;
  }
  /** Every sheet that holds something, for what is marked in it. */
  get sheets(): Sheet[] {
    return [this.#top, this.#under, this.#back].map(({ sheet }) => sheet).filter(({ at }) => at !== null);
  }
  get isTurning(): boolean {
    return this.#turning !== null;
  }

  /** A new size or look: the same place is opened again in it. */
  async layout(box: Box, at: Target): Promise<void> {
    this.#settle();
    this.#box = box;
    this.#isLaid = true;
    this.host.classList.toggle("double", box.double);
    this.paper.layout(box, this.o.settings(), this.#top.sheet);
    await this.go(at);
  }

  async go(target: Target): Promise<void> {
    if (!this.#isLaid) return;
    this.#settle();
    const asked = ++this.#asked;
    await this.paper.open(this.#top.sheet, target);
    if (asked !== this.#asked) return;
    this.o.onmoved();
    this.#prepare();
  }

  /** Goes to the next opening or to the one before. A turn that is under way ends at once: fast fingers are not slowed down. */
  async turn(by: 1 | -1): Promise<void> {
    if (!this.#isLaid) return;
    // The next chapter is being opened: this press is for after it.
    if (this.#isBusy) return void (this.#queued = by);
    this.#settle();
    if (await this.#ready(by)) {
      const { turn } = this.o.settings();
      if (turn === "none") this.#done(true);
      else {
        this.#turning = { by, at: 0, mode: turn };
        this.#fly(1);
      }
    }
    const queued = this.#queued;
    this.#queued = undefined;
    if (queued) await this.turn(queued);
  }

  /** A turn that is under way is over now. */
  settle(): void {
    this.#settle();
  }

  close(): void {
    cancelAnimationFrame(this.#frame);
    this.#asked++;
    this.#stop.abort();
    this.paper.close();
  }

  /** Puts the opening that way on the sheet below. */
  async #ready(by: 1 | -1): Promise<boolean> {
    const from = this.#top.sheet.at;
    if (!from) return false;
    const asked = ++this.#asked;
    const step = this.paper.step(this.#under.sheet, from, by);
    let to = step instanceof Promise ? null : step;
    if (step instanceof Promise) {
      this.#isBusy = true;
      try {
        to = await step;
      } finally {
        this.#isBusy = false;
      }
      if (asked !== this.#asked) return false;
    }
    if (!to) {
      this.#under.sheet.at = null;
      this.o.onend(by);
      return false;
    }
    // The back of the paper is the later one's left page, whichever way it goes.
    if (this.#box.double && this.o.settings().turn === "curl") this.paper.mirror(this.#back.sheet, by > 0 ? this.#under.sheet : this.#top.sheet);
    return true;
  }

  /** While nobody waits: the next page is laid out before it is asked for. */
  #prepare(): void {
    const asked = this.#asked;
    const later = globalThis.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 60));
    later(() => {
      const from = this.#top.sheet.at;
      if (asked !== this.#asked || this.#turning || this.#isBusy || !from) return;
      void (async () => {
        const to = await this.paper.step(this.#under.sheet, from, 1);
        if (to && asked === this.#asked && !this.#turning && this.#box.double && this.o.settings().turn === "curl") this.paper.mirror(this.#back.sheet, this.#under.sheet);
      })();
    });
  }

  /** Moves the paper from where it is to an end: 1 is turned, 0 is back. */
  #fly(to: 0 | 1, speed = 0): void {
    const turning = this.#turning!;
    turning.to = to;
    const from = turning.at;
    const whole = turning.mode === "curl" ? TURN_MS : SLIDE_MS;
    // What a finger has begun goes on from there, and not slower than it was.
    const left = Math.abs(to - from);
    const ms = Math.max(140, Math.min(whole * (from === 0 && to === 1 ? 1 : 0.35 + 0.65 * left), speed > 0 ? (left * this.#box.width * 1.6) / speed : Infinity));
    const began = performance.now();
    const isFresh = from === 0;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - began) / ms));
      const eased = isFresh ? ease(t) : 1 - (1 - t) ** 3;
      turning.at = from + (to - from) * eased;
      this.#pose(turning);
      if (t < 1) this.#frame = requestAnimationFrame(tick);
      else this.#done(to === 1);
    };
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(tick);
    this.#pose(turning);
  }

  /** Ends what is under way, at its end. */
  #settle(): void {
    if (!this.#turning) return;
    cancelAnimationFrame(this.#frame);
    this.#done(this.#turning.to === 1);
  }

  #done(isTurned: boolean): void {
    this.#turning = null;
    if (isTurned) [this.#top, this.#under] = [this.#under, this.#top];
    this.#rest();
    if (isTurned) this.o.onmoved();
    this.#prepare();
  }

  #rest(): void {
    this.host.classList.remove("turning");
    this.#place(this.#top, 0, this.#box.width, 2);
    this.#place(this.#under, 0, this.#box.width, 1);
    this.#top.clip.inert = false;
    this.#under.clip.inert = this.#back.clip.inert = true;
    this.#under.clip.style.visibility = this.#back.clip.style.visibility = "hidden";
    this.#top.clip.style.visibility = "visible";
    for (const piece of [this.#blank, ...Object.values(this.#shade)]) piece.style.visibility = "hidden";
  }

  /** Draws the paper at a moment of its turn. */
  #pose({ by, at, mode }: Turning): void {
    this.host.classList.add("turning");
    const { width, double } = this.#box;
    // Turning back is turning forward from the other end: the same paper, run backwards.
    const [front, next] = by > 0 ? [this.#top, this.#under] : [this.#under, this.#top];
    const gone = by > 0 ? at : 1 - at;
    for (const { clip } of [front, next]) clip.style.visibility = "visible";
    this.#place(next, 0, width, 1);
    if (mode === "slide") {
      this.#place(front, -gone * width, width, 2);
      this.#strip(this.#shade.next, (1 - gone) * width, 0.5 * Math.min(1, 6 * gone));
      return;
    }
    const page = double ? width / 2 : width;
    const spine = width - page;
    const fold = spine + page * (1 - gone);
    const edge = spine + page * (1 - 2 * gone);
    this.#place(front, 0, fold, 2);
    if (double) this.#place(this.#back, edge, fold, 3);
    this.#back.clip.style.visibility = double ? "visible" : "hidden";
    Object.assign(this.#blank.style, { visibility: double ? "hidden" : "visible", width: `${page}px`, transform: `translateX(${edge}px) scaleX(${Math.max(0.0001, (fold - edge) / page)})` });
    // The paper stands highest in the middle of its way, and throws the longest shadow there.
    const height = Math.sin(Math.PI * gone);
    this.#strip(this.#shade.next, fold, 0.15 + 0.85 * height);
    this.#strip(this.#shade.bend, fold, Math.min(1, 5 * (1 - gone), 8 * gone));
    this.#strip(this.#shade.edge, edge, 0.9 * height);
  }

  /** A sheet with its left edge at `left`, cut off at `right`. */
  #place({ sheet, clip }: Layer, left: number, right: number, z: number): void {
    const cut = right - this.#box.width;
    clip.style.zIndex = String(z);
    clip.style.transform = `translateX(${cut}px)`;
    sheet.el.style.transform = `translateX(${left - cut}px)`;
  }
  #strip(shade: HTMLElement, at: number, opacity: number): void {
    Object.assign(shade.style, { visibility: "visible", transform: `translateX(${at}px)`, opacity: String(Math.max(0, opacity)) });
  }

  /* ---------- The hand ---------- */

  #listen(): void {
    const { signal } = this.#stop;
    this.host.addEventListener("pointerdown", (event) => this.#down(event), { signal });
    this.host.addEventListener("wheel", (event) => this.#wheel(event), { signal, passive: false });
  }

  #down(down: PointerEvent): void {
    if (!down.isPrimary || down.button !== 0) return;
    const began = performance.now();
    // A mouse selects with the same move; it turns by a press, by the wheel and by keys.
    const canSwipe = down.pointerType !== "mouse" && this.o.settings().zoom === 1;
    const stop = new AbortController();
    const { signal } = stop;
    let by: 1 | -1 | 0 = 0;
    let hasMoved = false;
    let [lastX, lastAt, speed] = [down.clientX, began, 0];
    const isSelecting = () => !document.getSelection()?.isCollapsed;
    const isMine = (event: PointerEvent) => event.pointerId === down.pointerId;

    const start = (way: 1 | -1) => {
      by = way;
      this.#settle();
      void this.#ready(way).then((is) => {
        const { turn } = this.o.settings();
        // The finger may be gone by now.
        if (!is || signal.aborted) return;
        if (turn === "none") {
          stop.abort();
          this.#done(true);
        } else {
          this.#turning = { by: way, at: 0, mode: turn };
          follow();
        }
      });
    };
    const follow = () => {
      if (!this.#turning || !by) return;
      const { width, double } = this.#box;
      const way = Math.max(0, (down.clientX - lastX) * by);
      // The free edge is under the finger: of a folded page it goes twice as far as the fold.
      const length = this.#turning.mode === "slide" ? width : double ? width : 1.35 * width;
      this.#turning.at = Math.min(0.999, way / length);
      this.#pose(this.#turning);
    };
    const move = (event: PointerEvent) => {
      if (!isMine(event)) return;
      const [dx, dy] = [event.clientX - down.clientX, event.clientY - down.clientY];
      const now = performance.now();
      if (now > lastAt) speed = (event.clientX - lastX) / (now - lastAt);
      [lastX, lastAt] = [event.clientX, now];
      if (Math.hypot(dx, dy) > SLACK) hasMoved = true;
      if (by) return follow();
      if (canSwipe && Math.abs(dx) > SLACK && Math.abs(dx) > Math.abs(dy) && !isSelecting()) start(dx < 0 ? 1 : -1);
    };
    const end = (event: PointerEvent, isCancelled: boolean) => {
      if (!isMine(event)) return;
      stop.abort();
      if (by) {
        if (!this.#turning) {
          // So quick that the page was not there yet: the turn goes on without the finger.
          if (!isCancelled && !this.#isBusy) void this.turn(by);
          return;
        }
        const fling = -speed * by;
        this.#fly(!isCancelled && (fling > FAST || (this.#turning.at > ENOUGH && fling > -FAST)) ? 1 : 0, Math.abs(fling));
        return;
      }
      if (isCancelled || hasMoved || isSelecting() || performance.now() - began > LONGEST_PRESS_MS) return;
      const { left, width } = this.host.getBoundingClientRect();
      this.o.onpress((event.clientX - left) / width, event);
    };
    addEventListener("pointermove", move, { signal });
    addEventListener("pointerup", (event) => end(event, false), { signal });
    addEventListener("pointercancel", (event) => end(event, true), { signal });
  }

  #wheeled = { at: -Infinity, by: 0, isSpent: false };
  /** One roll is one page, however long it runs out. */
  #wheel(event: WheelEvent): void {
    if (event.ctrlKey || this.o.settings().zoom > 1) return;
    event.preventDefault();
    const by = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const isNew = event.timeStamp - this.#wheeled.at > 160 || Math.sign(by) !== Math.sign(this.#wheeled.by);
    this.#wheeled = isNew ? { at: event.timeStamp, by, isSpent: false } : { at: event.timeStamp, by: this.#wheeled.by + by, isSpent: this.#wheeled.isSpent };
    if (this.#wheeled.isSpent || Math.abs(this.#wheeled.by) < 24) return;
    this.#wheeled.isSpent = true;
    void this.turn(by > 0 ? 1 : -1);
  }
}

