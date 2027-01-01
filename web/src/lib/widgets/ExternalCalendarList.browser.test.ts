import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { CalendarAccess, CalendarAccountState, CalendarLoadState, CalendarProvider } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeAccess, fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import type { Access } from "../sync";
import { calendarAccount, externalCalendar, ts } from "../../../test/sync-fixtures";
import ExternalCalendarList from "./ExternalCalendarList.svelte";

// The rows of the Calendars window and Settings → Connected calendars (spec 2026-11-27 §5.2): accounts with their
// calendars, a switch per row, a menu per calendar and per account, the connect offer.

afterEach(() => vi.unstubAllGlobals());

/** A server that can connect links too (ADR 0084). */
const BOTH = ["google", "icloud", "link"];

function setup(o: { access?: Partial<Access>; offers?: string[];  accounts?: ReturnType<typeof calendarAccount>[]; calendars?: ReturnType<typeof externalCalendar>[]; compact?: boolean; demo?: boolean } = {}) {
  const engine = fakeEngine({
    reactive: true,
    calendarAccounts: o.accounts ?? [calendarAccount("a1", { email: "work@example.com", createdAt: ts(1000) }), calendarAccount("a2", { email: "me@example.com", createdAt: ts(2000) })],
    externalCalendars: o.calendars ?? [
      externalCalendar("c2", { accountId: "a1", name: "Team OOO", sortKey: "b", color: "amber" }),
      externalCalendar("c1", { accountId: "a1", name: "Meetings", sortKey: "a" }),
      externalCalendar("c3", { accountId: "a2", name: "Personal", sortKey: "a", hidden: true, loadState: CalendarLoadState.OFF }),
    ],
  });
  const ctx = fakeContext(engine, { account: { account: { userId: "u1", workspaceId: "w1", calendars: o.offers } } as never, demo: o.demo ?? false, access: fakeAccess(o.access) });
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

describe("calendar links (ADR 0084)", () => {
  const link = (id: string, over = {}) => calendarAccount(id, { provider: CalendarProvider.LINK, email: "", displayName: "outlook.office365.com", createdAt: ts(3000), ...over });
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
  const item = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === name);
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label="ICS link"]');
  const withLink = (over = {}, calendar = {}) =>
    setup({ offers: BOTH, accounts: [calendarAccount("a1", { email: "work@example.com" }), link("l1", over)], calendars: [externalCalendar("c1", { accountId: "a1", name: "Meetings" }), externalCalendar("c9", { accountId: "l1", name: "Team", ...calendar })] });

  it("stand together under their own heading, after the accounts", () => {
    withLink();
    const sections = [...document.querySelectorAll("section")].map((s) => [s.querySelector(".email")!.textContent, [...s.querySelectorAll(".name")].map((n) => n.textContent)]);
    expect(sections).toEqual([
      ["work@example.com", ["Meetings"]],
      ["Calendar links", ["Team"]],
    ]);
  });

  it("without an account every way is offered; Outlook opens its steps, Cancel goes back", async () => {
    setup({ offers: BOTH, accounts: [], calendars: [] });
    expect(button("Connect Google Calendar")).toBeDefined();
    expect(button("Add a calendar link")).toBeDefined();
    await userEvent.click(button("Connect Outlook")!);
    await expect.poll(field).not.toBeNull();
    expect(document.activeElement).toBe(field());
    expect(document.querySelectorAll(".steps li").length).toBe(3);
    expect(document.body.textContent).toContain("Publish a calendar");
    await userEvent.click(button("Cancel")!);
    await expect.poll(field).toBeNull();
    expect(button("Connect Outlook")).toBeDefined();
  });

  it("with accounts, Add calendar is a menu of the ways; another calendar's form has no steps", async () => {
    withLink();
    await userEvent.click(button("Add calendar")!);
    await expect.poll(() => item("Outlook")).toBeDefined();
    expect(item("Google Calendar")).toBeDefined();
    await userEvent.click(item("Other calendar link")!);
    await expect.poll(field).not.toBeNull();
    expect(document.querySelector(".steps")).toBeNull();
  });

  it("the form says what is wrong beside the field and keeps the text; a good link closes it", async () => {
    const { commands } = setup({ offers: BOTH, accounts: [], calendars: [] });
    await userEvent.click(button("Add a calendar link")!);
    await expect.poll(field).not.toBeNull();
    await userEvent.click(button("Connect")!);
    await expect.poll(() => document.querySelector('[role="alert"]')?.textContent).toBe("Paste the link first.");
    const run = vi.spyOn(commands, "run").mockReturnValue(Promise.resolve({ ok: false, error: "unavailable", detail: "web_page" }) as never);
    await userEvent.fill(field()!, "https://outlook.office365.com/owa/x/calendar.html");
    await userEvent.click(button("Connect")!);
    expect(run).toHaveBeenCalledWith("calendars.addLink", { url: "https://outlook.office365.com/owa/x/calendar.html" });
    await expect.poll(() => document.querySelector('[role="alert"]')?.textContent).toMatch(/opens a web page/);
    expect(field()!.value).toContain("calendar.html");
    expect(field()!.getAttribute("aria-invalid")).toBe("true");
    run.mockReturnValue(Promise.resolve({ ok: true }) as never);
    await userEvent.fill(field()!, "https://outlook.office365.com/owa/x/calendar.ics");
    await userEvent.keyboard("{Enter}");
    await expect.poll(field).toBeNull();
  });

  it("a link that stopped working says so and takes a new one for the same account", async () => {
    const { commands } = withLink({ state: CalendarAccountState.RECONNECT });
    expect(document.querySelector('[data-link-state="l1"]')!.textContent).toContain("This link stopped working");
    await userEvent.click(button("Replace link…")!);
    await expect.poll(field).not.toBeNull();
    const run = vi.spyOn(commands, "run").mockReturnValue(Promise.resolve({ ok: true }) as never);
    await userEvent.fill(field()!, "https://x.test/new.ics");
    await userEvent.click(button("Replace")!);
    expect(run).toHaveBeenCalledWith("calendars.addLink", { url: "https://x.test/new.ics", account: "l1" });
  });

  it("a calendar published without details, or whose host is down, says so", () => {
    withLink({}, { access: CalendarAccess.FREE_BUSY });
    expect(document.querySelector('[data-link-state="l1"]')!.textContent).toContain("only busy times");
  });

  it("its menu renames it in place: Enter keeps the name, Escape does not", async () => {
    const { engine } = withLink();
    const open = async () => {
      await userEvent.click(row("c9").querySelector<HTMLElement>('[aria-label$="options"]')!);
      await expect.poll(() => item("Rename…")).toBeDefined();
      await userEvent.click(item("Rename…")!);
      await expect.poll(() => row("c9").querySelector("input")).not.toBeNull();
      return row("c9").querySelector("input")!;
    };
    await userEvent.fill(await open(), "Ours");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => engine.externalCalendarRows.get("c9")?.name).toBe("Ours");
    await userEvent.fill(await open(), "Nope");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => row("c9").querySelector("input")).toBeNull();
    expect(engine.externalCalendarRows.get("c9")?.name).toBe("Ours");
    expect(item("Remove…")).toBeUndefined();
  });

  it("iCloud asks for an app-specific password and refuses any other without sending it", async () => {
    const { commands } = setup({ offers: BOTH, accounts: [], calendars: [] });
    await userEvent.click(button("Connect iCloud Calendar")!);
    const email = () => document.querySelector<HTMLInputElement>('input[type="email"]');
    const password = () => document.querySelector<HTMLInputElement>('input[type="password"]');
    await expect.poll(email).not.toBeNull();
    expect(document.activeElement).toBe(email());
    const run = vi.spyOn(commands, "run").mockReturnValue(Promise.resolve({ ok: true }) as never);
    await userEvent.fill(email()!, "ada.icloud@example.com");
    await userEvent.fill(password()!, "MyRealPassw0rd");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => document.querySelector('[role="alert"]')?.textContent).toMatch(/not an app-specific password/);
    expect(run).not.toHaveBeenCalled();
    await userEvent.fill(password()!, "abcd-efgh-ijkl-mnop");
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledWith("calendars.connectICloud", { email: "ada.icloud@example.com", password: "abcd-efgh-ijkl-mnop" });
    await expect.poll(email).toBeNull();
  });

  it("a revoked iCloud account reconnects through its own form, its email filled in", async () => {
    setup({
      offers: BOTH,
      accounts: [calendarAccount("a1", { provider: CalendarProvider.ICLOUD, email: "ada.icloud@example.com", state: CalendarAccountState.RECONNECT })],
      calendars: [externalCalendar("c1", { accountId: "a1", name: "Home" })],
    });
    await userEvent.click(button("Reconnect")!);
    await expect.poll(() => document.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe("ada.icloud@example.com");
    expect(document.activeElement).toBe(document.querySelector('input[type="password"]'));
  });

  it("on Chill every account reads Paused, its switches stay, and one line stands in the connect offers' place (ADR 0110)", async () => {
    const { commands } = setup({ access: { level: "chill", billing: true } });
    await expect.element(page.getByText("Calendars from other apps are in the full version.", { exact: false })).toBeVisible();
    expect([...document.querySelectorAll("[data-account-id] .state")].map((e) => e.textContent?.trim())).toEqual(["Paused", "Paused"]);
    expect(rows()).toHaveLength(3);
    expect(document.querySelector(".connect")).toBeNull();
    const run = vi.spyOn(commands, "run").mockReturnValue("ran");
    await userEvent.click(page.getByRole("button", { name: "Upgrade" }));
    expect(run).toHaveBeenCalledWith("billing.upgrade");
  });
});
