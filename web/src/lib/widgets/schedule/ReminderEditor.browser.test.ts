import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { Reminder, ReminderKind } from "../../model/reminders";
import { reminder } from "../../../../test/sync-fixtures";
import ReminderEditor from "./ReminderEditor.svelte";

// The shared reminders editor (M5c spec §8, R25): chips, the add menu, Custom…. Pure UI: it calls
// `onchange` synchronously inside the click or the menu selection (a host runs `notifications.enable`
// in the same gesture). This file also runs in WebKit (`browser-webkit`).

async function setup(kind: ReminderKind, codes: string[] = [], hour12 = false) {
  const onchange = vi.fn<(next: Reminder[]) => void>();
  const screen = await render(ReminderEditor, { props: { kind, reminders: codes.map(reminder), hour12, label: "Reminders", onchange } });
  return { screen, onchange };
}

/** A host that keeps the list (as the date panel does), so the editor re-renders with each change. */
async function stateful(kind: ReminderKind, codes: string[] = []) {
  let list = codes.map(reminder);
  const onchange = vi.fn<(next: Reminder[]) => void>();
  const screen = await render(ReminderEditor, { props: { kind, reminders: list, hour12: false, label: "Reminders", onchange } });
  onchange.mockImplementation((next) => {
    list = next;
    void screen.rerender({ kind, reminders: list, hour12: false, label: "Reminders", onchange });
  });
  return { screen, onchange };
}
const active = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim();

