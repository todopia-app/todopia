import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { settings, task } from "../../../../test/sync-fixtures";
import type { BillingApi, Offer } from "../../billing/api";
import type { Commands } from "../../commands";
import type { SyncEngine, Task } from "../../sync";
import OfferHost from "./OfferHost.svelte";
import LifetimeOffer from "./LifetimeOffer.svelte";

// The Lifetime offer: when it shows, that it shows once for the account, and what its two ways out do. The rule of the
// later day is `offer-rule.test.ts`'s.

const LADDER: Offer["lifetime"] = { open: true, price: 59, next: 69, left: 12, founders: 500 };
const CALM = 20;
const DAY = 86_400_000;

type Answer = Awaited<ReturnType<BillingApi["offer"]>>;
const answer = (lifetime = LADDER): Answer => ({ ok: true, value: { lifetime, pass: { usd: 29 }, currency: "USD" } });

/** What the server keeps for the account: every device of a test reads it, and `billing.offerShown` writes it. */
let seen = false;
beforeEach(() => {
  seen = false;
});

interface Opts {
  /** The account's age in days: 0 = created now. */
  age?: number;
  tasks?: Task[];
  status?: SyncEngine["status"];
  offer?: Answer;
  due?: boolean;
  blocked?: boolean;
}

function device(o: Opts) {
  const run = vi.fn((id: string) => {
    if (id === "billing.offerShown") seen = true;
    return "ran";
  });
  const offer = vi.fn(async () => o.offer ?? answer());
  const row = () => settings("s1", "u1", { timezone: "UTC", createdAt: timestampFromMs(Date.now() - (o.age ?? 0) * DAY), lifetimeOfferSeen: seen });
  const props = {
    engine: { tasks: new Map((o.tasks ?? [task("t1")]).map((t) => [t.id, t])), status: o.status ?? "synced", settingsOf: row } as unknown as SyncEngine,
    commands: { run } as unknown as Commands,
    userId: "u1",
    due: o.due ?? false,
    blocked: o.blocked ?? false,
    api: { offer } as unknown as BillingApi,
    calmMs: CALM,
  };
  return { run, offer, props };
}

async function mount(o: Opts = {}) {
  const d = device(o);
  return { ...d, screen: await render(LifetimeOffer, { props: d.props }) };
}

const card = () => page.getByRole("region", { name: "Lifetime offer" });
const settle = () => new Promise((r) => setTimeout(r, CALM * 6));

describe("LifetimeOffer", () => {
  it("shows the server's price and seats to an account back on a later day, and remembers it as it shows", async () => {
    const s = await mount({ age: 1 });
    await expect.element(card().getByText("Lifetime is one payment of $59. 12 left at this price.")).toBeVisible();
    expect(s.run.mock.calls).toEqual([["billing.offerShown"]]);
  });

  it.each<[string, Opts]>([
    ["on the first day", { age: 0 }],
    ["without a task", { age: 1, tasks: [] }],
    ["offline", { age: 1, status: "offline" }],
    ["before the first catch-up", { age: 1, status: "syncing" }],
  ])("asks for nothing and shows nothing %s", async (_, o) => {
    const s = await mount(o);
    await settle();
    expect(s.offer).not.toHaveBeenCalled();
    await expect.element(card()).not.toBeInTheDocument();
  });

  it("shows on the first day right after the first import", async () => {
    await mount({ age: 0, due: true });
    await expect.element(card()).toBeVisible();
  });

  it("a tab left open meets it when the person returns on the later day", async () => {
    const s = await mount({ age: 0 });
    const real = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(real + DAY);
    try {
      // The row's own day must not move with the clock.
      const created = settings("s1", "u1", { timezone: "UTC", createdAt: timestampFromMs(real) });
      s.props.engine.settingsOf = () => created;
      await settle();
      expect(s.offer).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("focus"));
      await expect.element(card()).toBeVisible();
    } finally {
      now.mockRestore();
    }
  });

  it("See Lifetime opens the plans, No thanks closes", async () => {
    const first = await mount({ due: true });
    await card().getByRole("button", { name: "See Lifetime" }).click();
    expect(first.run.mock.calls).toEqual([["billing.offerShown"], ["billing.open"]]);
    await expect.element(card()).not.toBeInTheDocument();
    await first.screen.unmount();

    seen = false;
    const second = await mount({ due: true });
    await card().getByRole("button", { name: "No thanks" }).click();
    expect(second.run.mock.calls).toEqual([["billing.offerShown"]]);
    await expect.element(card()).not.toBeInTheDocument();
  });

  it("a second device of the account does not show it again", async () => {
    const first = await mount({ age: 1 });
    await expect.element(card()).toBeVisible();
    await first.screen.unmount();
    const second = await mount({ age: 2, due: true });
    await settle();
    expect(second.offer).not.toHaveBeenCalled();
    await expect.element(card()).not.toBeInTheDocument();
  });

  it.each<[string, Answer]>([
    ["the offer did not load", { ok: false, error: "network" }],
    ["the ladder is closed", answer({ ...LADDER, open: false, left: 0 })],
  ])("shows nothing, and spends nothing, when %s", async (_, offer) => {
    const s = await mount({ due: true, offer });
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
    expect(s.run).not.toHaveBeenCalled();
  });

  it("waits for an open dialog, a field being typed in, a blocked shell and a pressed pointer", async () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    const field = document.createElement("input");
    document.body.append(dialog, field);
    const s = await mount({ due: true, blocked: true });
    await settle();
    await s.screen.rerender({ ...s.props, blocked: false });
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
    field.focus();
    dialog.remove();
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
    window.dispatchEvent(new PointerEvent("pointerdown"));
    field.remove();
    await settle();
    await expect.element(card()).not.toBeInTheDocument();
    window.dispatchEvent(new PointerEvent("pointerup"));
    await expect.element(card()).toBeVisible();
  });
});

describe("OfferHost", () => {
  it("loads the offer for an account that has not seen it, and nothing for one that has", async () => {
    const host = (o: Opts) => {
      const { engine, commands, userId, due, blocked } = device(o).props;
      return render(OfferHost, { props: { engine, commands, userId, due, blocked } });
    };
    seen = true;
    const known = await host({});
    await settle();
    expect(known.container.querySelector("[aria-live]")).toBeNull();
    await known.unmount();
    seen = false;
    const fresh = await host({});
    await expect.poll(() => fresh.container.querySelector("[aria-live]")).not.toBeNull();
  });
});
