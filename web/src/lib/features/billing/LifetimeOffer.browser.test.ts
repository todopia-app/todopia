import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { BillingApi, Offer } from "../../billing/api";
import type { Commands } from "../../commands";
import { ScheduleKind, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { SyncEngine } from "../../sync";
import { offersLifetime } from "./plan-text";
import { accessOf, Plan, type Access } from "../../sync";
import LifetimeOffer from "./LifetimeOffer.svelte";

// The Lifetime offer after the first success: when it shows, that it shows once, and what its two ways out do.

const LADDER: Offer["lifetime"] = { open: true, price: 59, next: 69, left: 12, founders: 500 };
const CALM = 20;

/** The store the offer watches: tasks by id with their schedule, and the change feed. */
function fakeEngine(first: Record<string, ScheduleKind> = {}) {
  const tasks = new Map(Object.entries(first).map(([id, scheduleKind]) => [id, { id, scheduleKind } as Task]));
  const feed = new Set<(b: { task: string[] }) => void>();
  return {
    engine: { tasks, status: "synced", onChange: (cb: never) => (feed.add(cb), () => feed.delete(cb)) } as unknown as SyncEngine,
    put(id: string, scheduleKind: ScheduleKind) {
      tasks.set(id, { id, scheduleKind } as Task);
      for (const cb of feed) cb({ task: [id] });
    },
  };
}

type Answer = Awaited<ReturnType<BillingApi["offer"]>>;
const answer = (lifetime = LADDER): Answer => ({ ok: true, value: { lifetime, pass: { usd: 29 }, currency: "USD" } });

async function mount(o: { tasks?: Record<string, ScheduleKind>; offer?: Answer; due?: boolean; blocked?: boolean; storage?: Storage | null } = {}) {
  const e = fakeEngine(o.tasks);
  const run = vi.fn(() => "ran");
  const offer = vi.fn(async () => o.offer ?? answer());
  const props = {
    engine: e.engine,
    commands: { run } as unknown as Commands,
    userId: "u1",
    storage: o.storage === undefined ? localStorage : o.storage,
    due: o.due ?? false,
    blocked: o.blocked ?? false,
    api: { offer } as unknown as BillingApi,
    calmMs: CALM,
  };
  const screen = await render(LifetimeOffer, { props });
  return { ...e, run, offer, screen, props };
}

const card = () => page.getByRole("region", { name: "Lifetime offer" });
const settle = () => new Promise((r) => setTimeout(r, CALM * 6));

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("LifetimeOffer", () => {
  it("shows the server's price and seats after the first task on the calendar, not after one without a date", async () => {
    const s = await mount();
    s.put("a", ScheduleKind.NONE);
    await settle();
    expect(s.offer).not.toHaveBeenCalled();
    s.put("b", ScheduleKind.TIMED);
    await expect.element(card().getByText("Lifetime is one payment of $59. 12 left at this price.")).toBeVisible();
  });

  it("is not for an account that had a task on its calendar before", async () => {
    const s = await mount({ tasks: { old: ScheduleKind.ALL_DAY } });
    s.put("b", ScheduleKind.TIMED);
    await settle();
    expect(s.offer).not.toHaveBeenCalled();
    await expect.element(card()).not.toBeInTheDocument();
  });

  it("shows after the first import, whatever was on the calendar", async () => {
    await mount({ tasks: { old: ScheduleKind.TIMED }, due: true });
    await expect.element(card()).toBeVisible();
  });

  it("See Lifetime opens the plans, No thanks closes; neither comes back", async () => {
    const first = await mount({ due: true });
    await card().getByRole("button", { name: "See Lifetime" }).click();
    expect(first.run.mock.calls).toEqual([["billing.open"]]);
    await expect.element(card()).not.toBeInTheDocument();
    await first.screen.unmount();

    localStorage.clear();
    const second = await mount({ due: true });
    await card().getByRole("button", { name: "No thanks" }).click();
    expect(second.run).not.toHaveBeenCalled();
    await expect.element(card()).not.toBeInTheDocument();
    await second.screen.unmount();

    const third = await mount({ due: true });
    await settle();
    expect(third.offer).not.toHaveBeenCalled();
    await expect.element(card()).not.toBeInTheDocument();
  });

  it.each<[string, Answer]>([
    ["the offer did not load", { ok: false, error: "network" }],
    ["the ladder is closed", answer({ ...LADDER, open: false, left: 0 })],
  ])("shows nothing, and spends nothing, when %s", async (_, offer) => {
    await mount({ due: true, offer });
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });

  it("shows nothing on a device that cannot remember it", async () => {
    await mount({ due: true, storage: null });
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
  });

  it("waits for an open dialog, a blocked shell and a pressed pointer", async () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    const s = await mount({ due: true, blocked: true });
    await settle();
    await s.screen.rerender({ ...s.props, blocked: false });
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
    window.dispatchEvent(new PointerEvent("pointerdown"));
    dialog.remove();
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
    window.dispatchEvent(new PointerEvent("pointerup"));
    await expect.element(card()).toBeVisible();
  });
});

it("offersLifetime: a running trial only", () => {
  const acc = (o: Partial<Access>): Access => ({ ...accessOf(undefined, 0), billing: true, plan: Plan.TRIAL, ...o });
  expect(offersLifetime(acc({}))).toBe(true);
  expect(offersLifetime(acc({ canEdit: false }))).toBe(false);
  expect(offersLifetime(acc({ billing: false }))).toBe(false);
  for (const plan of [Plan.LIFETIME, Plan.YEAR_PASS, Plan.UNLIMITED, Plan.PRO_MONTHLY]) expect(offersLifetime(acc({ plan }))).toBe(false);
});
