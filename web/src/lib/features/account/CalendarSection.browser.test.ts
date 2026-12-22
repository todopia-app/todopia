import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../../commands";
import { formatTime } from "../../core/time";
import { TimeFormat } from "../../core/pb/todopia/sync/v1/entities_pb";
import { fakeCalendar, fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { settings } from "../../../../test/sync-fixtures";
import CalendarSection from "./CalendarSection.svelte";

// The Calendar section of the settings screen (M3a spec §6.6): controls run the settings commands. Highlight weekends
// and Day progress (settings polish 2026-11-21): Day progress's Off is this device's view, Every day / Today synced.

async function setup(withRow: boolean, dayProgress = true) {
  const engine = fakeEngine({ reactive: true, settings: withRow ? [settings("s1", "u1", { weekStart: 0 })] : [] });
  const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
  const calendar = fakeCalendar({ dayProgress });
  const commands = createCommands(fakeContext(engine, { account, calendar }), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(CalendarSection, { props: { commands, engine, userId: "u1", calendar } });
  return { engine, run, commands, screen, calendar };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CalendarSection", () => {
  it("the time format control runs settings.timeFormat", async () => {
    const s = await setup(true);
    await expect.element(s.screen.getByRole("radio", { name: "24-hour" })).toHaveAttribute("aria-checked", "true");
    expect(s.screen.getByRole("radiogroup", { name: "Time format" }).elements()[0]!.querySelectorAll('[role="radio"]')).toHaveLength(2);
    await userEvent.click(s.screen.getByRole("radio", { name: "12-hour" }));
    expect(s.run).toHaveBeenCalledWith("settings.timeFormat", { format: "12h" });
    expect(s.engine.settings.get("s1")!.timeFormat).toBe(TimeFormat.H12);
    await expect.element(s.screen.getByRole("radio", { name: "12-hour" })).toHaveAttribute("aria-checked", "true");
    expect(s.commands.canUndo).toBe(false);
  });

  it("the week start menu lists the days, the current one checked, and runs settings.weekStart", async () => {
    const s = await setup(true);
    await userEvent.click(s.screen.getByRole("button", { name: "Week starts on Locale default" }));
    await expect.element(s.screen.getByRole("menuitemradio", { name: "Week start: locale default" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(s.screen.getByRole("menuitemradio", { name: "Week starts on Sunday" }));
    expect(s.run).toHaveBeenCalledWith("settings.weekStart", { day: 7 });
    expect(s.engine.settings.get("s1")!.weekStart).toBe(7);
    await expect.element(s.screen.getByRole("button", { name: "Week starts on Sunday" })).toBeVisible();
  });

  it("the default duration menu offers 15 to 120 minutes", async () => {
    const s = await setup(true);
    await userEvent.click(s.screen.getByRole("button", { name: "Default duration 1 h" }));
    await expect.element(s.screen.getByRole("menuitemradio", { name: "Default duration: 1 h" })).toHaveAttribute("aria-checked", "true");
    expect(s.screen.container.ownerDocument.querySelectorAll('[role="menuitemradio"]')).toHaveLength(6);
    await userEvent.click(s.screen.getByRole("menuitemradio", { name: "Default duration: 1 h 30 min" }));
    expect(s.run).toHaveBeenCalledWith("settings.defaultDuration", { min: 90 });
    expect(s.engine.settings.get("s1")!.defaultDurationMin).toBe(90);
  });

  it("shows the default duration for a stored value that is not valid", async () => {
    const engine = fakeEngine({ reactive: true, settings: [settings("s1", "u1", { defaultDurationMin: 0 })] });
    const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
    const commands = createCommands(fakeContext(engine, { account }), createRegistry(commandDefs));
    const screen = await render(CalendarSection, { props: { commands, engine, userId: "u1", calendar: fakeCalendar() } });
    await expect.element(screen.getByRole("button", { name: "Default duration 1 h" })).toBeVisible();
  });

  it("shows the defaults disabled while the row has not arrived", async () => {
    const s = await setup(false);
    await expect.element(s.screen.getByRole("button", { name: "Week starts on Locale default" })).toBeDisabled();
    await expect.element(s.screen.getByRole("button", { name: "Default duration 1 h" })).toBeDisabled();
    await expect.element(s.screen.getByRole("radio", { name: "24-hour" })).toBeDisabled();
    await expect.element(s.screen.getByText("Your preferences are still loading.")).toBeVisible();
  });

  it("the Highlight weekends switch runs calendar.toggleWeekends", async () => {
    const s = await setup(true);
    const weekends = s.screen.getByRole("switch", { name: /Highlight weekends/ });
    await expect.element(weekends).not.toBeChecked();
    await userEvent.click(weekends);
    expect(s.run).toHaveBeenCalledWith("calendar.toggleWeekends");
    expect(s.engine.settings.get("s1")!.highlightWeekends).toBe(true);
    await expect.element(weekends).toBeChecked();
  });

  it("the Stronger grid lines switch runs calendar.toggleStrongerGrid", async () => {
    const s = await setup(true);
    const grid = s.screen.getByRole("switch", { name: /Stronger grid lines/ });
    await expect.element(grid).not.toBeChecked();
    await userEvent.click(grid);
    expect(s.run).toHaveBeenCalledWith("calendar.toggleStrongerGrid");
    expect(s.engine.settings.get("s1")!.strongerGrid).toBe(true);
    await expect.element(grid).toBeChecked();
  });

  it("Day progress: Today runs calendar.dayProgressDays, Off hides it on this device", async () => {
    const s = await setup(true);
    await expect.element(s.screen.getByRole("radio", { name: "Every day" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(s.screen.getByRole("radio", { name: "Today" }));
    expect(s.run).toHaveBeenCalledWith("calendar.dayProgressDays", { todayOnly: true });
    expect(s.engine.settings.get("s1")!.dayProgressTodayOnly).toBe(true);
    await userEvent.click(s.screen.getByRole("radio", { name: "Off" }));
    expect(s.run).toHaveBeenLastCalledWith("calendar.toggleDayProgress");
    expect(s.calendar.dayProgress).toBe(false);
    expect(s.engine.settings.get("s1")!.dayProgressTodayOnly).toBe(true); // the synced choice is kept
  });

  it("Calendar scroll: Free and Whole days run calendar.toggleFreeScroll, the current choice nothing", async () => {
    const s = await setup(true);
    const free = s.screen.getByRole("radio", { name: "Free" });
    const days = s.screen.getByRole("radio", { name: "Whole days" });
    await expect.element(days).toHaveAttribute("aria-checked", "true");
    await userEvent.click(days);
    expect(s.run).not.toHaveBeenCalled();
    await userEvent.click(free);
    expect(s.run).toHaveBeenLastCalledWith("calendar.toggleFreeScroll");
    expect(s.calendar.freeScroll).toBe(true);
  });

  it("Day progress hidden on this device shows Off; Every day shows it again", async () => {
    const s = await setup(true, false);
    await expect.element(s.screen.getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(s.screen.getByRole("radio", { name: "Every day" }));
    expect(s.run).toHaveBeenCalledWith("calendar.toggleDayProgress");
    expect(s.calendar.dayProgress).toBe(true);
  });

  it("the Hide night hours switch runs calendar.toggleNight", async () => {
    const s = await setup(true);
    const night = s.screen.getByRole("switch", { name: /Hide night hours/ });
    await expect.element(night).not.toBeChecked();
    await userEvent.click(night);
    expect(s.run).toHaveBeenCalledWith("calendar.toggleNight");
    expect(s.engine.settings.get("s1")!.nightHidden).toBe(true);
    await expect.element(night).toBeChecked();
  });

  it("editing From runs calendar.nightHours with both ends; the default range shows without a stored one", async () => {
    const s = await setup(true);
    const from = s.screen.getByRole("combobox", { name: "From" });
    const to = s.screen.getByRole("combobox", { name: "To" });
    await expect.element(from).toHaveValue(formatTime(1380, false));
    await expect.element(to).toHaveValue(formatTime(420, false));
    await from.fill("1:00");
    await userEvent.keyboard("{Enter}");
    expect(s.run).toHaveBeenCalledWith("calendar.nightHours", { start: 60, end: 420 });
    const row = s.engine.settings.get("s1")!;
    expect([row.nightStartMin, row.nightEndMin]).toEqual([60, 420]);
    expect(s.commands.canUndo).toBe(false);
  });

  it("the From / To suggestions follow a 12 / 24-hour change made while Settings is open", async () => {
    const s = await setup(true);
    await userEvent.click(s.screen.getByRole("radio", { name: "24-hour" }));
    await userEvent.click(s.screen.getByRole("combobox", { name: "From" }));
    await expect.element(s.screen.getByRole("option", { name: "13:00" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(s.screen.getByRole("radio", { name: "12-hour" }));
    await userEvent.click(s.screen.getByRole("combobox", { name: "From" }));
    await expect.element(s.screen.getByRole("option", { name: "1:00 PM" })).toBeInTheDocument();
    expect(s.screen.getByRole("option", { name: "13:00" }).query()).toBeNull();
  });

  it("an edit while the stored range is invalid writes a valid pair, the shown other end included", async () => {
    const engine = fakeEngine({ reactive: true, settings: [settings("s1", "u1", { nightStartMin: 0, nightEndMin: 0 })] });
    const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
    const calendar = fakeCalendar();
    const commands = createCommands(fakeContext(engine, { account, calendar }), createRegistry(commandDefs));
    const screen = await render(CalendarSection, { props: { commands, engine, userId: "u1", calendar } });
    await screen.getByRole("combobox", { name: "To" }).fill("8:00 am");
    await userEvent.keyboard("{Enter}");
    const row = engine.settings.get("s1")!;
    expect([row.nightStartMin, row.nightEndMin]).toEqual([1380, 480]);
  });

  it("an invalid range shows the rule's message and runs nothing", async () => {
    const s = await setup(true);
    const to = s.screen.getByRole("combobox", { name: "To" });
    await to.fill("11:30 pm"); // 23:00-23:30: half an hour
    await userEvent.keyboard("{Enter}");
    await expect.element(s.screen.getByText(/1 to 18 hours/)).toBeVisible();
    expect(s.run).not.toHaveBeenCalledWith("calendar.nightHours", expect.anything());
    expect(s.engine.settings.get("s1")!.nightEndMin).not.toBe(1410);
    await to.fill("11:07 am");
    await userEvent.keyboard("{Enter}");
    await expect.element(s.screen.getByText(/quarters of an hour/)).toBeVisible();
    expect(s.run).not.toHaveBeenCalledWith("calendar.nightHours", expect.anything());
  });

  it("Show motto is a switch over settings.showMotto; rows sit in two groups, the second titled Display", async () => {
    const s = await setup(true);
    const motto = s.screen.getByRole("switch", { name: /Show motto/ });
    await expect.element(motto).toBeChecked();
    await userEvent.click(motto);
    expect(s.run).toHaveBeenCalledWith("settings.showMotto", { on: false });
    expect(s.engine.settings.get("s1")!.mottoHidden).toBe(true);
    await expect.element(motto).not.toBeChecked();
    await expect.element(s.screen.getByRole("group", { name: "Calendar preferences" })).toBeVisible();
    await expect.element(s.screen.getByRole("group", { name: "Display" }).getByRole("switch", { name: /Highlight weekends/ })).toBeVisible();
  });

  it("previews: the week's day order and two sample times follow the choice (settings polish 2026-11-21, item E)", async () => {
    const s = await setup(true);
    s.engine.settings.set("s1", settings("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H24 }));
    await expect.element(s.screen.getByText("Mon Tue Wed Thu Fri Sat Sun")).toBeVisible();
    await expect.element(s.screen.getByText("09:30 · 15:30")).toBeVisible();
    s.engine.settings.set("s1", settings("s1", "u1", { weekStart: 7, timeFormat: TimeFormat.H12 }));
    await expect.element(s.screen.getByText("Sun Mon Tue Wed Thu Fri Sat")).toBeVisible();
    await expect.element(s.screen.getByText("9:30 AM · 3:30 PM")).toBeVisible();
  });

  it("the motto field: Enter saves and keeps focus, blur saves, unchanged runs nothing, Esc puts the stored text back", async () => {
    const s = await setup(true);
    const field = s.screen.getByRole("textbox", { name: "Motto" });
    await userEvent.click(field);
    await userEvent.keyboard("keep going{Enter}");
    expect(s.run).toHaveBeenCalledWith("settings.motto", { text: "keep going" });
    expect(s.engine.settings.get("s1")!.motto).toBe("keep going");
    await expect.element(field).toHaveFocus();
    expect(s.commands.canUndo).toBe(true); // one undo step, as the top bar's edit

    s.run.mockClear();
    await userEvent.keyboard("{Enter}");
    expect(s.run).not.toHaveBeenCalled();

    // Esc with a change puts the stored text back and stops there (the dialog's Esc would close the settings).
    // Svelte delegates the handler to the app's root, so the stop shows at `window`, past it.
    const outer = vi.fn((e: KeyboardEvent) => e.key);
    window.addEventListener("keydown", outer);
    await userEvent.keyboard("!!{Escape}");
    window.removeEventListener("keydown", outer);
    await expect.element(field).toHaveValue("keep going");
    expect(outer.mock.results.map((r) => r.value)).not.toContain("Escape");
    expect(s.run).not.toHaveBeenCalled();

    // A remote change does not overwrite what is being typed; blur saves it.
    await userEvent.keyboard(" now");
    s.engine.settings.set("s1", settings("s1", "u1", { motto: "from elsewhere" }));
    await expect.element(field).toHaveValue("keep going now");
    (field.element() as HTMLInputElement).blur();
    expect(s.run).toHaveBeenCalledWith("settings.motto", { text: "keep going now" });
  });
});
