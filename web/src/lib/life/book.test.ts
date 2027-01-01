import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import { resetUuidv7ForTest } from "../core/id";
import { Op, type LifeRecord } from "../core/pb/todopia/sync/v1/entities_pb";
import { SnapshotSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { createSyncEngine, type Mutation } from "../sync";
import { fakeEngine, type FakeEngine } from "../../../test/commands-fixtures";
import { lifeRecord, ts } from "../../../test/sync-fixtures";
import { Book, LONGEST_WAIT_MS, WAIT_MS, type WriteOptions } from "./book";
import { newHabit } from "./domain/habits";
import type { Pin } from "./domain/types";
import { MAX_DATA_BYTES } from "./mutations";
import { Planner } from "./planner.svelte";

// The planner in the sync engine (`book.ts`): rows become a state, a change becomes the few rows it touched.

const NOW = new Date("2027-01-04T10:00");
const DAY = "2027-01-04";
const pin = (id: string, cap: string): Pin => ({ id, x: 3, y: 30, w: 20, r: 0, cap });
const pinRow = (rowId: string, id: string, cap: string, over: Partial<LifeRecord> = {}, order = 1) => lifeRecord(rowId, "board", id, { x: 3, y: 30, w: 20, r: 0, cap, _o: order }, { updatedAt: ts(1_000), ...over });

interface Step {
  o: WriteOptions;
  mutations: Mutation[];
}

function open(rows: LifeRecord[] = [], o: { accepts?: () => boolean; now?: () => Date; isCaughtUp?: () => boolean } = {}) {
  const now = o.now ?? (() => NOW);
  const engine: FakeEngine = fakeEngine({ lifeRecords: rows });
  const steps: Step[] = [];
  const onTooLarge = vi.fn();
  let id = 0;
  const book = new Book({
    engine,
    now,
    ...(o.isCaughtUp && { isCaughtUp: o.isCaughtUp }),
    onTooLarge,
    write(mutations, options) {
      if (!(o.accepts?.() ?? true)) return false;
      steps.push({ o: options, mutations });
      engine.mutate(mutations.map((m) => ({ ...m, clientMutId: `m${++id}` })));
      engine.change({ life_record: mutations.map((m) => m.id) });
      return true;
    },
  });
  const planner = new Planner({ initial: book.state, now });
  const close = book.connect(planner);
  /** Another device's rows arrive (null: it removed one). */
  const receive = (changes: Record<string, LifeRecord | null>) => {
    for (const [rowId, row] of Object.entries(changes)) {
      if (row) engine.lifeRecords.set(rowId, row);
      else engine.lifeRecords.delete(rowId);
    }
    engine.change({ life_record: Object.keys(changes) });
  };
  /** What a step wrote, `UPDATE board/a`. */
  const written = () => steps.map(({ mutations }) => mutations.map((m) => `${Op[m.op]} ${nameOf(m)}`));
  const nameOf = (m: Mutation) => {
    const value = m.patch.value as LifeRecord | undefined;
    const row = value?.collection ? value : (engine.lifeRecords.get(m.id) ?? rows.find((one) => one.id === m.id));
    return row ? `${row.collection}/${row.key}` : m.id;
  };
  return { engine, book, planner, steps, written, receive, close, onTooLarge };
}
/** `book.ts` takes rows in right after the engine has told of them. */
const settle = () => Promise.resolve();
const titles = (planner: Planner) => planner.s.board.map(({ cap }) => cap);

beforeEach(() => {
  resetUuidv7ForTest();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reading", () => {
  it("starts blank without rows, and sends nothing for it", () => {
    const { planner, book, steps } = open();
    expect(planner.s).toMatchObject({ day: DAY, board: [], habits: [], name: "" });
    expect(planner.s.budgets.length).toBeGreaterThan(3);
    book.flush();
    vi.runAllTimers();
    expect(steps).toEqual([]);
  });

  it("makes the state of today from the rows", () => {
    const { planner } = open([pinRow("r2", "b", "Second", {}, 2), pinRow("r1", "a", "First"), lifeRecord("p", "doc", "profile", { name: "Aria", welcomed: true })]);
    expect(planner.s).toMatchObject({ name: "Aria", board: [{ id: "a", cap: "First" }, { id: "b", cap: "Second" }] });
  });

  it("two rows of one name are one thing: the later one counts, one the server has not taken yet above all", () => {
    const early = pinRow("r1", "a", "Early", { updatedAt: ts(1_000) });
    const late = pinRow("r2", "a", "Late", { updatedAt: ts(2_000) });
    expect(titles(open([late, early]).planner)).toEqual(["Late"]);
    expect(titles(open([early, late, pinRow("r0", "a", "Waiting", { updatedAt: undefined })]).planner)).toEqual(["Waiting"]);
    // Taken in the same moment: the same choice on every device.
    const twin = pinRow("r3", "a", "Twin", { updatedAt: ts(2_000) });
    expect([titles(open([late, twin]).planner), titles(open([twin, late]).planner)]).toEqual([["Twin"], ["Twin"]]);
  });

  it("leaves alone what a newer version keeps in a collection it does not know", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { planner, engine, written, receive } = open([pinRow("r1", "a", "First"), lifeRecord("x1", "ledgers", "one", { sum: 5 }), lifeRecord("s", "doc", "progress", { day: DAY, streak: 0, freezes: 1 })]);
    receive({ x2: lifeRecord("x2", "ledgers", "two", { sum: 7 }) });
    await settle();
    planner.upd("board", "a", { cap: "Changed" });
    vi.advanceTimersByTime(WAIT_MS);
    planner.del("board", "a");
    vi.advanceTimersByTime(WAIT_MS);
    expect(written()).toEqual([["UPDATE board/a"], ["PURGE board/a"]]);
    expect([...engine.lifeRecords.keys()].sort()).toEqual(["s", "x1", "x2"]);
    receive({ x1: null });
    await settle();
    expect(warn).not.toHaveBeenCalled();
  });

  it("leaves out a record it cannot read, says so, and shows the rest", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { planner } = open([pinRow("r1", "a", "Good"), lifeRecord("r2", "board", "b", "{no JSON"), lifeRecord("r3", "board", "c", "[1]")]);
    expect(titles(planner)).toEqual(["Good"]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]![0])).toContain("board/b");
  });
});

