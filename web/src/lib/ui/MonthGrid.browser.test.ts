import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "./tokens.css";
import { inkOffset } from "../../../test/ink";
import MonthGrid from "./MonthGrid.svelte";

// November 2026 starts on a Sunday and has 30 days.
const NOV = { year: 2026, month: 11 };

function props(extra: Record<string, unknown> = {}) {
  return { month: NOV, weekStart: 1, selected: null, today: "2026-11-16", onpick: () => {}, onmonth: () => {}, ...extra };
}

const cell = (iso: string) => document.querySelector<HTMLElement>(`[role="gridcell"][data-date="${iso}"]`)!;
const cells = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')];

beforeEach(async () => {
  await page.viewport(600, 600);
});

describe("MonthGrid layout", () => {
  it("is a grid labelled by the month header, with the month's weeks", async () => {
    const screen = await render(MonthGrid, { props: props() });
    await expect.element(screen.getByRole("grid", { name: "November 2026" })).toBeInTheDocument();
    // Monday start: the 1st is a Sunday, so 26 Oct to 6 Dec is six full weeks.
    expect(cells()).toHaveLength(42);
    expect(cells()[0]!.dataset.date).toBe("2026-10-26");
    expect(cells().at(-1)!.dataset.date).toBe("2026-12-06");
  });

  it("puts Sunday first when the week starts on 7", async () => {
    const screen = await render(MonthGrid, { props: props({ weekStart: 7 }) });
    const heads = screen.getByRole("columnheader").elements();
    expect(heads).toHaveLength(7);
    expect(heads[0]!.getAttribute("aria-label")).toBe("Sun");
    expect(heads[1]!.getAttribute("aria-label")).toBe("Mon");
    expect(cells()[0]!.dataset.date).toBe("2026-11-01");
    expect(cells()).toHaveLength(35);
    expect(cells().at(-1)!.dataset.date).toBe("2026-12-05");
  });

  it("starts the week on Monday for 1", async () => {
    const screen = await render(MonthGrid, { props: props({ weekStart: 1 }) });
    expect(screen.getByRole("columnheader").elements()[0]!.getAttribute("aria-label")).toBe("Mon");
  });

  it("names a day cell by its date and marks today", async () => {
    const screen = await render(MonthGrid, { props: props() });
    await expect.element(screen.getByRole("gridcell", { name: "Mon 16 Nov 2026" })).toHaveAttribute("aria-current", "date");
    expect(cells().filter((c) => c.hasAttribute("aria-current"))).toHaveLength(1);
  });

  it("is multiselectable", async () => {
    const screen = await render(MonthGrid, { props: props() });
    await expect.element(screen.getByRole("grid")).toHaveAttribute("aria-multiselectable", "true");
  });

  it("marks the days of the adjacent months", async () => {
    await render(MonthGrid, { props: props() });
    expect(cell("2026-10-26").dataset.outside).toBe("true");
    expect(cell("2026-11-02").dataset.outside).toBeUndefined();
  });

  it("the header buttons ask for the previous and the next month", async () => {
    const onmonth = vi.fn();
    const screen = await render(MonthGrid, { props: props({ onmonth }) });
    await screen.getByRole("button", { name: "Next month" }).click();
    expect(onmonth).toHaveBeenLastCalledWith({ year: 2026, month: 12 });
    await screen.getByRole("button", { name: "Previous month" }).click();
    expect(onmonth).toHaveBeenLastCalledWith({ year: 2026, month: 10 });
  });

  it("wraps the year in the header buttons", async () => {
    const onmonth = vi.fn();
    const screen = await render(MonthGrid, { props: props({ month: { year: 2026, month: 1 }, onmonth }) });
    await screen.getByRole("button", { name: "Previous month" }).click();
    expect(onmonth).toHaveBeenLastCalledWith({ year: 2025, month: 12 });
  });
});

