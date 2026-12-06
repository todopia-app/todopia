import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { CalendarAccountState, CalendarLoadState } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { calendarAccount, externalCalendar, ts } from "../../../test/sync-fixtures";
import ExternalCalendarList from "./ExternalCalendarList.svelte";

// The rows of the Calendars window and Settings → Connected calendars (spec 2026-11-27 §5.2): accounts with their
// calendars, a switch per row, a menu per calendar and per account, the connect offer.

afterEach(() => vi.unstubAllGlobals());

function setup(o: { accounts?: ReturnType<typeof calendarAccount>[]; calendars?: ReturnType<typeof externalCalendar>[]; compact?: boolean; demo?: boolean } = {}) {
  const engine = fakeEngine({
    reactive: true,
    calendarAccounts: o.accounts ?? [calendarAccount("a1", { email: "work@example.com", createdAt: ts(1000) }), calendarAccount("a2", { email: "me@example.com", createdAt: ts(2000) })],
    externalCalendars: o.calendars ?? [
      externalCalendar("c2", { accountId: "a1", name: "Team OOO", sortKey: "b", color: "amber" }),
      externalCalendar("c1", { accountId: "a1", name: "Meetings", sortKey: "a" }),
      externalCalendar("c3", { accountId: "a2", name: "Personal", sortKey: "a", hidden: true, loadState: CalendarLoadState.OFF }),
    ],
  });
  const ctx = fakeContext(engine, { account: { account: { userId: "u1", workspaceId: "w1" } } as never, demo: o.demo ?? false });
  const commands = createCommands(ctx, createRegistry(commandDefs), { apple: true });
  const screen = render(ExternalCalendarList, { props: { engine, commands, compact: o.compact ?? true } });
  return { engine, ctx, commands, screen };
}

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-calendar-id]")];
const row = (id: string) => document.querySelector<HTMLElement>(`[data-calendar-id="${id}"]`)!;
const toggle = (id: string) => row(id).querySelector<HTMLElement>('[role="checkbox"]')!;