describe("writing", () => {
  it("writes only what a change touched, a moment later", () => {
    const { planner, written, steps } = open([pinRow("r1", "a", "First"), pinRow("r2", "b", "Second", {}, 2), lifeRecord("s", "doc", "progress", { day: DAY, streak: 0, freezes: 1 })]);
    planner.upd("board", "b", { cap: "Changed" });
    expect(steps).toEqual([]);
    vi.advanceTimersByTime(WAIT_MS);
    expect(written()).toEqual([["UPDATE board/b"]]);
    planner.set({ name: "Aria" });
    vi.advanceTimersByTime(WAIT_MS);
    planner.del("board", "a");
    vi.advanceTimersByTime(WAIT_MS);
    expect(written().slice(1)).toEqual([["CREATE doc/profile"], ["PURGE board/a"]]);
  });

  it("joins what changes in one moment, and waits no longer than the longest wait", () => {
    const { planner, steps } = open([pinRow("r1", "a", "")]);
    const type = (cap: string) => planner.upd("board", "a", { cap });
    type("S");
    vi.advanceTimersByTime(WAIT_MS - 1);
    type("So");
    vi.advanceTimersByTime(WAIT_MS - 1);
    expect(steps).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(steps).toHaveLength(1);

    let typed = 0;
    while (steps.length === 1) {
      type("x".repeat(++typed));
      vi.advanceTimersByTime(WAIT_MS - 1);
    }
    expect(typed * (WAIT_MS - 1)).toBeLessThanOrEqual(LONGEST_WAIT_MS + WAIT_MS);
  });

  it("writes at once when the page is hidden, when it is asked to, and at the end", () => {
    const { engine, book, planner, steps, close } = open();
    planner.set({ name: "A" });
    engine.hide();
    expect(steps).toHaveLength(1);
    planner.set({ name: "B" });
    book.flush();
    expect(steps).toHaveLength(2);
    planner.set({ name: "C" });
    close();
    expect(steps).toHaveLength(3);
    // Nobody listens after the end.
    planner.set({ name: "D" });
    vi.runAllTimers();
    expect(steps).toHaveLength(3);
    expect([engine.changeSubscribers(), engine.hideHooks()]).toEqual([0, 0]);
  });

  it("removes every row of a name, and writes to the one that counts", () => {
    const { planner, written, engine, steps } = open([pinRow("r1", "a", "Early"), pinRow("r2", "a", "Late", { updatedAt: ts(2_000) }), lifeRecord("s", "doc", "progress", { day: DAY, streak: 0, freezes: 1 })]);
    planner.upd("board", "a", { cap: "Changed" });
    vi.advanceTimersByTime(WAIT_MS);
    expect(steps[0]!.mutations.map((m) => m.id)).toEqual(["r2"]);
    planner.del("board", "a");
    vi.advanceTimersByTime(WAIT_MS);
    expect(written()[1]).toEqual(["PURGE board/a", "PURGE board/a"]);
    expect(engine.lifeRecords.has("r1") || engine.lifeRecords.has("r2")).toBe(false);
  });

  it("is an undo step when a person did it, and none when the clock or a count did", () => {
    const { planner, steps } = open();
    planner.countTasks({ [DAY]: 1 });
    vi.advanceTimersByTime(WAIT_MS);
    planner.addExpense({ cat: "food", name: "Soup", amt: 3 });
    vi.advanceTimersByTime(WAIT_MS);
    // Both in one moment: the person's part must be there to take back.
    planner.addExpense({ cat: "food", name: "Tea", amt: 2 });
    planner.countTasks({ [DAY]: 2 });
    vi.advanceTimersByTime(WAIT_MS);
    expect(steps.map(({ o }) => o.undo)).toEqual([false, true, true]);
  });

  it("each form of the money is one undo step, whatever it writes", async () => {
    const { planner, steps, written } = open([lifeRecord("s", "doc", "progress", { day: DAY, streak: 0, freezes: 1 })]);
    /** Writes it, and lets the book take in what the engine has now. */
    const step = async (change: () => void) => {
      change();
      vi.advanceTimersByTime(WAIT_MS);
      await settle();
      return written().at(-1)!.map((name) => name.replace(/\/[\w-]{36}$/, ""));
    };
    let [card, cash] = ["", ""];
    expect(await step(() => (card = planner.openAccount({ name: "", kind: "card", currency: "MDL", aside: false, sum: 100 }).id))).toEqual(["CREATE accounts", "CREATE moves"]);
    expect(await step(() => (cash = planner.openAccount({ name: "", kind: "cash", currency: "USD", aside: false, sum: 5 }).id))).toEqual(["CREATE accounts", "CREATE moves"]);
    expect(await step(() => planner.addExpense({ cat: "food", name: "Soup", amt: 1, account: card, own: 20 }))).toEqual(["CREATE tx", "CREATE doc/counters"]);
    expect(await step(() => planner.transfer({ from: card, to: cash, out: 20, in: 1 }))).toEqual(["CREATE moves"]);
    expect(steps.map(({ o }) => o.undo)).toEqual([true, true, true, true]);
    const said = { removed: "Removed", closed: "Closed" };
    expect(await step(() => planner.removeAccount(card, said))).toEqual(["UPDATE accounts"]);
    const mistake = planner.openAccount({ name: "", kind: "cash", currency: "USD", aside: false, sum: 1 }).id;
    vi.advanceTimersByTime(WAIT_MS);
    await settle();
    planner.removeAccount(mistake, said);
    vi.advanceTimersByTime(WAIT_MS);
    expect(steps.at(-1)).toMatchObject({ o: { undo: true }, mutations: [{ op: Op.PURGE }, { op: Op.PURGE }] });
  });

  it("a server that does not know accounts yet takes them back, and the page goes on without them", async () => {
    const { engine, planner, receive } = open();
    planner.openAccount({ name: "", kind: "card", currency: "MDL", aside: false, sum: 100 });
    planner.addExpense({ cat: "food", name: "Soup", amt: 1, account: planner.s.accounts[0]!.id, own: 20 });
    vi.advanceTimersByTime(WAIT_MS);
    await settle();
    const refused = [...engine.lifeRecords.values()].filter(({ collection }) => collection === "accounts" || collection === "moves");
    expect(refused).toHaveLength(2);
    receive(Object.fromEntries(refused.map(({ id }) => [id, null])));
    await settle();
    expect(planner.s).toMatchObject({ accounts: [], moves: [], tx: [{ name: "Soup", amt: 1 }] });
  });

  it("the changes of one text share an undo step; other changes have their own", () => {
    const { planner, steps } = open([pinRow("r1", "a", "First"), lifeRecord("s", "doc", "progress", { day: DAY, streak: 0, freezes: 1 })]);
    const flushed = (change: () => void) => {
      change();
      vi.advanceTimersByTime(WAIT_MS);
      return steps.at(-1)!.o.coalesce;
    };
    expect(flushed(() => planner.writeToday({ text: "Rain" }))).toBe(`life:moods/${DAY}`);
    expect(flushed(() => planner.upd("board", "a", { words: "Soup" }))).toBeUndefined();
    expect(flushed(() => planner.writeCheckIn({ well: "Soup" }))).toBe("life:doc/reset");
    expect(flushed(() => planner.set({ name: "Aria" }))).toBeUndefined();
    expect(flushed(() => planner.add("habits", newHabit(0, { id: "read" })))).toBeUndefined();
  });

  it("does not send a text that is too long, and says so; the rest goes", () => {
    const { planner, onTooLarge, written } = open([lifeRecord("s", "doc", "progress", { day: DAY, streak: 0, freezes: 1 })]);
    // Measured in bytes: these letters take two each.
    planner.set({ board: [{ ...pin("a", "Long"), words: "я".repeat(MAX_DATA_BYTES / 2) }], name: "Aria" });
    vi.advanceTimersByTime(WAIT_MS);
    expect(onTooLarge).toHaveBeenCalledOnce();
    expect(written()).toEqual([["CREATE doc/profile"]]);
    expect(planner.s.board[0]!.cap).toBe("Long");
  });

  it("keeps a text that is too long on the screen while other things change, and sends it once it fits", async () => {
    const { planner, onTooLarge, written, receive } = open([pinRow("r1", "a", "Kept"), pinRow("r2", "b", "Other", {}, 2)]);
    planner.upd("board", "a", { cap: "Long", words: "я".repeat(MAX_DATA_BYTES / 2) });
    vi.advanceTimersByTime(WAIT_MS);
    await settle();
    planner.upd("board", "b", { cap: "Changed" });
    vi.advanceTimersByTime(WAIT_MS);
    await settle();
    receive({ r3: pinRow("r3", "c", "From the phone", {}, 3) });
    await settle();
    expect(titles(planner)).toEqual(["Long", "Changed", "From the phone"]);
    // Said once, not with every letter.
    planner.upd("board", "a", { cap: "Longer" });
    vi.advanceTimersByTime(WAIT_MS);
    expect(onTooLarge).toHaveBeenCalledOnce();
    expect(written().flat()).toEqual(["UPDATE board/b"]);
    planner.upd("board", "a", { words: "Short" });
    vi.advanceTimersByTime(WAIT_MS);
    await settle();
    expect(written().at(-1)).toEqual(["UPDATE board/a"]);
    expect(planner.s.board[0]).toMatchObject({ cap: "Longer", words: "Short" });
  });

  it("goes back to what is kept when a change is refused", async () => {
    let canEdit = true;
    const { planner, steps } = open([pinRow("r1", "a", "Kept")], { accepts: () => canEdit });
    canEdit = false;
    planner.upd("board", "a", { cap: "Refused" });
    vi.advanceTimersByTime(WAIT_MS);
    await settle();
    expect(steps).toEqual([]);
    expect(titles(planner)).toEqual(["Kept"]);
    // The next change starts from there.
    canEdit = true;
    planner.upd("board", "a", { words: "Soup" });
    vi.advanceTimersByTime(WAIT_MS);
    expect(JSON.parse((steps[0]!.mutations[0]!.patch.value as LifeRecord).data)).toMatchObject({ cap: "Kept", words: "Soup" });
  });
});

