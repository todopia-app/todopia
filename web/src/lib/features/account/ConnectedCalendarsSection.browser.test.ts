import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { calendarAccount, externalCalendar, ts } from "../../../../test/sync-fixtures";
import ConnectedCalendarsSection from "./ConnectedCalendarsSection.svelte";

// Settings → Connected calendars (spec 2026-11-27 §5.2): the accounts with their calendars, each account's last sync
// and its Disconnect…, and the connect offer.

describe("ConnectedCalendarsSection", () => {
  it("lists accounts with last sync and Disconnect", () => {
    const engine = fakeEngine({
      reactive: true,
      calendarAccounts: [calendarAccount("a1", { email: "work@example.com", lastSyncedAt: ts(Date.now() - 5 * 60_000) })],
      externalCalendars: [externalCalendar("c1", { accountId: "a1", name: "Meetings" })],
    });
    const ctx = fakeContext(engine, { account: { account: { userId: "u1", workspaceId: "w1" } } as never });
    const commands = createCommands(ctx, createRegistry(commandDefs), { apple: true });
    render(ConnectedCalendarsSection, { props: { engine, commands } });
    const section = document.querySelector<HTMLElement>('[aria-labelledby="settings-calendars"]')!;
    expect(section.querySelector("#settings-calendars")!.textContent).toBe("Connected calendars");
    expect(section.textContent).toContain("work@example.com");
    expect(section.textContent).toContain("Updated 5 min ago");
    expect(section.textContent).toContain("Meetings");
    expect([...section.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(expect.arrayContaining(["Disconnect…", "Add Google account"]));
  });
});
