import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { RepeatMode, TaskStatus, type Task } from "../../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, deviceZone, parseIsoDate } from "../../core/time";
import { commandDefs, createCommands, createRegistry } from "../../commands";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { repeating, task } from "../../../../test/sync-fixtures";
import RepeatSection from "./RepeatSection.svelte";

// The repeat section of the date panel (M5b spec §6.2): every control runs `task.setRepeat` of the
// panel's session. This file also runs in WebKit (`browser-webkit`).

const NOW = atWallTime(parseIsoDate("2026-11-16"), 14 * 60, deviceZone());
const SESSION = "sess-1";

async function setup(t: Task, weekStart = 1) {
  const engine = fakeEngine({ reactive: true, tasks: [t] });
  const commands = createCommands(fakeContext(engine, { now: () => new Date(NOW.epochMilliseconds) }), createRegistry(commandDefs));
  const screen = await render(RepeatSection, { props: { commands, task: engine.tasks.get("t1")!, session: SESSION, weekStart } });
  // The panel passes its live task down; here every run hands the stored one to the section.
  const real = commands.run.bind(commands) as (id: unknown, args: unknown) => unknown;
  const spy = vi.spyOn(commands, "run").mockImplementation(((id: never, args: never) => {
    const r = real(id, args);
    void screen.rerender({ commands, task: engine.tasks.get("t1")!, session: SESSION, weekStart });
    return r;
  }) as never);
  return { engine, commands, screen, run: spy };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const sets = (s: Setup) => s.run.mock.calls.filter((c) => c[0] === "task.setRepeat").map((c) => c[1] as { id: string; rrule: string; mode: string; session: string });
const stored = (s: Setup) => s.engine.tasks.get("t1")!;
const choose = async (s: Setup, name: string | RegExp) => {
  await userEvent.click(s.screen.getByRole("button", { name: /^Repeat:/ }));
  await userEvent.click(s.screen.getByRole("menuitemradio", { name }));
};

beforeEach(async () => {
  await page.viewport(900, 800);
  vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOW.epochMilliseconds, shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const plain = () => repeating("t1", "", "2026-11-16");

describe("RepeatSection menu", () => {
  it("shows None and runs each preset with its rule, the mode and the panel's session", async () => {
    const s = await setup(plain());
    await expect.element(s.screen.getByRole("button", { name: "Repeat: None" })).toBeVisible();
    const cases: [string, string][] = [
      ["Daily", "FREQ=DAILY"],
      ["Weekly on Monday", "FREQ=WEEKLY;BYDAY=MO"],
      ["Every weekday (Mon–Fri)", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"],
      ["Monthly on day 16", "FREQ=MONTHLY;BYMONTHDAY=16"],
      ["Monthly on the third Monday", "FREQ=MONTHLY;BYDAY=3MO"],
      ["Yearly on 16 November", "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"],
    ];
    for (const [label, rrule] of cases) {
      await choose(s, label);
      expect(sets(s).at(-1)).toEqual({ id: "t1", rrule, mode: "due", session: SESSION });
      expect(stored(s).rrule).toBe(rrule);
    }
    await choose(s, "None");
    expect(sets(s).at(-1)!.rrule).toBe("");
  });

  it("checks the preset the rule is", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"));
    await expect.element(s.screen.getByRole("button", { name: "Repeat: Weekly on Monday" })).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: /^Repeat:/ }));
    await expect.element(s.screen.getByRole("menuitemradio", { name: "Weekly on Monday" })).toBeChecked();
  });

  it("a preset keeps the end the rule has", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;BYDAY=MO;COUNT=4", "2026-11-16"));
    await choose(s, "Daily");
    expect(sets(s).at(-1)!.rrule).toBe("FREQ=DAILY;COUNT=4");
  });

  it("is not drawn for a done task; a subtask has it (ADR 0068)", async () => {
    const sub = await setup(repeating("t1", "", "2026-11-16", { parentTaskId: "p" }));
    await expect.element(sub.screen.getByRole("button", { name: "Repeat: None" })).toBeVisible();
    await sub.screen.unmount();
    const done = await setup(repeating("t1", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.DONE }));
    expect(done.screen.container.querySelector("section")).toBeNull();
  });

  it("is drawn for an undated task, which a preset dates today", async () => {
    const s = await setup(task("t1", { status: TaskStatus.TODO }));
    await expect.element(s.screen.getByRole("button", { name: "Repeat: None" })).toBeVisible();
  });
});

