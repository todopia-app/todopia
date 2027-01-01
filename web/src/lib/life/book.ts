import type { LifeRecord } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation, SyncEngine } from "../sync";
import { canonical, keyOf, type Entry } from "./records/entries";
import { assemble, blankRecords, draftsOf, keepUnchanged, rememberItem, type Draft } from "./records/records";
import type { Rec } from "./records/rec";
import { latest } from "./latest";
import { deviceCurrency } from "./preferences";
import { createRecord, MAX_DATA_BYTES, purgeRecord, updateRecord } from "./mutations";
import type { Origin, Planner } from "./planner.svelte";
import type { State } from "./domain/types";

// The life pages' planner in the sync engine (ADR 0096). Reading: every row becomes a record, two rows of one name are one
// record (the later one), and `assemble` makes the state of today from them. Writing: a change of the state becomes the
// few records it touched. Rows are written a moment after the last change, so that a sentence is not a mutation a letter.

export type BookEngine = Pick<SyncEngine, "lifeRecords" | "onChange" | "onHide">;

export interface WriteOptions {
  /** `false`: the clock or a count wrote it, not the person: no undo step. */
  undo: boolean;
  /** Changes of one text share an undo step (ADR 0008). */
  coalesce?: string;
}

export interface BookOptions {
  engine: BookEngine;
  /** Sends a step (the command `life.change`); false when it was refused. */
  write(mutations: Mutation[], o: WriteOptions): boolean;
  now?: () => Date;
  /** A record is larger than the server takes; the change stays on the screen only, until it is shorter. */
  onTooLarge?: () => void;
  /** All of the account's records are here. Until then a streak that is not here is not taken for none; then call `caughtUp()`. */
  isCaughtUp?: () => boolean;
}

/** How long a change waits for the next one, and how long at most. */
export const WAIT_MS = 300;
export const LONGEST_WAIT_MS = 1_500;

const PROGRESS = "doc/progress";

/** Texts people type for minutes: each is one undo step. */
const TEXTS: ReadonlySet<string> = new Set(["moods"]);
const TEXT_DOCS: ReadonlySet<string> = new Set(["doc/reset"]);

interface Held {
  data: string;
  rec: Rec | null;
}

export class Book {
  readonly #o: Required<BookOptions>;
  readonly #entries = new Map<string, Entry>();
  readonly #blank = new Map<string, Entry>();
  /** The rows of each name, by id. */
  readonly #rows = new Map<string, Map<string, LifeRecord>>();
  readonly #nameOf = new Map<string, string>();
  readonly #held = new Map<string, Held>();
  #planner: Planner | undefined;
  /** The state the records say; what differs from it in the planner is not written yet. */
  #base: State;
  #byPerson = false;
  /** Texts too long to send, by name: shown as they are until they fit. */
  readonly #tooLarge = new Map<string, Entry>();
  /** The first streak, held back until the account's records are here. */
  #firstStreak: Draft | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #waitingSince: number | undefined;
  #stale = new Set<string>();
  #isTaking = false;

