import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../lib/commands";
import type * as SettingsModule from "../lib/features/account/settings-screen";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";

// The settings host renders the screen from its lazy chunk (M5a R1): "Loading…" while it is pending,
// the screen once it resolves (in the mount's flush when it is already loaded), a message when the
// load fails, and the next mount retries. Loading and the failure show in a settings-sized dialog, like the screen.

let resolveLoad!: (m: typeof SettingsModule) => void;
let rejectLoad!: (e: Error) => void;
let loadedModule: typeof SettingsModule | undefined;
const loadSettings = vi.fn(
  () =>
    new Promise<typeof SettingsModule>((r, j) => {
      resolveLoad = (m) => r((loadedModule = m));
      rejectLoad = j;
    }),
);

vi.mock("./settings-chunk", () => ({ loadSettings: () => loadSettings(), loadedSettings: () => loadedModule }));

import SettingsHost from "./SettingsHost.svelte";


/** `section`: the route's section, shown with an engine (every section but Account needs one). */
async function setup(section?: "assistants") {
  const engine = fakeEngine({ reactive: true });
  const ctx = fakeContext(engine);
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const account = { account: { email: "a@b.c", userId: "u1" }, engine: section ? engine : undefined, refreshMe: () => Promise.resolve({ ok: false, error: "network" }) } as never;
  const auth = { providers: () => Promise.resolve({ ok: true, value: { names: [], trial: false } }) } as never;
  return render(SettingsHost, { props: { account, auth, commands, notifications: ctx.notifications, calendar: ctx.calendar, view: ctx.view, section, onsection: () => {}, themeChoice: { theme: "", light: "", dark: "" }, systemDark: false, onpreviewtheme: () => {}, onclosedialog: () => {}, access: ctx.access } });
}

const actualScreen = () => vi.importActual<typeof SettingsModule>("../lib/features/account/settings-screen");

beforeEach(async () => {
  await page.viewport(1280, 800);
  loadedModule = undefined;
  loadSettings.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SettingsHost", () => {
  it("shows Loading… while the chunk is pending, then the screen", async () => {
    const screen = await setup();
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    resolveLoad(await actualScreen());
    await expect.element(page.getByRole("navigation", { name: "Settings" })).toBeVisible();
    expect(document.querySelector('[role="status"]')?.textContent).not.toBe("Loading…");
    screen.unmount();
  });

  it("renders the screen in the mount's flush when the chunk is already loaded", async () => {
    loadedModule = await actualScreen();
    const screen = await setup();
    await expect.element(page.getByRole("navigation", { name: "Settings" })).toBeVisible();
    expect(loadSettings).not.toHaveBeenCalled();
    screen.unmount();
  });

  it("shows a message when the load fails, and the next mount retries", async () => {
    const first = await setup();
    await expect.poll(() => loadSettings.mock.calls.length).toBe(1);
    rejectLoad(new Error("offline"));
    await expect.element(page.getByRole("alert")).toHaveTextContent("Settings could not load.");
    first.unmount();
    const second = await setup();
    await expect.poll(() => loadSettings.mock.calls.length).toBe(2);
    await expect.element(page.getByRole("status")).toHaveTextContent("Loading…");
    second.unmount();
  });

  it("hands Settings → AI assistants its section from the assistants chunk", async () => {
    const f = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/grants") ? [] : { actions: [], next: "" }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    loadedModule = await actualScreen();
    const screen = await setup("assistants");
    await expect.element(page.getByRole("heading", { name: "AI assistants" })).toBeVisible();
    await expect.element(page.getByRole("heading", { name: "Connect", exact: true })).toBeVisible();
    await expect.element(page.getByText("No assistant connected yet.")).toBeVisible();
    expect(f).toHaveBeenCalledWith("/api/assistants/grants", expect.objectContaining({ method: "GET" }));
    screen.unmount();
  });
});