describe("another device", () => {
  it("shows what arrives, and writes nothing for it", async () => {
    const { planner, receive, steps } = open([pinRow("r1", "a", "First")]);
    const origins: string[] = [];
    planner.subscribe((_next, _previous, origin) => origins.push(origin));
    receive({ r1: pinRow("r1", "a", "From the phone", { updatedAt: ts(5_000) }), r2: pinRow("r2", "b", "New", {}, 2) });
    await settle();
    expect(titles(planner)).toEqual(["From the phone", "New"]);
    receive({ r1: null });
    await settle();
    expect(titles(planner)).toEqual(["New"]);
    vi.runAllTimers();
    expect([steps, origins]).toEqual([[], ["sync", "sync"]]);
  });

  it("loses neither side when it arrives while an edit waits", async () => {
    const { planner, receive, steps } = open([pinRow("r1", "a", "A"), pinRow("r2", "b", "B", {}, 2), pinRow("r3", "c", "C", {}, 3)]);
    planner.upd("board", "a", { cap: "A here" });
    receive({ r2: pinRow("r2", "b", "B there", { updatedAt: ts(5_000) }), r3: null, r4: pinRow("r4", "d", "D there", {}, 4) });
    await settle();
    expect(titles(planner)).toEqual(["A here", "B there", "D there"]);
    vi.runAllTimers();
    const sent = steps.flatMap(({ mutations }) => mutations).map((m) => m.id);
    expect(sent).toContain("r1");
    for (const id of ["r2", "r3", "r4"]) expect(sent).not.toContain(id);
  });

  it("the last written wins where both changed the same thing", async () => {
    const { planner, receive, engine } = open([pinRow("r1", "a", "A")]);
    planner.upd("board", "a", { cap: "Here" });
    receive({ r1: pinRow("r1", "a", "There", { updatedAt: ts(5_000) }) });
    await settle();
    expect(titles(planner)).toEqual(["Here"]);
    expect(JSON.parse(engine.lifeRecords.get("r1")!.data)).toMatchObject({ cap: "Here" });
  });

  it("draws nothing again when the server only confirms what was written here", async () => {
    const { planner, receive, engine } = open();
    planner.add("board", pin("a", "Mine"));
    vi.advanceTimersByTime(WAIT_MS);
    await settle();
    const [before] = [planner.s];
    const [row] = [...engine.lifeRecords.values()].filter((one) => one.collection === "board");
    receive({ [row!.id]: { ...row!, updatedAt: ts(9_000) } });
    await settle();
    expect(planner.s).toBe(before);
  });
});

