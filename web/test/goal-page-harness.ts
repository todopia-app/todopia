import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { ListKind, ScheduleKind, TaskStatus, type Goal, type GoalCheckin, type List, type Task, type UserSettings } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry, loadGoalStep } from "../src/lib/commands";
import type { CommandContext } from "../src/lib/commands";
import GoalPage from "../src/lib/features/goals/GoalPage.svelte";
import type { DragItem } from "../src/lib/model/drop";
import type { Search } from "../src/lib/search";
import type { SyncEngine } from "../src/lib/sync";
import type { DropZones } from "../src/lib/widgets";
import { fakeAccess, fakeContext, fakeEngine } from "./commands-fixtures";
import { goal, goalCheckin, list, settings, task } from "./sync-fixtures";

// The goal page on a reactive fake engine (goals plan Task 8): the prototype's YouTube goal (1,200 → 50,000 from Sep
// 2025, deadline Dec 31 2027, milestones 5k, 10k, 25k, at 23,400 since Dec 8) on Sunday 2026-12-13, its steps (three
// done this week from Monday), and the page's Log progress opener. Commands run for real (`goal.log` dates by the
// context's `now`, the page's today at noon on this device).

export const TODAY = "2026-12-13";
export const NOW = new Date(2026, 11, 13, 12);
const at = (d: Date) => create(TimestampSchema, { seconds: BigInt(Math.floor(d.getTime() / 1000)) });

export const YT = "yt";
export function youtube(over: Partial<Goal> = {}): Goal {
  return goal(YT, {
    title: "50,000 YouTube subscribers",
    unit: "subscribers",
    color: "red",
    startValue: 1200,
    startDate: "2025-09-01",
    targetValue: 50000,
    deadline: "2027-12-31",
    milestones: [5000, 10000, 25000],
    ...over,
  });
}

const LOG: [string, number][] = [
  ["2025-10-01", 1900], ["2025-11-01", 2600], ["2025-12-01", 3500], ["2026-01-01", 4700], ["2026-02-01", 5600],
  ["2026-03-01", 6900], ["2026-04-01", 8400], ["2026-05-01", 9800], ["2026-06-01", 11200], ["2026-07-01", 12900],
  ["2026-08-01", 14500], ["2026-09-01", 16300], ["2026-10-01", 18200], ["2026-11-01", 20800], ["2026-11-15", 21700],
  ["2026-12-01", 22600], ["2026-12-08", 23400],
];
export const youtubeLog = (): GoalCheckin[] => LOG.map(([date, value], i) => goalCheckin(`c${String(i).padStart(2, "0")}`, YT, { date, value }));

const doneOn = (id: string, title: string, day: number) =>
  task(id, { listId: "inbox", title, goalId: YT, status: TaskStatus.DONE, completedAt: at(new Date(2026, 11, day, 10)) });
export const youtubeSteps = (): Task[] => [
  doneOn("s1", "Script: why I left my old planner", 10),
  doneOn("s2", "Film the weekly video", 11),
  doneOn("s3", "Reply to every comment", 12),
  task("s4", { listId: "inbox", title: "Thumbnail A/B test", goalId: YT, status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: TODAY, endDate: TODAY }),
  task("s5", { listId: "inbox", title: "Pitch a collab to 3 channels", goalId: YT, status: TaskStatus.TODO }),
  task("t1", { listId: "inbox", title: "Not a step" }),
];

/** The page mounted with the goal commands' step loaded, as `app/goal-chunk.ts` loads it with the page; `canEdit: false` is an account without access (the paywall). */
export async function mountGoalPage(
  o: {
    goal?: Goal;
    checkins?: GoalCheckin[];
    tasks?: Task[];
    /** Lists after the Inbox. */
    lists?: List[];
    /** The app's task search over the engine (the steps' field offers its hits to link). */
    search?: (engine: SyncEngine) => Search;
    /** The app's drop zones (the steps take the sidebar's drags and hand theirs over). */
    zones?: DropZones<DragItem>;
    settings?: Partial<UserSettings>;
    target?: HTMLElement;
    canEdit?: boolean;
    /** Beside the calendar's sidebar (as always here unless a test asks), or among the life pages. */
    beside?: boolean;
  } = {},
) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "A" }), ...(o.lists ?? [])],
    goals: [o.goal ?? youtube()],
    goalCheckins: o.checkins ?? youtubeLog(),
    tasks: o.tasks ?? youtubeSteps(),
    settings: [settings("s1", "u1", { weekStart: 1, ...o.settings })],
  });
  const ctx = fakeContext(engine, {
    inboxId: () => "inbox",
    now: () => NOW,
    account: { account: { userId: "u1" } } as unknown as CommandContext["account"],
    access: fakeAccess({ canEdit: o.canEdit ?? true }),
  });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  await loadGoalStep();
  const fanfare = vi.fn();
  let opener: (() => void) | undefined;
  const screen = await render(GoalPage, {
    props: { engine, commands, search: o.search?.(engine), zones: o.zones, goalId: YT, beside: o.beside, today: TODAY, userId: "u1", theme: "light", fanfare, onlog: (open: () => void) => (opener = open) },
    ...(o.target ? { target: o.target } : {}),
  });
  return { engine, ctx, commands, screen, fanfare, openLog: () => opener!() };
}

/** Opens the page's history (the numbers, the chart, the last check-ins), one click under the steps. */
export async function openHistory() {
  await userEvent.click(page.getByRole("button", { name: /^History/ }));
}

/** `prefers-reduced-motion: reduce` on (`true`) or off for what the page asks from now on. */
export function reducedMotion(on: boolean) {
  const real = window.matchMedia.bind(window);
  const stub = (q: string) => ({ matches: on, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList;
  return vi.spyOn(window, "matchMedia").mockImplementation((q: string) => (q.includes("prefers-reduced-motion") ? stub(q) : real(q)));
}

/**
 * Frames by hand: `requestAnimationFrame` queues and `performance.now` reads a clock that only `advance(ms)` moves,
 * running the frames queued so far at the new time (a cancelled one does not run).
 */
export function manualFrames() {
  let clock = 1000;
  let next = 1;
  const queue = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    queue.set(next, cb);
    return next++;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => void queue.delete(id));
  return {
    advance(ms: number) {
      clock += ms;
      const due = [...queue.values()];
      queue.clear();
      for (const cb of due) cb(clock);
    },
  };
}
