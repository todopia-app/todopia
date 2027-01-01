import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { BillingApi, BillingResult, Offer } from "../../billing/api";
import type { Commands } from "../../commands";
import { accessOf, Plan, type Access } from "../../sync";
import Paywall from "./Paywall.svelte";

// The paywall's first open in a page without the server (its own module, so no plans are remembered yet): it waits a
// moment for the plans, then says they need a connection, and retries.

const OFFER: Offer = { lifetime: { open: true, price: 49, next: 59, left: 25, founders: 0 }, pass: { usd: 29 }, currency: "USD" };
const trial: Access = { ...accessOf(undefined, 0), plan: Plan.TRIAL, billing: true, accessUntilMs: Date.now() + 9 * 86_400_000, trialDaysLeft: 9 };

describe("Paywall without the server", () => {
  it("says the plans need a connection, and retries", async () => {
    const offer = vi.fn<() => Promise<BillingResult<Offer>>>(async () => ({ ok: false, error: "network" }));
    const api = { offer, upgrade: vi.fn(async () => ({ ok: true as const, value: { open: true, amount: 39.01 } })), checkout: vi.fn(), receipts: vi.fn(), portal: vi.fn() } satisfies BillingApi;
    await render(Paywall, {
      props: {
        commands: { run: vi.fn() } as unknown as Commands,
        access: { current: trial },
        api,
        onclose: vi.fn(),
        mascotLoad: () => Promise.resolve({ isSoftwareWebGL: () => true, mountMascot3D: () => null }),
      },
    });
    await expect.element(page.getByText("Plans need a connection.")).toBeVisible();
    offer.mockResolvedValueOnce({ ok: true, value: OFFER });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.element(page.getByRole("button", { name: "Get Lifetime — $49" })).toBeVisible();
  });
});
