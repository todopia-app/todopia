import { dayOf } from "../../../lib/life/domain/dates";
import type { SampleTexts } from "../../../lib/life/words/en/sample";
import { NO_PLAN, type Plan, type TodayTask } from "../../../lib/life/plan";

const COLOUR = "#5b7fb4";
type Row = TodayTask & { e?: number };

/** Aria's tasks of one day, in memory: what a visitor who takes the demo can tick, add, rename and put off. */
export function dayPlan(now: Date, { tasks, events }: SampleTexts): Plan & { begin(): void; evening(): void } {
  const today = dayOf(now);
  const morning = (): Row[] => [
    ...tasks.map((t): Row => ({ id: t, t, c: COLOUR })),
    { id: "shoot", t: events.shoot, c: COLOUR, s: 11, e: 13 },
    { id: "print", t: events.print, c: COLOUR, s: 16.5, e: 17 },
    { id: "dinner", t: events.dinner, c: COLOUR, s: 19, e: 21 },
  ];
  let rows = $state.raw(morning());
  let later = $state.raw<readonly TodayTask[]>([events.groceries, events.coffee, events.pottery].map((t) => ({ id: t, t, c: COLOUR })));
  let made = 0;
  const change = (id: string, patch: Partial<Row>) => void (rows = rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const open = $derived(rows.filter((row) => !row.done));
  const finished = $derived(rows.filter((row) => row.done));
  const fresh = (t: string): Row => ({ id: `made-${++made}`, t, c: COLOUR });
  return {
    ...NO_PLAN,
    on: (day) => (day === today ? rows.map((row) => ({ id: row.id, date: today, title: row.t, c: row.c, ...(row.s === undefined ? { allDay: true } : { s: row.s, e: row.e ?? row.s + 1 }), ...(row.done && { done: true }) })) : []),
    get three() {
      return open.slice(0, 3);
    },
    get more() {
      return Math.max(0, open.length - 3);
    },
    get finished() {
      return finished;
    },
    get later() {
      return later;
    },
    addToday: (t) => void (rows = [...rows, fresh(t)]),
    addLater: (t) => void (later = [...later, fresh(t)]),
    toggle(id) {
      if (later.some((task) => task.id === id)) later = later.filter((task) => task.id !== id);
      else change(id, { done: !rows.find((row) => row.id === id)?.done });
    },
    rename: (id, t) => change(id, { t }),
    remove(id) {
      rows = rows.filter((row) => row.id !== id);
      later = later.filter((task) => task.id !== id);
    },
    move(id, to) {
      const row = [...rows, ...later].find((one) => one.id === id);
      if (!row) return;
      rows = rows.filter((one) => one !== row);
      later = later.filter((one) => one !== row);
      if (to === "later") later = [{ id, t: row.t, c: row.c }, ...later];
      else rows = [...rows, { id, t: row.t, c: row.c }];
    },
    begin: () => void (rows = morning()),
    evening: () => void (rows = rows.map((row) => (row.id === "shoot" || row.id === "print" ? { ...row, done: true } : row))),
  };
}