describe("midnight", () => {
  const EVENING = new Date("2027-01-04T20:00");
  const MORNING = new Date("2027-01-05T08:00");
  const read = (over: object = {}) => ({ n: "Read", goal: 1, val: 0, week: [1, 1, 1, 1, 1, 1], streak: 9, unit: "times", _o: 1, _d: DAY, ...over });

  it("writes nothing, so that what another device did in the evening stays", async () => {
    let now = EVENING;
    const { planner, receive, steps } = open([lifeRecord("h", "habits", "read", read()), lifeRecord("p", "doc", "progress", { day: DAY, streak: 9, freezes: 0 })], { now: () => now });
    now = MORNING;
    planner.tick();
    expect(planner.s).toMatchObject({ day: "2027-01-05", streak: 0 });
    vi.runAllTimers();
    expect(steps).toEqual([]);
    // The phone's evening arrives only now.
    receive({ h: lifeRecord("h", "habits", "read", read({ val: 1, streak: 10 }), { updatedAt: ts(5_000) }) });
    await settle();
    expect(planner.s.streak).toBe(10);
    vi.runAllTimers();
    expect(steps).toEqual([]);
  });

  it("first writes what was changed a moment before it, under the day it belongs to", () => {
    let now = EVENING;
    const { planner, steps } = open([lifeRecord("h", "habits", "read", read()), lifeRecord("p", "doc", "progress", { day: DAY, streak: 9, freezes: 0 })], { now: () => now });
    planner.setHabit("read", { val: 1 });
    now = MORNING;
    planner.tick();
    vi.runAllTimers();
    const sent = steps.flatMap(({ mutations }) => mutations).map((m) => [m.id, JSON.parse((m.patch.value as LifeRecord).data) as { val?: number; _d?: string }] as const);
    expect(sent.find(([id]) => id === "h")![1]).toMatchObject({ val: 1, _d: DAY });
    expect(planner.s.habits[0]).toMatchObject({ val: 0 });
    expect(planner.s.streak).toBe(10);
  });
});

