import type { DeviceStorage } from "./device";
import { CURRENCY_IDS, type CurrencyId } from "./domain/currencies";
import { dayOf, daysBetween } from "./domain/dates";
import { isDay } from "./domain/repair";
import type { Market } from "./domain/rates";
import type { Day } from "./domain/types";

// The day's exchange rates on this device (ADR 0099). The server asks for them, never the browser; the page draws from the
// copy and never waits. `ask` is called whenever something might have changed: it goes to the server at most twice a day.
// A month that is over is counted in the rates of its last day: those are asked for once and kept.

const KEY = "tp.life.rates.v1";
const PAST_KEY = "tp.life.rates.past.v1";
const HOUR = 3_600_000;
/** How long a copy does; and an answer that there are none. */
const FRESH = 12 * HOUR;
/** After no answer. */
const AGAIN = HOUR / 6;
/** Days after which a day's rates no longer change: some banks publish theirs later. */
const SETTLED = 3;
/** Ten years of months, 1 KB each. */
const MOST_DAYS = 120;

export interface RateKeeper {
  /** The last answer, whatever its age. */
  readonly market: Market | null;
  /** Asks the server if it is time; resolves with a new answer, or null when there is none. */
  ask(): Promise<Market | null>;
  /** The rates of a past day, if this device has them. */
  on(day: Day): Market | null;
  /** Asks for them if they are not here; resolves as `ask` does. */
  askFor(day: Day): Promise<Market | null>;
}

interface Copy {
  /** When this device got it, ms. */
  at: number;
  market: Market;
}

export function rateKeeper({ storage, send = (...a) => fetch(...a), now = Date.now }: { storage: DeviceStorage; send?: typeof fetch; now?: () => number }): RateKeeper {
  const copy = readCopy(storage);
  let market = copy?.market ?? null;
  let next = copy && copy.at <= now() ? copy.at + FRESH : 0;
  let asking: Promise<Market | null> | undefined;
  let past: Map<Day, Copy> | undefined;
  const pastDays = () => (past ??= readPast(storage));
  const nextFor = new Map<Day, number>();
  const askingFor = new Map<Day, Promise<Market | null>>();

  /** One question to the server. `rest` hears how long to leave it alone. */
  async function fetchRates(query: string, rest: (ms: number) => void): Promise<Market | null> {
    rest(AGAIN);
    try {
      const response = await send(`/api/life/rates${query}`, { credentials: "same-origin" });
      if (!response.ok) {
        // Switched off, or a server that does not know them yet: no use in asking all day.
        const { error } = (await response.json().catch(() => ({}))) as { error?: unknown };
        if (response.status === 404 || error === "rates_off") rest(FRESH);
        return null;
      }
      const answer = marketOf(await response.json());
      if (!answer) throw new Error("no rates in the answer");
      rest(FRESH);
      return answer;
    } catch (error) {
      console.warn("life: no exchange rates for now", error);
      return null;
    }
  }
  function keep(key: string, value: unknown) {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn("life: the exchange rates cannot be kept on this device", error);
    }
  }
  async function fetchLatest(): Promise<Market | null> {
    const answer = await fetchRates("", (ms) => (next = now() + ms));
    if (!answer) return null;
    market = answer;
    keep(KEY, { at: now(), market } satisfies Copy);
    return market;
  }
  async function fetchPast(day: Day): Promise<Market | null> {
    const answer = await fetchRates(`?date=${day}`, (ms) => nextFor.set(day, now() + ms));
    // A server that does not know the question yet answers with the rates of today.
    if (!answer || answer.date > day) return null;
    const days = pastDays();
    days.set(day, { at: now(), market: answer });
    for (const first of days.keys()) if (days.size > MOST_DAYS) days.delete(first);
    keep(PAST_KEY, Object.fromEntries(days));
    return answer;
  }

  return {
    get market() {
      return market;
    },
    ask() {
      if (!asking && now() < next) return Promise.resolve(null);
      return (asking ??= fetchLatest().finally(() => (asking = undefined)));
    },
    on: (day) => pastDays().get(day)?.market ?? null,
    askFor(day) {
      const under = askingFor.get(day);
      if (under) return under;
      const copy = pastDays().get(day);
      if (now() < (nextFor.get(day) ?? 0) || (copy && isSettled(day, copy.at))) return Promise.resolve(null);
      const asked = fetchPast(day).finally(() => askingFor.delete(day));
      askingFor.set(day, asked);
      return asked;
    },
  };
}

const isSettled = (day: Day, at: number): boolean => daysBetween(day, dayOf(new Date(at))) >= SETTLED;

function readPast(storage: DeviceStorage): Map<Day, Copy> {
  try {
    const days = Object.entries(JSON.parse(storage.getItem(PAST_KEY) ?? "{}") as Record<string, { at?: unknown; market?: unknown } | null>);
    return new Map(
      days.flatMap(([day, copy]) => {
        const market = marketOf(copy?.market);
        return isDay(day) && market && typeof copy?.at === "number" ? [[day, { at: copy.at, market }] as const] : [];
      }),
    );
  } catch {
    return new Map(); // blocked or damaged: they are asked for anew
  }
}

function readCopy(storage: DeviceStorage): Copy | null {
  try {
    const { at, market } = JSON.parse(storage.getItem(KEY) ?? "{}") as { at?: unknown; market?: unknown };
    const read = marketOf(market);
    return read && typeof at === "number" ? { at, market: read } : null;
  } catch {
    return null; // blocked or damaged: it is asked for anew
  }
}

/** Only what is a rate of a currency we know. */
function marketOf(value: unknown): Market | null {
  const { base, date, rates } = (value ?? {}) as Record<string, unknown>;
  if (!CURRENCY_IDS.includes(base as CurrencyId) || !isDay(date) || typeof rates !== "object" || rates === null) return null;
  const known = CURRENCY_IDS.flatMap((id) => {
    const rate = (rates as Record<string, unknown>)[id];
    return typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? [[id, rate] as const] : [];
  });
  return known.length ? { base: base as CurrencyId, date, rates: Object.fromEntries(known) } : null;
}