beforeEach(async () => {
  await page.viewport(900, 800);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("ReminderEditor chips", () => {
  it("lists a chip per reminder, each removable", async () => {
    const s = await setup("timed", ["b60", "b15"]);
    const items = s.screen.getByRole("listitem");
    await expect.element(items.first()).toHaveTextContent("1 h before");
    await expect.element(items.last()).toHaveTextContent("15 min before");
    await userEvent.click(s.screen.getByRole("button", { name: "Remove reminder: 15 min before" }));
    expect(s.onchange).toHaveBeenCalledWith([reminder("b60")]);
  });

  it("names all-day reminders with their time of day", async () => {
    const s = await setup("allDay", ["d1m540"], true);
    await expect.element(s.screen.getByRole("listitem")).toHaveTextContent("The day before · 9:00 AM");
  });
});

describe("ReminderEditor add menu", () => {
  it("lists the kind's presets, the present one disabled, and Custom…", async () => {
    const s = await setup("timed", ["b15"]);
    const add = s.screen.getByRole("button", { name: "+ Add reminder" });
    await expect.element(add).toHaveAttribute("aria-haspopup", "menu");
    await userEvent.click(add);
    await expect.element(s.screen.getByRole("menuitem", { name: "At start" })).toBeVisible();
    await expect.element(s.screen.getByRole("menuitem", { name: "15 min before" })).toBeDisabled();
    await expect.element(s.screen.getByRole("menuitem", { name: "Custom…" })).toBeVisible();
    await userEvent.click(s.screen.getByRole("menuitem", { name: "1 h before" }));
    expect(s.onchange).toHaveBeenCalledTimes(1);
    expect(s.onchange).toHaveBeenCalledWith([reminder("b60"), reminder("b15")]);
  });

  it("offers the all-day presets", async () => {
    const s = await setup("allDay");
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await expect.element(s.screen.getByRole("menuitem", { name: "On the day · 09:00" })).toBeVisible();
    await expect.element(s.screen.getByRole("menuitem", { name: "1 week before · 09:00" })).toBeVisible();
  });

  it("calls onchange synchronously inside the menu selection", async () => {
    const s = await setup("timed");
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    const item = s.screen.getByRole("menuitem", { name: "At start" }).element() as HTMLElement;
    item.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // Recorded by the time the dispatched event returns: no await in between.
    expect(s.onchange).toHaveBeenCalledTimes(1);
  });

  it("is disabled at five reminders, with the hint", async () => {
    const s = await setup("timed", ["b1440", "b120", "b60", "b15", "b0"]);
    await expect.element(s.screen.getByRole("button", { name: "+ Add reminder" })).toBeDisabled();
    await expect.element(s.screen.getByText("At most 5 reminders")).toBeVisible();
  });
});

describe("ReminderEditor Custom…", () => {
  it("timed: an amount and a unit, in canonical order", async () => {
    const s = await setup("timed", ["b15"]);
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await s.screen.getByRole("spinbutton", { name: "Amount" }).fill("2");
    await userEvent.click(s.screen.getByRole("radio", { name: "Hours" }));
    await userEvent.click(s.screen.getByRole("button", { name: "Add" }));
    expect(s.onchange).toHaveBeenCalledTimes(1);
    expect(s.onchange).toHaveBeenCalledWith([reminder("b120"), reminder("b15")]);
  });

  it("timed: 29 days is refused", async () => {
    const s = await setup("timed");
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await s.screen.getByRole("spinbutton", { name: "Amount" }).fill("29");
    await userEvent.click(s.screen.getByRole("radio", { name: "Days" }));
    await expect.element(s.screen.getByRole("button", { name: "Add" })).toBeDisabled();
    await expect.element(s.screen.getByText("At most 28 days")).toBeVisible();
    expect(s.onchange).not.toHaveBeenCalled();
    await s.screen.getByRole("spinbutton", { name: "Amount" }).fill("28");
    await userEvent.click(s.screen.getByRole("button", { name: "Add" }));
    expect(s.onchange).toHaveBeenCalledWith([reminder("b40320")]);
  });

  it("all-day: days before and a time of day", async () => {
    const s = await setup("allDay");
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await s.screen.getByRole("spinbutton", { name: "Days before" }).fill("1");
    await s.screen.getByRole("combobox", { name: "At" }).fill("8:30");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(s.screen.getByRole("button", { name: "Add" }));
    expect(s.onchange).toHaveBeenCalledWith([reminder("d1m510")]);
  });

  it("refuses a reminder already there", async () => {
    const s = await setup("timed", ["b120"]);
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await s.screen.getByRole("spinbutton", { name: "Amount" }).fill("120");
    await userEvent.click(s.screen.getByRole("radio", { name: "Minutes" }));
    await expect.element(s.screen.getByRole("button", { name: "Add" })).toBeDisabled();
    await expect.element(s.screen.getByText("Already added")).toBeVisible();
  });
});

describe("ReminderEditor focus", () => {
  it("after a remove, focus goes to the next chip's ×, else the previous, else the add button", async () => {
    const s = await stateful("timed", ["b60", "b30", "b15"]);
    await userEvent.click(s.screen.getByRole("button", { name: "Remove reminder: 30 min before" }));
    await expect.poll(active).toBe("Remove reminder: 15 min before");
    await userEvent.click(s.screen.getByRole("button", { name: "Remove reminder: 15 min before" }));
    await expect.poll(active).toBe("Remove reminder: 1 h before");
    await userEvent.click(s.screen.getByRole("button", { name: "Remove reminder: 1 h before" }));
    await expect.poll(active).toBe("+ Add reminder");
  });

  it("after a custom add, focus is on the add button", async () => {
    const s = await stateful("timed", ["b15"]);
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await s.screen.getByRole("spinbutton", { name: "Amount" }).fill("3");
    await userEvent.click(s.screen.getByRole("button", { name: "Add" }));
    await expect.poll(active).toBe("+ Add reminder");
  });

  it("the fifth add disables the button, so focus goes to the last chip's ×", async () => {
    const s = await stateful("timed", ["b1440", "b120", "b60", "b15"]);
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "At start" }));
    await expect.element(s.screen.getByRole("button", { name: "+ Add reminder" })).toBeDisabled();
    await expect.poll(active).toBe("Remove reminder: At start");
  });

  it("Custom… puts focus on the amount", async () => {
    const s = await setup("timed");
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await expect.poll(active).toBe("Amount");
  });
});

describe("ReminderEditor custom form lifecycle", () => {
  it("Cancel closes the form, and so does reopening the menu", async () => {
    const s = await setup("timed");
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await expect.element(s.screen.getByRole("spinbutton", { name: "Amount" })).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "Cancel" }));
    expect(s.screen.getByRole("spinbutton", { name: "Amount" }).query()).toBeNull();
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await expect.element(s.screen.getByRole("spinbutton", { name: "Amount" })).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    expect(s.screen.getByRole("spinbutton", { name: "Amount" }).query()).toBeNull();
  });

  it("says why a decimal or negative amount cannot be added", async () => {
    const s = await setup("timed");
    await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "Custom…" }));
    await s.screen.getByRole("spinbutton", { name: "Amount" }).fill("1.5");
    await expect.element(s.screen.getByText("Whole numbers only")).toBeVisible();
    await expect.element(s.screen.getByRole("button", { name: "Add" })).toBeDisabled();
    await s.screen.getByRole("spinbutton", { name: "Amount" }).fill("-2");
    await expect.element(s.screen.getByText("Whole numbers only")).toBeVisible();
  });
});