describe("MonthGrid selection", () => {
  it("marks the range with aria-selected, ends included", async () => {
    await render(MonthGrid, { props: props({ selected: { from: "2026-11-17", to: "2026-11-19" } }) });
    const on = cells().filter((c) => c.getAttribute("aria-selected") === "true").map((c) => c.dataset.date);
    expect(on).toEqual(["2026-11-17", "2026-11-18", "2026-11-19"]);
    expect(cells().every((c) => c.hasAttribute("aria-selected"))).toBe(true);
  });

  it("marks a range that crosses into the next month", async () => {
    await render(MonthGrid, { props: props({ selected: { from: "2026-11-30", to: "2026-12-02" } }) });
    const on = cells().filter((c) => c.getAttribute("aria-selected") === "true").map((c) => c.dataset.date);
    expect(on).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });

  it("selects nothing without a selection", async () => {
    await render(MonthGrid, { props: props() });
    expect(cells().filter((c) => c.getAttribute("aria-selected") === "true")).toEqual([]);
  });
});

describe("MonthGrid pointer", () => {
  it("a click picks the day", async () => {
    const onpick = vi.fn();
    const screen = await render(MonthGrid, { props: props({ onpick }) });
    await screen.getByRole("gridcell", { name: "Wed 18 Nov 2026" }).click();
    expect(onpick).toHaveBeenCalledExactlyOnceWith("2026-11-18", false);
  });

  it("a Shift-click extends", async () => {
    const onpick = vi.fn();
    const screen = await render(MonthGrid, { props: props({ onpick }) });
    await screen.getByRole("gridcell", { name: "Fri 20 Nov 2026" }).click({ modifiers: ["Shift"] });
    expect(onpick).toHaveBeenCalledExactlyOnceWith("2026-11-20", true);
  });

  it("a drag picks where it starts, then extends to every day it enters", async () => {
    const onpick = vi.fn();
    await render(MonthGrid, { props: props({ onpick }) });
    await userEvent.dragAndDrop(cell("2026-11-17"), cell("2026-11-19"));
    expect(onpick.mock.calls[0]).toEqual(["2026-11-17", false]);
    expect(onpick.mock.calls.at(-1)).toEqual(["2026-11-19", true]);
    expect(onpick.mock.calls.slice(1).every((c) => c[1] === true)).toBe(true);
  });
});

describe("MonthGrid pointer details", () => {
  it("a click on a day of the neighbouring month picks it and leaves the month to the owner", async () => {
    const onpick = vi.fn();
    const onmonth = vi.fn();
    const screen = await render(MonthGrid, { props: props({ onpick, onmonth }) });
    await screen.getByRole("gridcell", { name: "Mon 26 Oct 2026" }).click();
    expect(onpick).toHaveBeenCalledExactlyOnceWith("2026-10-26", false);
    expect(onmonth).not.toHaveBeenCalled();
  });

  it("a Shift-drag only extends: it does not pick its first day", async () => {
    const onpick = vi.fn();
    await render(MonthGrid, { props: props({ onpick }) });
    await userEvent.keyboard("{Shift>}");
    try {
      await userEvent.dragAndDrop(cell("2026-11-17"), cell("2026-11-19"));
    } finally {
      await userEvent.keyboard("{/Shift}");
    }
    expect(onpick).toHaveBeenCalled();
    expect(onpick.mock.calls.every((c) => c[1] === true)).toBe(true);
    expect(onpick.mock.calls.at(-1)).toEqual(["2026-11-19", true]);
  });

  it("the pressed day is the tab stop after a drag", async () => {
    await render(MonthGrid, { props: props() });
    await userEvent.dragAndDrop(cell("2026-11-17"), cell("2026-11-19"));
    expect(cells().filter((c) => c.tabIndex === 0).map((c) => c.dataset.date)).toEqual(["2026-11-17"]);
    expect(document.activeElement).toBe(cell("2026-11-17"));
  });
});

