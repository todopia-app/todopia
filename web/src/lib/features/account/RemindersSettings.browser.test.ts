import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../../commands";
import { TimeFormat } from "../../core/pb/todopia/sync/v1/entities_pb";
import * as time from "../../core/time";
import type { PushState } from "../../model/notifications.svelte";
import { fakeContext, fakeEngine, fakeNotifications } from "../../../../test/commands-fixtures";
import { reminders, settings } from "../../../../test/sync-fixtures";
import RemindersSettings from "./RemindersSettings.svelte";

// The Reminders section of the settings screen (M5c spec §8.2, R21): the notifications switch, the two
// default lists and the zone. Every control runs a command; the lists carry `quiet` and prompt in
// the same click. This file also runs in WebKit (`browser-webkit`).

async function setup(o: { state?: PushState; canPrompt?: boolean; row?: Parameters<typeof settings>[2] } = {}) {
  const engine = fakeEngine({ reactive: true, settings: [settings("s1", "u1", { timeFormat: TimeFormat.H24, ...o.row })] });
  const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
  const notifications = fakeNotifications({ state: o.state ?? "on", canPrompt: o.canPrompt });
  const commands = createCommands(fakeContext(engine, { account, notifications }), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const screen = await render(RemindersSettings, { props: { commands, notifications, engine, userId: "u1" } });
  return { engine, notifications, run, screen };
}

beforeEach(async () => {
  await page.viewport(900, 800);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("RemindersSettings notifications", () => {
  it("reads the state of this browser: a switch while it can notify, else why not", async () => {
    for (const state of ["on", "off"] as const) {
      const s = await setup({ state });
      const toggle = s.screen.getByRole("switch", { name: /Notifications in this browser/ });
      await expect.element(toggle).toHaveAttribute("aria-describedby");
      if (state === "on") await expect.element(toggle).toBeChecked();
      else await expect.element(toggle).not.toBeChecked();
      await s.screen.unmount();
    }
    const texts: [PushState, string][] = [
      ["denied", "Blocked in this browser's settings"],
      ["unsupported", "Not supported"],
      ["unavailable", "Not set up on this server"],
    ];
    for (const [state, text] of texts) {
      const s = await setup({ state });
      await expect.element(s.screen.getByText(text)).toBeVisible();
      await s.screen.unmount();
    }
  });

  it("the switch runs the notification commands", async () => {
    const on = await setup({ state: "on" });
    await userEvent.click(on.screen.getByRole("switch", { name: /Notifications in this browser/ }));
    expect(on.notifications.calls).toEqual(["disable"]);
    await on.screen.unmount();
    const off = await setup({ state: "off" });
    await userEvent.click(off.screen.getByRole("switch", { name: /Notifications in this browser/ }));
    expect(off.notifications.calls).toEqual(["enable"]);
  });
});

describe("RemindersSettings weekly report", () => {
  it("the switch reflects the row and toggling it runs the command", async () => {
    const s = await setup();
    const toggle = s.screen.getByRole("switch", { name: /Weekly report e-mail/ });
    await expect.element(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(s.run).toHaveBeenCalledWith("settings.weeklyReport", { on: false });
    expect(s.engine.settings.get("s1")!.weeklyReportOff).toBe(true);
    await expect.element(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(s.run).toHaveBeenCalledWith("settings.weeklyReport", { on: true });
    expect(s.engine.settings.get("s1")!.weeklyReportOff).toBe(false);
  });

  it("reads off for a row that stopped the reports", async () => {
    const s = await setup({ row: { weeklyReportOff: true } });
    await expect.element(s.screen.getByRole("switch", { name: /Weekly report e-mail/ })).not.toBeChecked();
  });
});

describe("RemindersSettings default lists", () => {
  it("shows the stored defaults", async () => {
    const s = await setup({ row: { defaultRemindersTimed: reminders("b15"), defaultRemindersAllDay: reminders("d1m540") } });
    await expect.element(s.screen.getByRole("group", { name: "Timed tasks" }).getByRole("listitem")).toHaveTextContent("15 min before");
    await expect.element(s.screen.getByRole("group", { name: "All-day tasks" }).getByRole("listitem")).toHaveTextContent("The day before · 09:00");
  });

  it("an added default runs settings.defaultReminders quietly, with no prompt without canPrompt", async () => {
    const s = await setup({ state: "off" });
    await userEvent.click(s.screen.getByRole("group", { name: "Timed tasks" }).getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "15 min before" }));
    expect(s.run).toHaveBeenCalledWith("settings.defaultReminders", { kind: "timed", reminders: [{ kind: "timed", beforeMin: 15 }], quiet: true });
    expect(s.engine.settings.get("s1")!.defaultRemindersTimed).toHaveLength(1);
    expect(s.notifications.calls).toEqual([]);
  });

  it("with canPrompt the same click then turns notifications on", async () => {
    const s = await setup({ state: "off", canPrompt: true });
    await userEvent.click(s.screen.getByRole("group", { name: "All-day tasks" }).getByRole("button", { name: "+ Add reminder" }));
    await userEvent.click(s.screen.getByRole("menuitem", { name: "On the day · 09:00" }));
    expect(s.run.mock.calls.map((c) => c[0])).toEqual(["settings.defaultReminders", "notifications.enable"]);
    expect(s.notifications.calls).toEqual(["enable"]);
  });

  it("removing a default never prompts", async () => {
    const s = await setup({ state: "off", canPrompt: true, row: { defaultRemindersTimed: reminders("b15") } });
    await userEvent.click(s.screen.getByRole("button", { name: "Remove reminder: 15 min before" }));
    expect(s.run).toHaveBeenCalledWith("settings.defaultReminders", { kind: "timed", reminders: [], quiet: true });
    expect(s.notifications.calls).toEqual([]);
  });
});

describe("RemindersSettings zone", () => {
  // The device's zone is whatever the browser reports; the stored one is chosen against it.
  const device = time.deviceZone();
  const other = device === "Asia/Tokyo" ? "Europe/Berlin" : "Asia/Tokyo";

  it("shows the stored zone and offers the device's when it differs", async () => {
    const s = await setup({ row: { timezone: other } });
    await expect.element(s.screen.getByText(other)).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: `Use ${device}` }));
    expect(s.run).toHaveBeenCalledWith("settings.timeZone", { zone: device });
    expect(s.engine.settings.get("s1")!.timezone).toBe(device);
    expect(s.screen.getByRole("button", { name: /^Use / }).query()).toBeNull();
  });

  it("reads Not set yet for no zone, and offers the device's", async () => {
    const s = await setup({ row: { timezone: "" } });
    await expect.element(s.screen.getByText("Not set yet")).toBeVisible();
    await expect.element(s.screen.getByRole("button", { name: `Use ${device}` })).toBeVisible();
  });

  it("shows no button when the zones are the same", async () => {
    const s = await setup({ row: { timezone: device } });
    await expect.element(s.screen.getByText(device, { exact: true })).toBeVisible();
    expect(s.screen.getByRole("button", { name: /^Use / }).query()).toBeNull();
  });
});
