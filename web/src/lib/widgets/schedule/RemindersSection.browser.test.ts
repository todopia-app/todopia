import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { RepeatMode, TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, deviceZone, parseIsoDate } from "../../core/time";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import type { PushState } from "../../model/notifications.svelte";
import { fakeContext, fakeEngine, fakeNotifications } from "../../../../test/commands-fixtures";
import { repeating, reminders } from "../../../../test/sync-fixtures";
import RemindersSection from "./RemindersSection.svelte";
import { notificationHelp } from "./notification-help";

// The reminders section of the date panel (M5c spec §8.1, A23, A26, R21): every change runs
// `task.setReminders` of the panel's session; the permission prompt rides the same click. This file
// also runs in WebKit (`browser-webkit`).

const NOW = atWallTime(parseIsoDate("2026-11-16"), 14 * 60, deviceZone());
const SESSION = "sess-1";

async function setup(t: Task, state: PushState = "on", canPrompt = false, demo = false) {
  const engine = fakeEngine({ reactive: true, tasks: [t] });
  const notifications = fakeNotifications({ state, canPrompt });
  const commands = createCommands(fakeContext(engine, { notifications, now: () => new Date(NOW.epochMilliseconds), demo }), createRegistry(commandDefs));
  const screen = await render(RemindersSection, { props: { commands, notifications, task: engine.tasks.get("t1")!, session: SESSION, hour12: false } });
  // The panel passes its live task down; here every run hands the stored one to the section.
  const real = commands.run.bind(commands) as (id: unknown, args?: unknown) => unknown;
  const run = vi.spyOn(commands, "run").mockImplementation(((id: never, args: never) => {
    const r = real(id, args);
    void screen.rerender({ commands, notifications, task: engine.tasks.get("t1")!, session: SESSION, hour12: false });
    return r;
  }) as never);
  return { engine, commands, notifications, screen, run };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const sets = (s: Setup) => s.run.mock.calls.filter((c) => c[0] === "task.setReminders").map((c) => c[1] as { id: string; reminders: unknown[]; session: string });
const add = async (s: Setup, name: string) => {
  await userEvent.click(s.screen.getByRole("button", { name: "+ Add reminder" }));
  await userEvent.click(s.screen.getByRole("menuitem", { name }));
};

beforeEach(async () => {
  await page.viewport(900, 800);
  vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOW.epochMilliseconds, shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const plain = (extra: Parameters<typeof repeating>[3] = {}) => repeating("t1", "", "2026-11-16", extra);
const withReminder = () => plain({ reminders: reminders("d1m540") });

describe("RemindersSection", () => {
  it("a preset runs task.setReminders with the panel's session", async () => {
    const s = await setup(plain());
    await add(s, "On the day · 09:00");
    expect(sets(s)).toEqual([{ id: "t1", reminders: [{ kind: "allDay", daysBefore: 0, minute: 540 }], session: SESSION }]);
    await expect.element(s.screen.getByRole("listitem")).toHaveTextContent("On the day · 09:00");
    expect(s.notifications.calls).not.toContain("enable");
  });

  it("removing a reminder runs task.setReminders", async () => {
    const s = await setup(plain({ reminders: reminders("d1m540") }));
    await userEvent.click(s.screen.getByRole("button", { name: "Remove reminder: The day before · 09:00" }));
    expect(sets(s).at(-1)!.reminders).toEqual([]);
  });

  it("with canPrompt the add click then turns notifications on", async () => {
    const s = await setup(plain(), "off", true);
    await add(s, "On the day · 09:00");
    expect(s.run.mock.calls.map((c) => c[0])).toEqual(["task.setReminders", "notifications.enable"]);
    expect(s.notifications.calls).toEqual(["enable"]);
  });

  it("without canPrompt it does not, and removing never prompts", async () => {
    const s = await setup(plain({ reminders: reminders("d1m540") }), "off", false);
    await add(s, "On the day · 09:00");
    expect(s.notifications.calls).toEqual([]);
    await s.screen.unmount();
    const t = await setup(plain({ reminders: reminders("d1m540") }), "off", true);
    await userEvent.click(t.screen.getByRole("button", { name: "Remove reminder: The day before · 09:00" }));
    expect(t.notifications.calls).toEqual([]);
  });

  it("is not drawn for an unscheduled task", async () => {
    const s = await setup(repeating("t1", "", { kind: "none" }));
    expect(s.screen.container.querySelector("section")).toBeNull();
    expect(s.screen.container.textContent).toBe("");
  });

  it("offers the timed presets for a timed task", async () => {
    const start = atWallTime(parseIsoDate("2026-11-17"), 10 * 60, deviceZone());
    const end = atWallTime(parseIsoDate("2026-11-17"), 11 * 60, deviceZone());
    const s = await setup(repeating("t1", "", { kind: "timed", startAt: start, endAt: end, tz: deviceZone() }));
    await add(s, "15 min before");
    expect(sets(s)[0]!.reminders).toEqual([{ kind: "timed", beforeMin: 15 }]);
  });
});

describe("RemindersSection notes", () => {
  // Owner 2026-12-21: every occurrence is what anyone expects, so a due-mode series has no line.
  it("a due-mode series has no series note", async () => {
    const s = await setup(repeating("t1", "FREQ=DAILY", "2026-11-16"));
    await expect.element(s.screen.getByRole("region", { name: "Reminders" })).toBeVisible();
    expect(s.screen.container.textContent).not.toContain("Reminds you");
  });

  it("a completion-mode series reminds of the current occurrence", async () => {
    const s = await setup(repeating("t1", "FREQ=DAILY", "2026-11-16", { repeatMode: RepeatMode.COMPLETION }));
    await expect.element(s.screen.getByText("Reminds you of the current occurrence.")).toBeVisible();
  });

  it("a plain task has no series note", async () => {
    const s = await setup(plain());
    expect(s.screen.container.textContent).not.toContain("Reminds you");
  });

  it("a done task does not remind", async () => {
    const s = await setup(plain({ status: TaskStatus.DONE, reminders: reminders("d0m540") }));
    await expect.element(s.screen.getByText("Completed tasks don't remind you.")).toBeVisible();
  });

  it("names the permission state once there is a reminder", async () => {
    const texts: [PushState, string][] = [
      ["denied", "Notifications are off in this browser."],
      ["unsupported", "This browser can't show notifications."],
      ["unavailable", "Notifications aren't set up on this server."],
    ];
    for (const [state, text] of texts) {
      const s = await setup(withReminder(), state);
      await expect.element(s.screen.getByText(text)).toBeVisible();
      await s.screen.unmount();
    }
    const on = await setup(withReminder(), "on");
    expect(on.screen.container.textContent).not.toMatch(/notifications/i);
  });

  // Owner 2026-12-21: the note sat in every date panel; it matters once there is a reminder to deliver.
  it("says nothing about notifications without a reminder, in any state", async () => {
    for (const state of ["off", "denied", "unsupported", "unavailable"] as PushState[]) {
      const s = await setup(plain(), state);
      await expect.element(s.screen.getByRole("region", { name: "Reminders" })).toBeVisible();
      expect(s.screen.container.textContent).not.toMatch(/notifications/i);
      await s.screen.unmount();
    }
  });

  // Owner 2026-12-21: a blocked browser cannot be asked again, so the note says where to allow it, for this browser.
  it("denied: How to turn on shows this browser's steps in place", async () => {
    const s = await setup(withReminder(), "denied");
    const how = s.screen.getByRole("button", { name: "How to turn on" });
    await expect.element(how).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(how);
    await expect.element(how).toHaveAttribute("aria-expanded", "true");
    await expect.element(s.screen.getByText(notificationHelp(navigator.userAgent))).toBeVisible();
    expect(s.run).not.toHaveBeenCalled(); // nothing to run: only the browser can allow it again
  });

  it("off: a Turn on button runs notifications.enable", async () => {
    const s = await setup(withReminder(), "off");
    await expect.element(s.screen.getByText("Notifications aren't on in this browser · Turn on")).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "Turn on" }));
    expect(s.run.mock.calls.map((c) => c[0])).toContain("notifications.enable");
    expect(s.notifications.calls).toEqual(["enable"]);
  });

  it("off in the live demo: no Turn on button, since notifications.enable is unavailable there (ADR 0042)", async () => {
    const s = await setup(withReminder(), "off", false, true);
    await expect.element(s.screen.getByRole("region", { name: "Reminders" })).toBeVisible();
    expect(s.screen.container.textContent).not.toMatch(/Turn on/);
  });
});

