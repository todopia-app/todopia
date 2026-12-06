import { flushSync } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Plan, type Entitlement } from "../core/pb/todopia/sync/v1/entities_pb";
import { entitlement, ts } from "../../../test/sync-fixtures";
import { createAccess } from "./access.svelte";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-04T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

/** An engine whose entitlement rows the test edits (reactive, like the store). */
function rows(...init: Entitlement[]) {
  const map = new SvelteMap(init.map((e) => [e.id, e]));
  return { map, engine: { entitlements: () => [...map.values()] } };
}

/** Every `current` an effect saw, as `[canEdit, trialDaysLeft]`. */
function watch(access: ReturnType<typeof createAccess>) {
  const seen: [boolean, number | null][] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      const a = access.current;
      seen.push([a.canEdit, a.trialDaysLeft]);
    });
  });
  flushSync();
  return { seen, stop };
}

describe("createAccess", () => {
  it("no row can edit, with no timer", () => {
    const access = createAccess(rows().engine);
    expect(access.current).toMatchObject({ canEdit: true, billing: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("locks at the trial's end without a reload, counting the days down on the way", async () => {
    const access = createAccess(rows(entitlement({ plan: Plan.TRIAL, accessUntil: ts(NOW + 2 * DAY - 1000) })).engine);
    const { seen, stop } = watch(access);
    expect(seen).toEqual([[true, 2]]);
    await vi.advanceTimersByTimeAsync(DAY - 1000);
    flushSync();
    expect(seen).toEqual([[true, 2], [true, 1]]);
    await vi.advanceTimersByTimeAsync(DAY - 1);
    flushSync();
    expect(seen.at(-1)).toEqual([true, 1]);
    await vi.advanceTimersByTimeAsync(1);
    flushSync();
    expect(seen.at(-1)).toEqual([false, null]);
    expect(vi.getTimerCount()).toBe(0); // nothing more to wait for
    stop();
  });

  it("follows the row: a payment unlocks at once and re-arms for the new end", async () => {
    const { map, engine } = rows(entitlement({ plan: Plan.TRIAL, accessUntil: ts(NOW - DAY) }));
    const access = createAccess(engine);
    const { seen, stop } = watch(access);
    expect(seen).toEqual([[false, null]]);
    map.set("u1", entitlement({ plan: Plan.PRO_MONTHLY, accessUntil: ts(NOW + 40 * DAY), renews: true }));
    flushSync();
    expect(seen.at(-1)).toEqual([true, null]);
    // 40 days is past setTimeout's longest delay: reached in steps, still on time.
    await vi.advanceTimersByTimeAsync(40 * DAY - 1);
    flushSync();
    expect(seen.at(-1)).toEqual([true, null]);
    await vi.advanceTimersByTimeAsync(1);
    flushSync();
    expect(seen.at(-1)).toEqual([false, null]);
    stop();
  });

  it("dispose clears the timer and arms none after it", () => {
    const access = createAccess(rows(entitlement({ plan: Plan.TRIAL, accessUntil: ts(NOW + 2 * DAY) })).engine);
    void access.current;
    expect(vi.getTimerCount()).toBe(1);
    access.dispose();
    expect(vi.getTimerCount()).toBe(0);
    // A read after dispose still answers, without a timer.
    expect(access.current.canEdit).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
