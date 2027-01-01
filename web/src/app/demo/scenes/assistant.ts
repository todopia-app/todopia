import { create } from "@bufbuild/protobuf";
import { tick } from "svelte";
import { uuidv7 } from "../../../lib/core/id";
import { EntityKind, GoalMeasure, Op } from "../../../lib/core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../../../lib/core/pb/todopia/sync/v1/sync_pb";
import { atWallTime, deviceZone, isoDate, localDay, nowInstant } from "../../../lib/core/time";
import { createGoal } from "../../../lib/model/goal-edit";
import { createList, type Hue } from "../../../lib/model/list";
import { type Schedule } from "../../../lib/model/schedule";
import { createTask } from "../../../lib/model/task";
import type { SyncEngine } from "../../../lib/sync";
import type { Stage } from "./stage";

// What the landing's AI block asks for (owner 2026-12-20; `src/landing/assistant.ts`): the visitor reads a request in the chat
// beside the app, and the app changes as an assistant's tools change it (`server/internal/assistants`), task by task, on an
// empty week: every task and list is the assistant's (it makes a list it needs, as `manage_lists` does), so what it adds shows
// at once. It can take its own changes back. It does not see the events of connected calendars, so this demo has none.

/** A task it adds: `day` from today, `at` the minute of that day, in `list` (made when there is none yet). */
type Change = {
  title: string;
  day: number;
  at: number;
  min: number;
  list: string;
  /** Its subtasks, in order. */
  subs?: readonly string[];
};

const hm = (h: number, m = 0) => h * 60 + m;

/** The colour of each list it makes. */
const COLORS: Record<string, Hue> = { Health: "green", Home: "orange", "Family & friends": "pink", Work: "blue", Travel: "purple" };

export const ASKS: Record<string, readonly Change[]> = {
  // Four loose ends get a time each; the one put off the longest gets a quiet afternoon.
  head: [
    { title: "Haircut", list: "Health", day: 1, at: hm(16, 45), min: 45 },
    { title: "Present for Anna", list: "Family & friends", day: 2, at: hm(12, 30), min: 60 },
    { title: "Renew the car insurance", list: "Home", day: 3, at: hm(10, 30), min: 30 },
    { title: "Do my taxes", list: "Home", day: 3, at: hm(14), min: 150 },
  ],
  // Something too big to begin: a goal, and its first steps in two small parts each (`GOAL`).
  goal: [
    { title: "First easy run", list: "Health", day: 1, at: hm(17), min: 45, subs: ["Walk 5 min, run 1 min", "Do it five times"] },
    { title: "Get running shoes", list: "Health", day: 2, at: hm(15, 15), min: 75, subs: ["Try two pairs", "Pick the comfy ones"] },
    { title: "Second easy run", list: "Health", day: 3, at: hm(14), min: 45, subs: ["Run 2 min at a time", "Stretch after"] },
  ],
  // The mornings for the work that matters, the gym after it.
  week: [
    { title: "Deep work", list: "Work", day: 1, at: hm(10), min: 120 },
    { title: "Gym", list: "Health", day: 1, at: hm(16, 30), min: 60 },
    { title: "Deep work", list: "Work", day: 2, at: hm(10), min: 120 },
    { title: "Gym", list: "Health", day: 2, at: hm(16, 30), min: 60 },
    { title: "Deep work", list: "Work", day: 3, at: hm(10), min: 120 },
    { title: "Gym", list: "Health", day: 3, at: hm(16, 30), min: 60 },
  ],
  // Everything before the flight, the taxi two hours ahead of it.
  trip: [
    { title: "Check the passports", list: "Travel", day: 1, at: hm(10, 30), min: 30 },
    { title: "Pack the bags", list: "Travel", day: 2, at: hm(15), min: 90 },
    { title: "Check in online", list: "Travel", day: 2, at: hm(17), min: 30 },
    { title: "Taxi to the airport", list: "Travel", day: 3, at: hm(12, 30), min: 45 },
    { title: "Flight to Lisbon", list: "Travel", day: 3, at: hm(14, 30), min: 165 },
  ],
};

/** What `goal` sets first: its page opens at once, the steps come in on it, one by one, then go to their days on the
 *  calendar (owner 2026-12-20). The number and the time are the request's own. */
export const GOAL = { title: "Run 5 km", color: "green", unit: "km", startValue: 0, targetValue: 5, days: 90 } as const;

/** What was done, as the card says it: "Haircut", "Mon 17:00". */
export interface Did {
  title: string;
  when: string;
  subs: readonly string[];
}

