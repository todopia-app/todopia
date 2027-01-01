import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rateKeeper } from "./rates";

const HOUR = 3_600_000;
const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const TABLE = { base: "USD", date: "2027-01-01", rates: { USD: 1, MDL: 18.76 } };

function open(send: typeof fetch, kept: Record<string, string> = {}) {
  let time = 1_000_000;
  const asked = vi.fn(send);
  const storage = { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => void (kept[key] = value) };
  const start = () => rateKeeper({ storage, send: asked, now: () => time });
  return { keeper: start(), asked, kept, storage, restart: start, pass: (ms: number) => (time += ms) };
}

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("the day's exchange rates", () => {
  it("are asked of our server, kept on the device and there again after a restart", async () => {
    const { keeper, asked, restart } = open(() => answer(TABLE));
    expect(keeper.market).toBeNull();
    expect(await keeper.ask()).toEqual(TABLE);
    expect(asked.mock.calls).toEqual([["/api/life/rates", { credentials: "same-origin" }]]);
    const again = restart();
    expect(again.market).toEqual(TABLE);
    expect(await again.ask()).toBeNull();
    expect(asked).toHaveBeenCalledOnce();
  });

  it("are asked for twice a day at most, and once at a time", async () => {
    const { keeper, asked, pass } = open(() => answer(TABLE));
    await Promise.all([keeper.ask(), keeper.ask()]);
    pass(11 * HOUR);
    await keeper.ask();
    expect(asked).toHaveBeenCalledTimes(1);
    pass(HOUR);
    await keeper.ask();
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("stay as they were when nobody answers; the next try comes in ten minutes", async () => {
    let fails = false;
    const { keeper, asked, pass } = open(() => (fails ? Promise.reject(new TypeError("offline")) : answer(TABLE)));
    await keeper.ask();
    fails = true;
    pass(12 * HOUR);
    expect(await keeper.ask()).toBeNull();
    expect(keeper.market).toEqual(TABLE);
    pass(HOUR / 6 - 1);
    await keeper.ask();
    expect(asked).toHaveBeenCalledTimes(2);
    fails = false;
    pass(1);
    expect(await keeper.ask()).toEqual(TABLE);
  });

  it("rest for half a day where the server has none", async () => {
    for (const [body, status] of [[{ error: "rates_off" }, 503], ["404 page not found", 404]] as const) {
      const { keeper, asked, pass } = open(() => answer(body, status));
      await keeper.ask();
      pass(11 * HOUR);
      await keeper.ask();
      expect(asked).toHaveBeenCalledOnce();
    }
    const busy = open(() => answer({ error: "unavailable" }, 503));
    await busy.keeper.ask();
    busy.pass(HOUR);
    await busy.keeper.ask();
    expect(busy.asked).toHaveBeenCalledTimes(2);
  });

  it("are read with care: no rate is better than a wrong one", async () => {
    const mixed = { ...TABLE, rates: { USD: 1, EUR: 0, GBP: "0.8", MDL: 18.76, RUB: null, XAU: 3 } };
    expect(await open(() => answer(mixed)).keeper.ask()).toEqual(TABLE);
    for (const broken of [null, [], {}, { ...TABLE, base: "XXX" }, { ...TABLE, date: "soon" }, { ...TABLE, rates: {} }]) {
      expect(await open(() => answer(broken)).keeper.ask(), JSON.stringify(broken)).toBeNull();
    }
    for (const damaged of ["{", "null", '{"at":1}', JSON.stringify({ at: "x", market: TABLE })]) {
      expect(open(() => answer(TABLE), { "tp.life.rates.v1": damaged }).keeper.market, damaged).toBeNull();
    }
  });

  it("a copy from a clock that ran ahead is used and renewed", async () => {
    const { keeper, asked } = open(() => answer(TABLE), { "tp.life.rates.v1": JSON.stringify({ at: 9_000_000_000_000, market: TABLE }) });
    expect(keeper.market).toEqual(TABLE);
    await keeper.ask();
    expect(asked).toHaveBeenCalledOnce();
  });

  it("do without a storage that is full", async () => {
    const keeper = rateKeeper({ storage: { getItem: () => null, setItem: () => { throw new Error("full"); } }, send: () => answer(TABLE), now: () => 1 });
    expect(await keeper.ask()).toEqual(TABLE);
    expect(keeper.market).toEqual(TABLE);
  });

  const DAY = "2026-11-30";
  const THEN = { base: "USD", date: DAY, rates: { USD: 1, MDL: 18.36 } };
  // The clock of these starts in January 2027.
  const later = (send: typeof fetch, kept: Record<string, string> = {}) => {
    const one = open(send, kept);
    one.pass(Date.UTC(2027, 0, 5) - 1_000_000);
    return one;
  };

  it("of a past day are asked for once and kept on the device", async () => {
    const { keeper, asked, restart, pass } = later((url) => answer(String(url).includes("date") ? THEN : TABLE));
    expect(keeper.on(DAY)).toBeNull();
    expect(await Promise.all([keeper.askFor(DAY), keeper.askFor(DAY)])).toEqual([THEN, THEN]);
    expect(asked.mock.calls).toEqual([[`/api/life/rates?date=${DAY}`, { credentials: "same-origin" }]]);
    expect(keeper.on(DAY)).toEqual(THEN);
    expect(keeper.market).toBeNull();
    pass(1000 * HOUR);
    const again = restart();
    expect(again.on(DAY)).toEqual(THEN);
    expect(await again.askFor(DAY)).toBeNull();
    expect(asked).toHaveBeenCalledOnce();
  });

  it("of a day that is hardly over are asked for again: a bank may be late", async () => {
    const [day, table] = ["2027-01-04", { ...THEN, date: "2027-01-04" }];
    const { keeper, asked, pass } = later(() => answer(table));
    await keeper.askFor(day);
    await keeper.askFor(day);
    expect(asked).toHaveBeenCalledTimes(1);
    pass(96 * HOUR);
    await keeper.askFor(day);
    pass(96 * HOUR);
    await keeper.askFor(day);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("of today are none of a past day: a server that does not know the question says nothing", async () => {
    const { keeper } = later(() => answer({ ...TABLE, date: "2027-01-05" }));
    expect(await keeper.askFor(DAY)).toBeNull();
    expect(keeper.on(DAY)).toBeNull();
  });

  it("of past days rest after a failure, each by itself, and damaged copies are none", async () => {
    let fails = true;
    const { keeper, asked, pass } = later(() => (fails ? Promise.reject(new TypeError("offline")) : answer(THEN)), { "tp.life.rates.past.v1": JSON.stringify({ [DAY]: { at: "x", market: THEN }, soon: { at: 1, market: THEN } }) });
    expect(keeper.on(DAY)).toBeNull();
    await keeper.askFor(DAY);
    await keeper.askFor(DAY);
    expect(asked).toHaveBeenCalledTimes(1);
    await keeper.askFor("2026-10-31");
    expect(asked).toHaveBeenCalledTimes(2);
    fails = false;
    pass(HOUR / 6);
    expect(await keeper.askFor(DAY)).toEqual(THEN);
  });
});
