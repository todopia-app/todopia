import { beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import type { AskOptions } from "../lib/commands";
import ConfirmHost from "./ConfirmHost.svelte";

// The `confirm` and `ask` ports' host (spec M1c §2.2; M5b spec §6.3, A20): one modal question at a
// time. `ask` shows its choices as buttons in order, the first focused, a `danger` one in the danger
// style, Cancel last; Cancel, `Esc` and × answer undefined; a second question answers the first so.

const DELETE: AskOptions = {
  title: "Delete “Water the plants”?",
  body: "This task repeats.",
  choices: [
    { value: "this", label: "Only this recurrence" },
    { value: "future", label: "All future recurrences" },
    { value: "unfinished", label: "All unfinished recurrences", danger: true },
  ],
};

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const buttons = () => [...dialog()!.querySelectorAll<HTMLButtonElement>(".actions button")];

beforeEach(async () => {
  await page.viewport(1280, 800);
});

describe("ConfirmHost ask", () => {
  it("shows the choices in order then Cancel, focuses the first, styles the danger one; a choice answers its value", async () => {
    const screen = await render(ConfirmHost);
    const answer = screen.component.ask(DELETE);

    await expect.element(page.getByRole("dialog", { name: "Delete “Water the plants”?" })).toBeVisible();
    await expect.element(page.getByText("This task repeats.")).toBeVisible();
    expect(buttons().map((b) => b.textContent?.trim())).toEqual([
      "Only this recurrence",
      "All future recurrences",
      "All unfinished recurrences",
      "Cancel",
    ]);
    expect(document.activeElement).toBe(buttons()[0]);
    expect(buttons().map((b) => b.classList.contains("danger"))).toEqual([false, false, true, false]);
    // Each fits the dialog (three long labels at 375 px too).
    for (const b of buttons()) expect(b.getBoundingClientRect().right).toBeLessThanOrEqual(dialog()!.getBoundingClientRect().right);

    await page.getByRole("button", { name: "All future recurrences" }).click();
    expect(await answer).toBe("future");
    expect(dialog()).toBeNull();
  });

  it("Cancel, Esc and × answer undefined", async () => {
    const screen = await render(ConfirmHost);

    let answer = screen.component.ask(DELETE);
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(await answer).toBeUndefined();
    expect(dialog()).toBeNull();

    answer = screen.component.ask(DELETE);
    await expect.poll(dialog).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(await answer).toBeUndefined();
    expect(dialog()).toBeNull();

    answer = screen.component.ask(DELETE);
    await page.getByRole("button", { name: "Close" }).click();
    expect(await answer).toBeUndefined();
    expect(dialog()).toBeNull();
  });

  it("a second question answers the first undefined (or false); unmounting answers an open one", async () => {
    const screen = await render(ConfirmHost);
    const first = screen.component.ask(DELETE);
    const second = screen.component.confirm({ title: "Empty trash?", body: "Gone for good.", confirmLabel: "Empty trash", danger: true });
    expect(await first).toBeUndefined();
    await expect.element(page.getByRole("dialog", { name: "Empty trash?" })).toBeVisible();
    const third = screen.component.ask(DELETE);
    expect(await second).toBe(false);
    await expect.element(page.getByRole("dialog", { name: "Delete “Water the plants”?" })).toBeVisible();
    screen.unmount();
    expect(await third).toBeUndefined();
  });

  it("at 375 px the three choices fit the sheet", async () => {
    await page.viewport(375, 812);
    const screen = await render(ConfirmHost);
    void screen.component.ask(DELETE);
    await expect.poll(dialog).not.toBeNull();
    for (const b of buttons()) {
      const r = b.getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(375);
    }
  });
});

describe("ConfirmHost confirm", () => {
  it("keeps Cancel first (focused) and the confirm button last; true on confirm, false on Cancel", async () => {
    const screen = await render(ConfirmHost);
    let answer = screen.component.confirm({ title: "Delete list?", body: "Its tasks go too.", confirmLabel: "Delete", danger: true });
    await expect.poll(dialog).not.toBeNull();
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["Cancel", "Delete"]);
    expect(document.activeElement).toBe(buttons()[0]);
    expect(buttons()[1]!.classList.contains("danger")).toBe(true);
    await page.getByRole("button", { name: "Delete" }).click();
    expect(await answer).toBe(true);

    answer = screen.component.confirm({ title: "Sign out?", body: "Unsynced changes are lost.", confirmLabel: "Sign out" });
    await expect.poll(dialog).not.toBeNull();
    expect(buttons()[1]!.classList.contains("primary")).toBe(true);
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(await answer).toBe(false);
  });
});