describe("ExternalCalendarList", () => {
  it("rows group by account in order", () => {
    setup();
    const groups = [...document.querySelectorAll<HTMLElement>("[data-account-id]")].map((g) => [
      g.querySelector(".email")!.textContent,
      [...g.querySelectorAll("[data-calendar-id] .name")].map((n) => n.textContent),
    ]);
    expect(groups).toEqual([
      ["work@example.com", ["Meetings", "Team OOO"]],
      ["me@example.com", ["Personal"]],
    ]);
    expect(rows().map((r) => toggle(r.dataset.calendarId!).getAttribute("aria-checked"))).toEqual(["true", "true", "false"]);
  });

  it("a click toggles a calendar", async () => {
    const { engine } = setup();
    await userEvent.click(toggle("c1"));
    expect(engine.externalCalendarRows.get("c1")?.hidden).toBe(true);
    await expect.poll(() => toggle("c1").getAttribute("aria-checked")).toBe("false");
    await userEvent.click(toggle("c3"));
    expect(engine.externalCalendarRows.get("c3")?.hidden).toBe(false);
  });

  it("alt-click shows only that calendar", async () => {
    const { engine } = setup();
    await userEvent.click(toggle("c3"), { modifiers: ["Alt"] });
    expect(Object.fromEntries([...engine.externalCalendarRows.values()].map((c) => [c.id, c.hidden]))).toEqual({ c1: true, c2: true, c3: false });
  });

  it("Colour sets the hue, and Show only this is in the calendar's menu", async () => {
    const { engine } = setup();
    await userEvent.click(row("c1").querySelector<HTMLElement>('[aria-label="Meetings options"]')!);
    const item = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].find((i) => i.textContent?.trim() === name);
    await expect.poll(() => item("Purple")).toBeDefined();
    expect(item("Show only calendar: Meetings")).toBeDefined();
    await userEvent.click(item("Purple")!);
    expect(engine.externalCalendarRows.get("c1")?.color).toBe("purple");
  });

  it("a reconnect account shows Reconnect, which runs connect", async () => {
    const { commands } = setup({ accounts: [calendarAccount("a1", { email: "work@example.com", state: CalendarAccountState.RECONNECT })], calendars: [externalCalendar("c1", { accountId: "a1", name: "Meetings" })] });
    const run = vi.spyOn(commands, "run").mockReturnValue("ran");
    const group = document.querySelector<HTMLElement>('[data-account-id="a1"]')!;
    expect(group.textContent).toContain("Reconnect needed");
    await userEvent.click([...group.querySelectorAll("button")].find((b) => b.textContent === "Reconnect")!);
    expect(run).toHaveBeenCalledWith("calendars.connect");
  });

  it("loading and too-large rows say so", () => {
    setup({
      accounts: [calendarAccount("a1")],
      calendars: [
        externalCalendar("c1", { accountId: "a1", name: "Loading one", loadState: CalendarLoadState.LOADING }),
        externalCalendar("c2", { accountId: "a1", name: "Huge", loadState: CalendarLoadState.TOO_LARGE, sortKey: "b" }),
      ],
    });
    expect(row("c1").textContent).toContain("Loading…");
    expect(row("c2").textContent).toContain("Too many events to show");
  });

  it("no account: a line on what it is for, one Connect button and the work-account help (owner 2026-11-30)", async () => {
    const { commands } = setup({ accounts: [], calendars: [] });
    expect(rows()).toEqual([]);
    const run = vi.spyOn(commands, "run").mockReturnValue("ran");
    expect(document.querySelector(".lead")?.textContent).toMatch(/Google Calendar events beside your tasks/);
    const buttons = [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(["Connect Google Calendar"]);
    expect(document.querySelector<HTMLAnchorElement>("a")!.textContent).toBe("Can't connect a work account?");
    expect(document.body.textContent).not.toMatch(/Show all|Hide all|Add Google account/);
    await userEvent.click([...document.querySelectorAll("button")][0]!);
    expect(run).toHaveBeenCalledWith("calendars.connect");
  });

  it("with accounts, the window's list ends in Add Google account; Show all and Hide all are the window's ⋯, Settings keeps them", async () => {
    const { commands, screen } = setup();
    await screen;
    const run = vi.spyOn(commands, "run").mockReturnValue("ran");
    const texts = () => [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(texts()).toContain("Add Google account");
    expect(texts()).not.toContain("Show all");
    expect(document.querySelector(".lead")).toBeNull();
    await userEvent.click([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add Google account")!);
    expect(run).toHaveBeenCalledWith("calendars.connect");
    (await screen).unmount();
    await setup({ compact: false }).screen;
    expect(texts()).toEqual(expect.arrayContaining(["Show all", "Hide all", "Add Google account"]));
  });

  it("Settings' form adds each account's last sync and its Disconnect", async () => {
    const { commands } = setup({ compact: false, accounts: [calendarAccount("a1", { email: "work@example.com", lastSyncedAt: ts(Date.now() - 2 * 60_000) })], calendars: [externalCalendar("c1", { accountId: "a1" })] });
    const group = document.querySelector<HTMLElement>('[data-account-id="a1"]')!;
    expect(group.textContent).toContain("Updated 2 min ago");
    const run = vi.spyOn(commands, "run").mockReturnValue("ran");
    await userEvent.click([...group.querySelectorAll("button")].find((b) => b.textContent === "Disconnect…")!);
    expect(run).toHaveBeenCalledWith("calendars.disconnect", { account: "a1" });
  });

  it("an account's ⋯ shows only while its menu has an entry (the demo has neither Refresh nor Disconnect)", () => {
    setup({ demo: true });
    expect(document.querySelector('[aria-label="work@example.com options"]')).toBeNull();
    expect(document.querySelector('[aria-label="Meetings options"]')).not.toBeNull(); // a calendar's menu: Colour, Show only
  });
});