  constructor(options: BookOptions) {
    this.#o = { now: () => new Date(), onTooLarge: () => {}, isCaughtUp: () => true, ...options };
    // What a new planner starts with; the currency is that of the device's region.
    for (const rec of blankRecords(this.#o.now())) {
      if (keyOf(rec) === "doc/settings") rec.d = { ...rec.d, currency: deviceCurrency() };
      this.#blank.set(keyOf(rec), { rec });
    }
    for (const [name, entry] of this.#blank) this.#entries.set(name, entry);
    this.#read(options.engine.lifeRecords.keys());
    this.#base = assemble(this.#entries, this.#o.now());
  }

  /** The planner of this moment. */
  get state(): State {
    return this.#base;
  }

  /** Follows both sides until the returned function is called; that one writes what still waits. */
  connect(planner: Planner): () => void {
    this.#planner = planner;
    const { engine } = this.#o;
    const stops = [
      planner.subscribe((_next, previous, origin) => (origin === "clock" ? this.#midnight(previous) : this.#changed(origin))),
      engine.onChange((batch) => this.#arrived(batch.life_record)),
      engine.onHide(() => this.flush()),
    ];
    return () => {
      this.flush();
      for (const stop of stops) stop();
      this.#planner = undefined;
    };
  }

  /** Writes what waits, now. */
  flush(): void {
    if (this.#planner) this.#write(this.#planner.s);
  }

  /** The account's records are all here now: begins the streak that was held back, if it has none. */
  caughtUp(): void {
    this.#take();
    const draft = this.#firstStreak;
    this.#firstStreak = undefined;
    if (draft && !this.#rows.has(PROGRESS)) this.#o.write(this.#mutationsOf(draft), { undo: false });
  }

  /**
   * A new day is made of the records like any other moment, never written: another device's evening may still be on its
   * way (ADR 0096). What was changed before it is written first, under its own day.
   */
  #midnight(evening: State): void {
    this.#write(evening);
    this.#adopt();
  }

  #write(next: State): void {
    clearTimeout(this.#timer);
    this.#timer = this.#waitingSince = undefined;
    if (next === this.#base) return;
    const [previous, undo] = [this.#base, this.#byPerson];
    this.#byPerson = false;
    this.#base = next;
    const drafts = draftsOf(previous, next, this.#entries).filter((draft) => !this.#holdsBack(draft));
    const mutations = drafts.flatMap((draft) => this.#mutationsOf(draft));
    if (!mutations.length) return;
    const only = drafts.length === 1 ? keyOf(drafts[0]!) : undefined;
    const isText = only !== undefined && (TEXTS.has(drafts[0]!.k) || TEXT_DOCS.has(only));
    const written = this.#o.write(mutations, { undo, ...(isText && { coalesce: `life:${only}` }) });
    if (written) return;
    // Refused (the access ended): the planner goes back to what is kept.
    for (const draft of drafts) this.#settle(keyOf(draft));
    this.#adopt();
  }

  /** A device that has not heard from the server yet would put a new streak over the account's own. */
  #holdsBack(draft: Draft): boolean {
    if (keyOf(draft) !== PROGRESS || this.#rows.has(PROGRESS) || this.#o.isCaughtUp()) return false;
    this.#firstStreak ??= draft;
    return true;
  }

  #changed(origin: Origin): void {
    if (origin === "sync") return;
    if (origin === "person") this.#byPerson = true;
    const now = Date.now();
    this.#waitingSince ??= now;
    clearTimeout(this.#timer);
    const wait = Math.min(WAIT_MS, Math.max(0, this.#waitingSince + LONGEST_WAIT_MS - now));
    this.#timer = setTimeout(() => this.flush(), wait);
  }

  /** The engine is still applying when it tells: take the rows in right after. */
  #arrived(ids: readonly string[]): void {
    if (!ids.length) return;
    for (const id of ids) this.#stale.add(id);
    if (this.#isTaking) return;
    this.#isTaking = true;
    queueMicrotask(() => {
      this.#isTaking = false;
      this.#take();
    });
  }

  #take(): void {
    if (!this.#stale.size) return;
    // First what the person changed meanwhile: it is written on top of what arrived.
    const ids = [...this.#stale];
    this.#stale.clear();
    this.#read(ids);
    this.flush();
    this.#adopt();
  }

  #adopt(): void {
    const planner = this.#planner;
    const next = assemble(this.#tooLarge.size ? new Map([...this.#entries, ...this.#tooLarge]) : this.#entries, this.#o.now());
    this.#base = planner ? keepUnchanged(planner.s, next) : next;
    if (planner && this.#base !== planner.s) planner.adopt(this.#base);
    if (planner) this.#base = planner.s;
  }

  #read(ids: Iterable<string>): void {
    const { lifeRecords } = this.#o.engine;
    const touched = new Set<string>();
    for (const id of ids) {
      const row = lifeRecords.get(id);
      const name = row ? keyOf({ k: row.collection, id: row.key }) : this.#nameOf.get(id);
      if (name === undefined) continue;
      touched.add(name);
      const rows = this.#rows.get(name) ?? new Map<string, LifeRecord>();
      if (row) {
        rows.set(id, row);
        this.#nameOf.set(id, name);
      } else {
        rows.delete(id);
        this.#nameOf.delete(id);
      }
      if (rows.size) this.#rows.set(name, rows);
      else this.#rows.delete(name);
    }
    for (const name of touched) this.#settle(name);
  }

  /** The record of a name from its rows. */
  #settle(name: string): void {
    const row = latest(this.#rows.get(name)?.values() ?? []);
    if (!row) {
      this.#held.delete(name);
      const blank = this.#blank.get(name);
      if (blank) this.#entries.set(name, blank);
      else this.#entries.delete(name);
      return;
    }
    let held = this.#held.get(name);
    // The same words are the same object, so that nothing is drawn again when the server confirms them.
    if (held?.data !== row.data) {
      held = { data: row.data, rec: recordOf(row) };
      this.#held.set(name, held);
    }
    if (held.rec) this.#entries.set(name, { rec: held.rec });
    else this.#entries.delete(name);
  }

  #mutationsOf(draft: Draft): Mutation[] {
    const name = keyOf(draft);
    const rows = this.#rows.get(name);
    if (!draft.d) this.#tooLarge.delete(name);
    if (!draft.d) return rows ? [...rows.keys()].map(purgeRecord) : [];
    const data = canonical(draft.d);
    const rec: Rec = { k: draft.k, id: draft.id, u: 1, d: draft.d };
    if (draft.item) rememberItem(rec, draft.item);
    if (new TextEncoder().encode(data).length > MAX_DATA_BYTES) {
      if (!this.#tooLarge.has(name)) this.#o.onTooLarge();
      this.#tooLarge.set(name, { rec });
      return [];
    }
    this.#tooLarge.delete(name);
    this.#held.set(name, { data, rec });
    this.#entries.set(name, { rec });
    const row = latest(rows?.values() ?? []);
    return [row ? updateRecord(row.id, data) : createRecord(draft.k, draft.id, data)];
  }
}

function recordOf(row: LifeRecord): Rec | null {
  try {
    const d: unknown = JSON.parse(row.data);
    if (typeof d === "object" && d !== null && !Array.isArray(d)) return { k: row.collection, id: row.key, u: 1, d: d as Record<string, unknown> };
  } catch (error) {
    console.warn(`life: the record ${row.collection}/${row.key} cannot be read; the page leaves it out`, error);
    return null;
  }
  console.warn(`life: the record ${row.collection}/${row.key} is no object; the page leaves it out`);
  return null;
}
