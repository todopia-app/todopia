import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { createRawSnippet } from "svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import { fakeCalendar, fakeContext, fakeEngine, fakeNotifications, fakeView } from "../../../../test/commands-fixtures";

// The settings screen's Reminders section is its own lazy chunk: "Loading…" while it is pending and
// an alert when it fails (M5c Task 12). The mocked module's load is held, then rejected.

// The gate exists before anything imports the screen, so `reject` is never a placeholder; whichever
// number of times the mock factory runs, it hands out the same pending promise.
const gate = vi.hoisted(() => {
  let reject!: (e: Error) => void;
  const pending = new Promise<never>((_, r) => (reject = r));
  pending.catch(() => {}); // the rejection is observed by the screen's `{#await}`, not unhandled
  return { pending, reject };
});

vi.mock("./RemindersSettings.svelte", () => gate.pending);

import type { SettingsSection } from "../../commands";
import SettingsScreen from "./SettingsScreen.svelte";

// The screen as `Shell` hosts it: a nav click asks for the section (`onsection`), the route hands it back (`section`).
async function mount(props: object) {
  const holder: { screen?: Awaited<ReturnType<typeof render<typeof SettingsScreen>>> } = {};
  const onsection = (section: SettingsSection) => void holder.screen!.rerender({ section });
  holder.screen = await render(SettingsScreen, {
    props: { ...props, calendar: fakeCalendar(), view: fakeView(), onsection, themeChoice: { theme: "", light: "", dark: "" }, systemDark: false, onpreviewtheme: () => {}, onclosedialog: () => {} } as never,
  });
  return holder.screen;
}

describe("SettingsScreen reminders chunk", () => {
  it("shows Loading… while the chunk is pending and an alert when it fails", async () => {
    await page.viewport(900, 800);
    const engine = fakeEngine({ reactive: true });
    const notifications = fakeNotifications();
    const commands = createCommands(fakeContext(engine, { notifications }), createRegistry(commandDefs));
    const account = {
      account: { email: "a@b.c", userId: "u1" },
      engine,
      refreshMe: () => Promise.resolve({ ok: false, error: { code: "network" } }),
    } as never;
    const auth = { providers: () => Promise.resolve({ ok: true, value: { names: [], trial: false } }) } as never;
    const screen = await mount({ account, auth, commands, notifications });
    await screen.getByRole("button", { name: "Reminders" }).click();
    await expect.element(screen.getByRole("heading", { name: "Reminders" })).toBeVisible();
    await expect.element(screen.getByText("Loading…")).toBeVisible();
    gate.reject(new Error("offline"));
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Reminder settings could not load.");
  });
});

// The Import section (TickTick import spec §10): the last of the Account group, its own lazy chunk, loaded when shown.
describe("SettingsScreen import section", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens Settings → Import from the nav, for this workspace", async () => {
    await page.viewport(900, 800);
    const f = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ runs: [] }))));
    vi.stubGlobal("fetch", f);
    const engine = fakeEngine({ reactive: true });
    const notifications = fakeNotifications();
    const commands = createCommands(fakeContext(engine, { notifications }), createRegistry(commandDefs));
    const account = {
      account: { email: "a@b.c", userId: "u1", workspaceId: "w9", storageQuota: 0, attachments: false },
      engine,
      refreshMe: () => Promise.resolve({ ok: false, error: { code: "network" } }),
    } as never;
    const auth = { providers: () => Promise.resolve({ ok: true, value: { names: [], trial: false } }) } as never;
    const screen = await mount({ account, auth, commands, notifications });
    await screen.getByRole("button", { name: "Import" }).click();
    await expect.element(screen.getByRole("heading", { name: "Import" })).toBeVisible();
    await expect.element(screen.getByText("Generate backup")).toBeVisible();
    expect(f).toHaveBeenCalledWith("/api/import/runs?ws=w9", expect.objectContaining({ method: "GET" }));
    screen.unmount();
  });
});