describe("MonthGrid keyboard", () => {
  it("has one tab stop: the selected day, else today, else the first of the month", async () => {
    await render(MonthGrid, { props: props({ selected: { from: "2026-11-05", to: "2026-11-06" } }) });
    expect(cells().filter((c) => c.tabIndex === 0).map((c) => c.dataset.date)).toEqual(["2026-11-05"]);
  });

  it("falls back to today, then to the first of the month", async () => {
    await render(MonthGrid, { props: props() });
    expect(cells().filter((c) => c.tabIndex === 0).map((c) => c.dataset.date)).toEqual(["2026-11-16"]);
  });

  it("falls back to the first of the month when today is elsewhere", async () => {
    await render(MonthGrid, { props: props({ today: "2026-03-01" }) });
    expect(cells().filter((c) => c.tabIndex === 0).map((c) => c.dataset.date)).toEqual(["2026-11-01"]);
  });

  it("arrows move focus by a day and by a week", async () => {
    await render(MonthGrid, { props: props() });
    cell("2026-11-16").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(cell("2026-11-17"));
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(cell("2026-11-24"));
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(cell("2026-11-23"));
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(cell("2026-11-16"));
    expect(cell("2026-11-16").tabIndex).toBe(0);
    expect(cell("2026-11-17").tabIndex).toBe(-1);
  });

  it("ArrowRight from the 30th moves to the next month", async () => {
    const onmonth = vi.fn();
    await render(MonthGrid, { props: props({ onmonth }) });
    cell("2026-11-30").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onmonth).toHaveBeenCalledExactlyOnceWith({ year: 2026, month: 12 });
  });

  it("ArrowLeft from the 1st moves to the previous month", async () => {
    const onmonth = vi.fn();
    await render(MonthGrid, { props: props({ onmonth }) });
    cell("2026-11-01").focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(onmonth).toHaveBeenCalledExactlyOnceWith({ year: 2026, month: 10 });
  });

  it("keeps focus on the day it moved to once the owner shows that month", async () => {
    const screen = await render(MonthGrid, { props: props({ onmonth: () => {} }) });
    cell("2026-11-30").focus();
    await userEvent.keyboard("{ArrowRight}");
    await screen.rerender(props({ month: { year: 2026, month: 12 } }));
    await vi.waitFor(() => expect(document.activeElement).toBe(cell("2026-12-01")));
    expect(cell("2026-12-01").tabIndex).toBe(0);
  });

  it("PageDown and PageUp move by a month, clamping the day", async () => {
    const onmonth = vi.fn();
    const screen = await render(MonthGrid, { props: props({ month: { year: 2027, month: 1 }, today: "2027-01-31", onmonth }) });
    cell("2027-01-31").focus();
    await userEvent.keyboard("{PageDown}");
    expect(onmonth).toHaveBeenLastCalledWith({ year: 2027, month: 2 });
    await screen.rerender(props({ month: { year: 2027, month: 2 }, today: "2027-01-31", onmonth }));
    await vi.waitFor(() => expect(document.activeElement).toBe(cell("2027-02-28")));
    await userEvent.keyboard("{PageUp}");
    expect(onmonth).toHaveBeenLastCalledWith({ year: 2027, month: 1 });
  });

  it("Enter picks the focused day, Shift+Enter extends to it", async () => {
    const onpick = vi.fn();
    await render(MonthGrid, { props: props({ onpick }) });
    cell("2026-11-16").focus();
    await userEvent.keyboard("{ArrowRight}{Enter}");
    expect(onpick).toHaveBeenLastCalledWith("2026-11-17", false);
    await userEvent.keyboard("{ArrowRight}{Shift>}{Enter}{/Shift}");
    expect(onpick).toHaveBeenLastCalledWith("2026-11-18", true);
  });

  it("Space picks the focused day", async () => {
    const onpick = vi.fn();
    await render(MonthGrid, { props: props({ onpick }) });
    cell("2026-11-16").focus();
    await userEvent.keyboard("{ArrowDown}{ }");
    expect(onpick).toHaveBeenCalledExactlyOnceWith("2026-11-23", false);
  });

  it("Home and End go to the start and the end of the week", async () => {
    await render(MonthGrid, { props: props() });
    cell("2026-11-18").focus();
    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(cell("2026-11-16"));
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(cell("2026-11-22"));
  });
});

describe("MonthGrid today's digits", () => {
  it("sit in the middle of the day's mark in a serif with a tall ascent (Paper's Literata; Paper round 2)", async () => {
    await import("./themes/paper.css");
    document.documentElement.dataset.theme = "paper";
    document.body.style.fontFamily = "var(--font-sans)";
    try {
      await render(MonthGrid, { props: props() });
      await document.fonts.load('15px "Literata Variable"');
      const num = cell("2026-11-16").querySelector<HTMLElement>(".num")!;
      expect(Math.abs(inkOffset(num, num.querySelector<HTMLElement>(".digits")!))).toBeLessThan(0.75);
    } finally {
      document.documentElement.removeAttribute("data-theme");
      document.body.style.removeProperty("font-family");
    }
  });
});