describe("RepeatSection custom", () => {
  it("Custom… from no repeat starts at weekly; interval, unit and weekdays edit it", async () => {
    const s = await setup(plain());
    await choose(s, "Custom…");
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;BYDAY=MO");
    const every = s.screen.getByRole("spinbutton", { name: "Repeat every" });
    await userEvent.fill(every, "2");
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO");
    await userEvent.click(s.screen.getByRole("button", { name: "Thursday" }));
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH");
    // The last one stays on.
    await userEvent.click(s.screen.getByRole("button", { name: "Thursday" }));
    await userEvent.click(s.screen.getByRole("button", { name: "Monday" }));
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO");
    await userEvent.click(s.screen.getByRole("radio", { name: "Month" }));
    expect(stored(s).rrule).toBe("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=16");
  });

  it("a unit switch writes the BY parts the start gives (A1)", async () => {
    const s = await setup(repeating("t1", "FREQ=DAILY", "2026-11-16"));
    await userEvent.click(s.screen.getByRole("button", { name: /^Repeat:/ }));
    await userEvent.click(s.screen.getByRole("menuitemradio", { name: "Custom…" }));
    await userEvent.click(s.screen.getByRole("radio", { name: "Week" }));
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;BYDAY=MO");
    await userEvent.click(s.screen.getByRole("radio", { name: "Month" }));
    expect(stored(s).rrule).toBe("FREQ=MONTHLY;BYMONTHDAY=16");
    await userEvent.click(s.screen.getByRole("radio", { name: "Year" }));
    expect(stored(s).rrule).toBe("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11");
    await userEvent.click(s.screen.getByRole("radio", { name: "Day" }));
    expect(stored(s).rrule).toBe("FREQ=DAILY");
  });

  it("the interval field keeps the BY parts too", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"));
    await userEvent.click(s.screen.getByRole("button", { name: /^Repeat:/ }));
    await userEvent.click(s.screen.getByRole("menuitemradio", { name: "Custom…" }));
    await userEvent.fill(s.screen.getByRole("spinbutton", { name: "Repeat every" }), "3");
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;INTERVAL=3;BYDAY=MO");
  });

  it("an end, a count or a date does not open the custom form of a preset", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"));
    await userEvent.click(s.screen.getByRole("radio", { name: "After" }));
    await userEvent.fill(s.screen.getByRole("spinbutton", { name: "Occurrences" }), "4");
    expect(s.screen.container.querySelector(".custom")).toBeNull();
  });

  it("writes WKST for a Sunday week start with two days", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2026-11-16"), 7);
    await userEvent.click(s.screen.getByRole("button", { name: "Thursday" }));
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU");
  });

  it("monthly radios choose the day, the nth weekday or the last day", async () => {
    const s = await setup(repeating("t1", "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=16", "2026-11-16"));
    await userEvent.click(s.screen.getByRole("radio", { name: "On the third Monday" }));
    expect(stored(s).rrule).toBe("FREQ=MONTHLY;INTERVAL=2;BYDAY=3MO");
    expect(s.screen.container.querySelector(".radios")?.textContent).toContain("On the third Monday");
    await userEvent.click(s.screen.getByRole("radio", { name: "On the last day" }));
    expect(stored(s).rrule).toBe("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1");
    // The last day moved the start to 30 Nov (the first rule date), so "the day" is now the 30th.
    await userEvent.click(s.screen.getByRole("radio", { name: "On day 30" }));
    expect(stored(s).rrule).toBe("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=30");
  });
});

describe("RepeatSection ends, mode and preview", () => {
  it("Ends After takes a count; On date takes a date; Never clears it", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"));
    await userEvent.click(s.screen.getByRole("radio", { name: "After" }));
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;BYDAY=MO;COUNT=10");
    await expect.element(s.screen.getByText("counting from Mon 16 Nov")).toBeVisible();
    await userEvent.fill(s.screen.getByRole("spinbutton", { name: "Occurrences" }), "4");
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;BYDAY=MO;COUNT=4");
    await userEvent.click(s.screen.getByRole("radio", { name: "On date" }));
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;BYDAY=MO;UNTIL=20270216");
    await userEvent.fill(s.screen.getByLabelText("Ends on"), "2026-12-14");
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;BYDAY=MO;UNTIL=20261214");
    await userEvent.click(s.screen.getByRole("radio", { name: "Never" }));
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;BYDAY=MO");
  });

  it("a start that is both the fourth and the last weekday has both choices, and each changes the rule", async () => {
    const s = await setup(repeating("t1", "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=25", "2026-12-25"));
    await userEvent.click(s.screen.getByRole("radio", { name: "On the fourth Friday" }));
    expect(stored(s).rrule).toBe("FREQ=MONTHLY;INTERVAL=2;BYDAY=4FR");
    await userEvent.click(s.screen.getByRole("radio", { name: "On the last Friday" }));
    expect(stored(s).rrule).toBe("FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR");
  });

  it("Repeat from Completion simplifies the rule and hides the weekday toggles", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", "2026-11-16"));
    await expect.element(s.screen.getByRole("button", { name: "Monday" })).toBeVisible();
    await userEvent.click(s.screen.getByRole("radio", { name: "Completion" }));
    expect(sets(s).at(-1)).toEqual({ id: "t1", rrule: "FREQ=WEEKLY;INTERVAL=2", mode: "completion", session: SESSION });
    expect(stored(s).repeatMode).toBe(RepeatMode.COMPLETION);
    expect(s.screen.container.querySelector(".days")).toBeNull();
    await expect.element(s.screen.getByText("2 weeks after you complete it")).toBeVisible();
    await expect.element(s.screen.getByRole("button", { name: "Repeat: Every 2 weeks" })).toBeVisible();
    // Back to due date: the BY parts come back from the start.
    await userEvent.click(s.screen.getByRole("radio", { name: "Due date" }));
    expect(stored(s).repeatMode).toBe(RepeatMode.DUE);
    expect(stored(s).rrule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO");
  });

  it("previews three dates, and says when there are no more", async () => {
    const s = await setup(repeating("t1", "FREQ=WEEKLY;BYDAY=MO", "2026-11-16"));
    await expect.element(s.screen.getByText("Next: Mon 23 Nov · Mon 30 Nov · Mon 7 Dec")).toBeVisible();
    await userEvent.click(s.screen.getByRole("radio", { name: "After" }));
    await userEvent.fill(s.screen.getByRole("spinbutton", { name: "Occurrences" }), "1");
    await expect.element(s.screen.getByText("No more occurrences")).toBeVisible();
  });
});