export function assistantHands(s: Stage, engine: SyncEngine) {
  const zone = deviceZone();
  const today = localDay(nowInstant(), zone);
  /** How to take back what was done, the last first. */
  let back: { id: string; undo: () => Mutation | null }[] = [];

  /** The task as it is seen: its card, or its row on the goal's page. */
  const cardOf = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-task-id="${id}"]`)].find((e) => e.checkVisibility())?.closest<HTMLElement>(".card, .goal-page .row");
  const write = (m: Mutation | null) => m && engine.mutate([Object.assign(m, { clientMutId: uuidv7() })]);

  /** Runs `change` so that the cards `ids` glide to their new places, come in or go (a browser without view transitions: at once). */
  async function moving(ids: readonly string[], change: () => void): Promise<void> {
    const name = () => ids.forEach((id, i) => cardOf(id)?.style.setProperty("view-transition-name", `ask-${i}`));
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
    name();
    await document.startViewTransition(async () => {
      change();
      await tick();
      name();
    }).finished;
    for (const id of ids) cardOf(id)?.style.removeProperty("view-transition-name");
  }

  /** Opens the goal's page from its row, which is there with the lists put away. */
  async function openGoal(id: string): Promise<void> {
    // The goals' rows are a chunk of their own, loaded with the first goal; on a phone they are in the lists' pane, unseen.
    let open: HTMLElement | null = null;
    for (let tries = 0; !open && tries < 100; tries++) {
      await s.wait(30);
      open = document.querySelector<HTMLElement>(`.row[data-goal-id="${id}"] .open`);
    }
    open?.click();
    await s.see(() => document.querySelector(".goal-page"));
  }

  /** The goal's page goes down as its steps come, clear of the note at the window's bottom. */
  function follow() {
    const page = document.querySelector(".goal-page");
    const steps = page?.querySelector('[aria-labelledby="goal-steps"]');
    if (!page || !steps) return;
    const by = steps.getBoundingClientRect().bottom + 36 - page.getBoundingClientRect().bottom;
    if (by > 0) page.scrollBy({ top: by, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  /** When a step is, as its card would say it: the calendar is behind the goal's page. */
  const whenOf = (c: Change) =>
    `${today.add({ days: c.day }).toLocaleString("en", { weekday: "short" })} ${Math.floor(c.at / 60)}:${String(c.at % 60).padStart(2, "0")}`;

  /** The list `name`, made first when there is none: it shows in the lists beside the calendar. */
  function listOf(name: string): string {
    const there = [...engine.lists.values()].find((l) => l.name === name);
    if (there) return there.id;
    const made = createList({ name, parentId: null, color: COLORS[name] ?? "blue", sortKey: `a${engine.lists.size}` });
    const { id } = made;
    back.unshift({ id, undo: () => create(MutationSchema, { id, entity: EntityKind.LIST, op: Op.PURGE }) });
    write(made);
    return id;
  }

  function one(c: Change, goalId?: string): { id: string; run: () => void } {
    const startAt = atWallTime(today.add({ days: c.day }), c.at, zone);
    const schedule: Schedule = { kind: "timed", startAt, endAt: startAt.add({ minutes: c.min }), tz: zone };
    const id = uuidv7();
    back.unshift({ id, undo: () => create(MutationSchema, { id, entity: EntityKind.TASK, op: Op.PURGE }) });
    const run = () => {
      const listId = listOf(c.list);
      write(createTask({ id, listId, title: c.title, sortKey: "a", schedule, ...(goalId ? { goalId } : {}) }));
      c.subs?.forEach((title, i) => write(createTask({ listId, parentTaskId: id, title, sortKey: `a${i}` })));
    };
    return { id, run };
  }

  /** Takes everything back at once. */
  async function undo(): Promise<void> {
    const all = back;
    back = [];
    if (all.length) await moving(all.map((b) => b.id), () => all.forEach((b) => write(b.undo())));
  }

  return {
    undo,
    /** Does what `ask` says, one change after another, `did` told of each. */
    async ask(ask: string, did: (d: Did) => void): Promise<void> {
      let goalId: string | undefined;
      if (ask === "goal") {
        const id = (goalId = uuidv7());
        const { days, ...fields } = GOAL;
        const deadline = today.add({ days });
        back.unshift({ id, undo: () => create(MutationSchema, { id, entity: EntityKind.GOAL, op: Op.PURGE }) });
        write(createGoal({ id, ...fields, prefix: "", milestones: [], measure: GoalMeasure.UNSPECIFIED, why: "", area: "", startDate: isoDate(today), deadline: isoDate(deadline), sortKey: "a" }));
        await openGoal(id);
        did({ title: GOAL.title, when: `by ${deadline.toLocaleString("en", { month: "long" })}`, subs: [] });
        await s.wait(1300);
        follow();
        await s.wait(500);
      }
      for (const c of ASKS[ask] ?? []) {
        const { id, run } = one(c, goalId);
        // The day it goes to, for a phone's camera and for the eye.
        await moving([id], run);
        if (goalId) follow();
        const label = cardOf(id)?.querySelector("[aria-label]")?.getAttribute("aria-label")?.split(", ") ?? [];
        did({ title: c.title, when: goalId ? whenOf(c) : `${label[1]?.slice(0, 3) ?? ""} ${label[2]?.split("–")[0] ?? ""}`.trim(), subs: c.subs ?? [] });
        await s.wait(c.subs ? 900 : 420);
      }
      if (!goalId) return;
      // From the goal's page each step goes to its time.
      await s.wait(1100);
      const steps = back.map((b) => b.id).filter((id) => id !== goalId);
      await moving(steps, () => document.querySelector<HTMLElement>(".goal-page .goal-back")?.click());
    },
  };
}