describe("the first streak", () => {
  it("is not begun by a device that has not heard from the server yet: the account may have one", async () => {
    let isCaughtUp = false;
    const { planner, book, written, receive } = open([], { isCaughtUp: () => isCaughtUp });
    planner.countTasks({ [DAY]: 1 });
    planner.add("habits", newHabit(0, { id: "read" }));
    vi.advanceTimersByTime(WAIT_MS);
    expect(written().flat()).not.toContain("CREATE doc/progress");
    receive({ p: lifeRecord("p", "doc", "progress", { day: DAY, streak: 30, freezes: 4 }) });
    isCaughtUp = true;
    book.caughtUp();
    await settle();
    vi.runAllTimers();
    expect(written().flat().filter((name) => name.endsWith("doc/progress"))).toEqual([]);
    expect(planner.s).toMatchObject({ streak: 30, freezes: 4 });
  });

  it("is begun then by the day it was held for, when the account has none", () => {
    let isCaughtUp = false;
    let now = NOW;
    const { planner, book, steps, written } = open([], { isCaughtUp: () => isCaughtUp, now: () => now });
    planner.add("habits", newHabit(0, { id: "read" }));
    vi.advanceTimersByTime(WAIT_MS);
    now = new Date("2027-01-05T08:00");
    isCaughtUp = true;
    book.caughtUp();
    expect(written().at(-1)).toEqual(["CREATE doc/progress"]);
    expect(JSON.parse((steps.at(-1)!.mutations[0]!.patch.value as LifeRecord).data)).toMatchObject({ day: DAY, streak: 0 });
    expect(steps.at(-1)!.o.undo).toBe(false);
  });

  it("is not begun without a habit", () => {
    const { planner, written } = open();
    planner.countTasks({ [DAY]: 1 });
    vi.advanceTimersByTime(WAIT_MS);
    expect(written()).toEqual([[`CREATE doc/tasks:${DAY}`]]);
  });
});

describe("with the real engine", () => {
  it("what was written is there for the next planner, and an undo of it is shown", async () => {
    const engine = createSyncEngine({ workspaceId: "w", baseUrl: "", local: { snapshot: create(SnapshotSchema, { syncId: 1n, lifeRecords: [pinRow("0193f5a2-7c1d-7b3e-9f00-1a2b3c4d5e6f", "a", "First")] }) } });
    await engine.start();
    let sent = 0;
    const book = new Book({ engine, now: () => NOW, write: (mutations) => (engine.mutate(mutations.map((m) => ({ ...m, clientMutId: `0193f5a2-7c1d-7b3e-9f00-${String(++sent).padStart(12, "0")}` }))), true) });
    const planner = new Planner({ initial: book.state, now: () => NOW });
    const close = book.connect(planner);
    planner.set({ board: [...planner.s.board, pin("b", "Second")], trip: { t: "Kyoto", date: "2027-04-01" } });
    book.flush();
    await settle();
    const later = new Book({ engine, now: () => NOW, write: () => true });
    expect(later.state).toEqual(planner.s);
    expect(later.state).toMatchObject({ board: [{ cap: "First" }, { cap: "Second" }], trip: { t: "Kyoto" } });
    close();
    await engine.stop();
  });
});
