import { create } from "@bufbuild/protobuf";
import { tick } from "svelte";
import { uuidv7 } from "../../../lib/core/id";
import { EntityKind, Op } from "../../../lib/core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation, type Snapshot } from "../../../lib/core/pb/todopia/sync/v1/sync_pb";
import { atWallTime, deviceZone, localDay, nowInstant } from "../../../lib/core/time";
import { scheduleOf, setSchedule, type Schedule } from "../../../lib/model/schedule";
import { createTask } from "../../../lib/model/task";
import type { SyncEngine } from "../../../lib/sync";
import type { Stage } from "./stage";

// What the landing's AI block asks for (owner 2026-12-20; `src/landing/assistant.ts`): the visitor reads a request in the chat
// beside the app, and the app changes as an assistant's tools change it (`server/internal/assistants`), task by task. An
// assistant can do everything here: add tasks with a time, move them, take its own changes back. It does not see the events of
// connected calendars, so this demo has none.

/** A task it adds, or one of the demo's it moves: `day` from today, `at` the minute of that day. */
type Change = { title: string; day: number; at: number; min: number; list?: string };

const hm = (h: number, m = 0) => h * 60 + m;

export const ASKS: Record<string, readonly Change[]> = {
  // Four loose ends get a time each; the one put off the longest gets a quiet afternoon.
  head: [
    { title: "Haircut", list: "Health", day: 1, at: hm(17), min: 45 },
    { title: "Present for Anna", list: "Family & friends", day: 2, at: hm(15, 15), min: 75 },
    { title: "Renew the car insurance", list: "Home", day: 3, at: hm(17), min: 45 },
    { title: "Do my taxes", list: "Home", day: 3, at: hm(14), min: 150 },
  ],
  // Tomorrow is free but for the birthday.
  sick: [
    { title: "Walk without my phone", day: 3, at: hm(12, 45), min: 105 },
    { title: "Dentist (finally)", day: 3, at: hm(15), min: 45 },
    { title: "Pizza with old friends", day: 3, at: hm(19), min: 120 },
  ],
  // The evening run stands where the flight is.
  trip: [
    { title: "Check the passports", list: "Home", day: 1, at: hm(17), min: 45 },
    { title: "Pack the bags", list: "Home", day: 2, at: hm(15, 15), min: 75 },
    { title: "Check in online", list: "Home", day: 2, at: hm(18), min: 45 },
    { title: "Run 5 km", day: 3, at: hm(13), min: 60 },
    { title: "Flight to Lisbon", list: "Family & friends", day: 3, at: hm(18, 40), min: 160 },
  ],
};

/** No calendar events (it cannot see them) and no long morning task, half above the window. */
export function assistantSeed(s: Snapshot): void {
  Object.assign(s, { externalEvents: [], tasks: s.tasks.filter((t) => t.title !== "Finish one thing") });
}

/** What was done, as the card says it: "Haircut", "Mon 17:00". */
export interface Did {
  title: string;
  when: string;
}

export function assistantHands(s: Stage, engine: SyncEngine) {
  const zone = deviceZone();
  const today = localDay(nowInstant(), zone);
  /** How to take back what was done, the last first. */
  let back: { id: string; undo: () => Mutation | null }[] = [];

  const cardOf = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-task-id="${id}"]`)].find((e) => e.checkVisibility())?.closest<HTMLElement>(".card");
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

  function one(c: Change): { id: string; run: () => void } {
    const startAt = atWallTime(today.add({ days: c.day }), c.at, zone);
    const schedule: Schedule = { kind: "timed", startAt, endAt: startAt.add({ minutes: c.min }), tz: zone };
    if (c.list) {
      const id = uuidv7();
      const list = [...engine.lists.values()].find((l) => l.name === c.list)!;
      back.unshift({ id, undo: () => create(MutationSchema, { id, entity: EntityKind.TASK, op: Op.PURGE }) });
      return { id, run: () => void write(createTask({ id, listId: list.id, title: c.title, sortKey: "a", schedule })) };
    }
    const task = [...engine.tasks.values()].find((t) => t.title === c.title)!;
    const was = scheduleOf(task);
    back.unshift({ id: task.id, undo: () => setSchedule(engine.tasks.get(task.id)!, was) });
    return { id: task.id, run: () => void write(setSchedule(task, schedule)) };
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
      for (const c of ASKS[ask] ?? []) {
        const { id, run } = one(c);
        // The day it goes to, for a phone's camera and for the eye.
        await moving([id], run);
        const label = cardOf(id)?.querySelector("[aria-label]")?.getAttribute("aria-label")?.split(", ") ?? [];
        did({ title: c.title, when: `${label[1]?.slice(0, 3) ?? ""} ${label[2]?.split("–")[0] ?? ""}`.trim() });
        await s.wait(420);
      }
    },
  };
}
