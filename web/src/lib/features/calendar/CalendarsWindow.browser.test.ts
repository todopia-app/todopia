import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { calendarAccount, externalCalendar } from "../../../../test/sync-fixtures";
import CalendarsWindow from "./CalendarsWindow.svelte";

// The Calendars window (spec 2026-11-27 §5.2; owner 2026-11-30): it opens under its button, from the button's start,
// as wide as its content; Show all / Hide all are its title's ⋯, offered only while there are calendars.

async function setup(withCalendars: boolean) {
  await page.viewport(1280, 800);
  const engine = fakeEngine({
    reactive: true,
    calendarAccounts: withCalendars ? [calendarAccount("a1", { email: "work@example.com" })] : [],
    externalCalendars: withCalendars
      ? [externalCalendar("c1", { accountId: "a1", name: "Meetings", hidden: true }), externalCalendar("c2", { accountId: "a1", name: "Team OOO", sortKey: "b" })]
      : [],
  });
  const ctx = fakeContext(engine, { account: { account: { userId: "u1", workspaceId: "w1" } } as never });
  const commands = createCommands(ctx, createRegistry(commandDefs), { apple: true });
  const anchor = document.body.appendChild(document.createElement("span"));
  anchor.style.cssText = "position: absolute; left: 300px; top: 20px; width: 32px; height: 32px;";
  anchor.innerHTML = "<button>Calendars</button>";
  const screen = await render(CalendarsWindow, { props: { engine, commands, anchor, onclose: () => {} } });
  return { engine, anchor, screen };
}

describe("CalendarsWindow", () => {
  it("opens under its button from the button's start", async () => {
    const { anchor, screen } = await setup(false);
    const win = screen.getByRole("dialog", { name: "Calendars" });
    await expect.element(win).toBeVisible();
    const a = anchor.getBoundingClientRect();
    await expect.poll(() => Math.round(win.element().getBoundingClientRect().left)).toBe(Math.round(a.left));
    expect(win.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(a.bottom);
    anchor.remove();
  });

  it("its ⋯ shows all and hides all calendars; no ⋯ without calendars", async () => {
    const empty = await setup(false);
    await expect.element(empty.screen.getByRole("dialog", { name: "Calendars" })).toBeVisible();
    expect(empty.screen.getByRole("button", { name: "Calendars options" }).query()).toBeNull();
    empty.screen.unmount();
    empty.anchor.remove();

    const { engine, anchor, screen } = await setup(true);
    await userEvent.click(screen.getByRole("button", { name: "Calendars options" }));
    const show = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim().startsWith("Show all"));
    expect(show).toBeDefined();
    expect([...document.querySelectorAll('[role="menuitem"]')].some((i) => i.textContent?.trim().startsWith("Hide all"))).toBe(true);
    await userEvent.click(show!);
    expect(engine.externalCalendarRows.get("c1")?.hidden).toBe(false);
    await expect.element(screen.getByRole("dialog", { name: "Calendars" })).toBeVisible(); // the menu's press is not outside
    anchor.remove();
  });
});