// The Storage section (M5d §8.6): its own lazy chunk, after Reminders, only when the server stores attachments.
describe("SettingsScreen storage section", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function open(over: { attachments: boolean; storageQuota?: number }) {
    await page.viewport(900, 800);
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ used: 125829120, quota: 1073741824 }))));
    const engine = fakeEngine({ reactive: true });
    const notifications = fakeNotifications();
    const commands = createCommands(fakeContext(engine, { notifications }), createRegistry(commandDefs));
    const account = {
      account: { email: "a@b.c", userId: "u1", storageQuota: 1073741824, ...over },
      engine,
      refreshMe: () => Promise.resolve({ ok: false, error: { code: "network" } }),
    } as never;
    const auth = { providers: () => Promise.resolve({ ok: true, value: { names: [], trial: false } }) } as never;
    return mount({ account, auth, commands, notifications });
  }

  it("lists Storage in the Account group, after Account, and shows the usage there", async () => {
    const screen = await open({ attachments: true });
    const items = [...document.querySelectorAll("nav button")].map((b) => b.textContent?.trim());
    expect(items).toEqual(["Appearance", "Pages", "Calendar", "Connected calendars", "Tasks", "Reminders", "Weather", "Account", "Storage", "Import", "AI assistants"]);
    await screen.getByRole("button", { name: "Storage" }).click();
    await expect.element(screen.getByRole("heading", { name: "Storage" })).toBeVisible();
    await expect.element(screen.getByText("120 MB of 1 GB used")).toBeVisible();
    screen.unmount();
  });

  it("offers no Storage section when the server stores no attachments", async () => {
    const screen = await open({ attachments: false });
    await expect.element(screen.getByRole("button", { name: "Account" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Storage" }).elements()).toHaveLength(0);
    screen.unmount();
  });
});

// Settings → AI assistants (AI assistants spec §1.1, §6): in the Account group after Import; its body is the snippet `app`
// hands in (the assistants feature's lazy section: features never import each other). Before Plan's tests, whose last one
// falls back to the first section, which the dialog's tests start from.
describe("SettingsScreen assistants section", () => {
  it("offers AI assistants after Import and renders the handed-in body", async () => {
    await page.viewport(900, 800);
    const engine = fakeEngine({ reactive: true });
    const notifications = fakeNotifications();
    const commands = createCommands(fakeContext(engine, { notifications }), createRegistry(commandDefs));
    const account = { account: { email: "a@b.c", userId: "u1", attachments: false }, engine, refreshMe: () => Promise.resolve({ ok: false, error: { code: "network" } }) } as never;
    const auth = { providers: () => Promise.resolve({ ok: true, value: { names: [], trial: false } }) } as never;
    const assistants = createRawSnippet(() => ({ render: () => "<p>the assistants body</p>" }));
    const screen = await mount({ account, auth, commands, notifications, assistants, section: "assistants" });
    const items = [...document.querySelectorAll("nav button")].map((b) => b.textContent?.trim());
    expect(items.slice(-2)).toEqual(["Import", "AI assistants"]);
    await expect.element(screen.getByRole("heading", { name: "AI assistants" })).toBeVisible();
    await expect.element(screen.getByText("the assistants body")).toBeVisible();
    screen.unmount();
  });
});

// Settings → Plan (billing spec §5.4): last in the Account group, only with billing on; its body is the snippet `app`
// hands in (the billing feature's lazy section).
describe("SettingsScreen plan section", () => {
  async function open(billing: boolean) {
    await page.viewport(900, 800);
    const engine = fakeEngine({ reactive: true });
    const notifications = fakeNotifications();
    const commands = createCommands(fakeContext(engine, { notifications }), createRegistry(commandDefs));
    const account = { account: { email: "a@b.c", userId: "u1", attachments: false }, engine, refreshMe: () => Promise.resolve({ ok: false, error: { code: "network" } }) } as never;
    const auth = { providers: () => Promise.resolve({ ok: true, value: { names: [], trial: false } }) } as never;
    const plan = createRawSnippet(() => ({ render: () => "<p>the plan body</p>" }));
    return mount({ account, auth, commands, notifications, billing, plan });
  }

  it("offers Plan last with billing on and renders the handed-in body", async () => {
    const screen = await open(true);
    const items = [...document.querySelectorAll("nav button")].map((b) => b.textContent?.trim());
    expect(items.at(-1)).toBe("Plan");
    await screen.getByRole("button", { name: "Plan" }).click();
    await expect.element(screen.getByRole("heading", { name: "Plan" })).toBeVisible();
    await expect.element(screen.getByText("the plan body")).toBeVisible();
    screen.unmount();
  });

  it("offers no Plan with billing off", async () => {
    const screen = await open(false);
    await expect.element(screen.getByRole("button", { name: "Account" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Plan" }).elements()).toHaveLength(0);
    screen.unmount();
  });
});

// The screen is a dialog over the planner (settings polish 2026-11-21): one section at a time, chosen in the nav
// (the current one `aria-current="page"`) and kept across visits; `Esc` and × go home.
describe("SettingsScreen dialog", () => {
  async function open() {
    await page.viewport(1280, 800);
    const engine = fakeEngine({ reactive: true });
    const notifications = fakeNotifications();
    const commands = createCommands(fakeContext(engine, { notifications }), createRegistry(commandDefs));
    const run = vi.spyOn(commands, "run");
    const account = {
      account: { email: "a@b.c", userId: "u1" },
      engine,
      refreshMe: () => Promise.resolve({ ok: false, error: { code: "network" } }),
    } as never;
    const auth = { providers: () => Promise.resolve({ ok: true, value: { names: [], trial: false } }) } as never;
    const screen = await mount({ account, auth, commands, notifications });
    return { screen, run };
  }

  it("shows one section at a time and returns to the last one on the next visit", async () => {
    const first = await open();
    await expect.element(first.screen.getByRole("dialog", { name: "Settings" })).toBeVisible();
    // Appearance is the first section (themes spec).
    await expect.element(first.screen.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await first.screen.getByRole("button", { name: "Account" }).click();
    await expect.element(first.screen.getByRole("button", { name: "Account" })).toHaveAttribute("aria-current", "page");
    await expect.element(first.screen.getByText("a@b.c")).toBeVisible();
    expect(first.screen.getByRole("heading", { name: "Appearance" }).elements()).toHaveLength(0);
    first.screen.unmount();
    const second = await open();
    await expect.element(second.screen.getByRole("button", { name: "Account" })).toHaveAttribute("aria-current", "page");
    await second.screen.getByRole("button", { name: "Calendar", exact: true }).click();
    second.screen.unmount();
  });

  it("goes home on Esc and on ×", async () => {
    const { screen, run } = await open();
    await userEvent.keyboard("{Escape}");
    expect(run).toHaveBeenCalledWith("nav.home");
    run.mockClear();
    await screen.getByRole("button", { name: "Close" }).click();
    expect(run).toHaveBeenCalledWith("nav.home");
    screen.unmount();
  });

  it("opens on the section the route names and follows it while open", async () => {
    const { screen } = await open();
    await screen.rerender({ section: "reminders" });
    await expect.element(screen.getByRole("heading", { name: "Reminders" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Reminders" })).toHaveAttribute("aria-current", "page");
    await screen.rerender({ section: "account" });
    await expect.element(screen.getByText("a@b.c")).toBeVisible();
    await screen.getByRole("button", { name: "Calendar", exact: true }).click();
    screen.unmount();
  });
});
