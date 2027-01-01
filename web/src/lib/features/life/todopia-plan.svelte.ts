import { ScheduleKind, TaskStatus, type Task as TodopiaTask } from "../../core/pb/todopia/sync/v1/entities_pb";
import { dateOfEpochDay, deviceZone, epochDayOfIso, isoOfEpochDay, localDay, epochDayOf, nowInstant, wallClock } from "../../core/time";
import type { Commands } from "../../commands";
import type { Day, PlanEvent, Task } from "../../life/domain/types";
import { isLifeArea } from "../../life/pages";
import { noteOf } from "../../life/domain/jots";
import type { GoalStep, NewEvent, Plan, PlanGoal, PlanList, PlanNote, TodayTask } from "../../life/plan";
import { calendarSeries, dayItems, headerOrder, occurrenceItems, parseItemKey, type GridItem, type HeaderItem } from "../../model/calendar";
import { eventItems, eventLook } from "../../model/external-calendars";
import { AREA_HUES, goalProgress, goalsInOrder, isBySteps, latestValue } from "../../model/goal";
import { openSteps } from "../../model/goal-edit";
import { formatFull } from "../../model/goal-math";
import { hueOf } from "../../model/list";
import { listTitle } from "../../model/list-name";
import { changedMs, notesInOrder } from "../../model/notes";
import { listTreeOrder } from "../../model/sidebar";
import { slotSchedule, type Schedule } from "../../model/schedule";
import { completedMs, inboxId, openTasks } from "../../model/tasks";
import { regionalLocale } from "../../core/i18n";
import { plainTitle } from "../../core/title-links";
import { stepDate } from "../../model/step-date";
import { uuidv7 } from "../../core/id";
import type { SyncEngine } from "../../sync";

// The tasks of todopia for the life pages (`life/plan.ts`): every read comes from the calendar's own model, every change is
// the command the calendar runs, so undo, sounds, repeats and reminders are the same.

const THREE = 3;
/** The Inbox may hold hundreds; the card is for what one may take up today. */
const LATER_SHOWN = 30;
const DAYS_COUNTED = 7;
const MINUTES = 60;

const inkOf = (hue: string): string => `var(--pop-${hue}-ink)`;

/** Minutes: a shorter task would be too low to read or to hold. */
const SHOWN_AT_LEAST = 15;

export interface PlanOptions {
  engine: SyncEngine;
  commands: Commands;
  /** The day the pages show; it moves at midnight. */
  today: () => Day;
  /** The person's default length of a task with a time. */
  taskMinutes: () => number;
}

/** Create it inside an effect root: its lists are derived once and shared by every page. */
export function todopiaPlan({ engine, commands, today, taskMinutes }: PlanOptions): Plan {
  const zone = deviceZone();
  const series = $derived(calendarSeries(engine.repeatingTasks()));
  const todayIn = (tz: string) => wallClock(Date.now(), tz).day;

  const colourOf = (task: TodopiaTask): string => inkOf(hueOf(engine.lists.get(task.listId)?.color ?? ""));

  function taskItem(item: GridItem | HeaderItem, day: Day): PlanEvent | undefined {
    const task = engine.tasks.get(item.task);
    if (!task || item.wontDo || task.status === TaskStatus.NOTE) return undefined;
    return { id: item.id, date: day, title: task.title, c: colourOf(task), done: item.done, ...(item.occ !== undefined && { repeats: true }) };
  }
  function calendarItem(item: GridItem | HeaderItem, day: Day): PlanEvent | undefined {
    const event = engine.externalEvent(item.task);
    const calendar = event && engine.externalCalendar(event.calendarId);
    if (!event || !calendar) return undefined;
    const { hue, title } = eventLook(event, calendar);
    return { id: item.id, date: day, title, c: inkOf(hue), external: true };
  }

  /** How long today's tasks are really: a short one is drawn longer than it is, and is moved as it is. */
  const lengths = new Map<string, number>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- read by a gesture only
  /** Today's whole days that begin today: the calendar orders those by hand; what began before stands above them. */
  const placeable = new Set<string>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- read by a gesture only

  /** Whole days first, in the calendar's order, then by the clock. */
  function read(day: Day): PlanEvent[] {
    const epoch = epochDayOfIso(day);
    if (epoch === undefined) return [];
    const own = dayItems(engine, epoch, zone);
    const virtual = occurrenceItems(series, epoch, zone, todayIn);
    const outside = eventItems(engine, epoch, zone);
    const events: PlanEvent[] = [];
    if (day === today()) {
      lengths.clear();
      placeable.clear();
    }
    const push = (event: PlanEvent | undefined, hours: Partial<PlanEvent>) => event && events.push({ ...event, ...hours });
    for (const item of [...own.header, ...virtual.header].sort(headerOrder)) {
      if (day === today() && item.from === epoch) placeable.add(item.id);
      push(taskItem(item, day), { allDay: true });
    }
    for (const item of outside.header) push(calendarItem(item, day), { allDay: true });
    const timed = [...own.grid, ...virtual.grid].map((item) => ({ item, event: taskItem(item, day) })).concat(outside.grid.map((item) => ({ item, event: calendarItem(item, day) })));
    timed.sort((a, b) => a.item.startMin - b.item.startMin || a.item.endMin - b.item.endMin);
    for (const { item, event } of timed) {
      if (day === today()) lengths.set(item.id, item.endMin - item.startMin);
      push(event, { s: item.startMin / MINUTES, e: Math.max(item.startMin + SHOWN_AT_LEAST, item.endMin) / MINUTES });
    }
    return events;
  }

  const eventsToday = $derived(read(today()));
  /** Today's tasks: whole days first, so that what one took on without an hour stands before the appointments. */
  const tasksToday = $derived(eventsToday.filter((event) => !event.external).map(({ id, title, done, c, s }): TodayTask => ({ id, t: title, c, ...(done && { done }), ...(s !== undefined && { s }) })));
  const unfinished = $derived(tasksToday.filter((task) => !task.done));
  /** The finished ones in the order this device saw them: when it was the server says a moment later (`completedMs`). */
  let seen: readonly string[] = [];
  const finished = $derived.by(() => {
    const ticked = tasksToday.filter((task) => task.done);
    const ids = ticked.map(({ id }) => id);
    seen = [...seen.filter((id) => ids.includes(id)), ...ids.filter((id) => !seen.includes(id))];
    return ticked
      .map((task) => ({ task, at: completedMs(engine.tasks.get(parseItemKey(task.id).task)!), nth: seen.indexOf(task.id) }))
      .sort((a, b) => (a.at === b.at ? b.nth - a.nth : b.at - a.at))
      .map(({ task }) => task);
  });
  /** The first open step of each goal (ADR 0100): five steps of one goal would fill the card. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew by each derivation, never changed
  const nextSteps = $derived(new Map(goalsInOrder(engine).map((goal) => [goal.id, openSteps(engine.stepsOf(goal.id), goal.id, zone)[0]?.id])));
  const isNextStep = (task: TodopiaTask): boolean => !nextSteps.has(task.goalId) || nextSteps.get(task.goalId) === task.id;
  const later = $derived.by((): Task[] => {
    const inbox = inboxId(engine);
    if (inbox === undefined) return [];
    return openTasks(engine, inbox)
      .filter((task) => task.scheduleKind === ScheduleKind.NONE && task.status === TaskStatus.TODO && isNextStep(task))
      .slice(0, LATER_SHOWN)
      .map((task) => ({ id: task.id, t: task.title, c: colourOf(task) }));
  });
  const done = $derived.by((): Record<Day, number> => {
    const last = epochDayOfIso(today()) ?? 0;
    const from = dateOfEpochDay(last - DAYS_COUNTED + 1).toZonedDateTime(zone).epochMilliseconds;
    const counts: Record<Day, number> = {};
    for (const task of engine.tasks.values()) {
      if (task.status !== TaskStatus.DONE || task.deletedAt !== undefined) continue;
      const at = completedMs(task);
      if (at < from) continue;
      // Ticked a moment ago: the server has not said when yet (`completedMs`).
      const day = at === Infinity ? today() : isoOfEpochDay(wallClock(at, zone).day);
      counts[day] = (counts[day] ?? 0) + 1;
    }
    return counts;
  });

  const stepOf = (task: TodopiaTask): GoalStep => {
    const on = stepDate(task, epochDayOfIso(today()) ?? 0, zone);
    return { id: task.id, t: task.title, c: colourOf(task), done: task.status === TaskStatus.DONE, ...(on !== undefined && { on }) };
  };
  const goals = $derived(
    goalsInOrder(engine).map((goal): PlanGoal => {
      const { current, progress } = goalProgress(engine, goal);
      const tasks = engine.stepsOf(goal.id);
      const shared = {
        id: goal.id,
        title: goal.title,
        why: goal.why,
        share: progress,
        ...(isLifeArea(goal.area) && { area: goal.area }),
        ...((!isLifeArea(goal.area) || AREA_HUES[goal.area] !== goal.color) && { c: inkOf(hueOf(goal.color)) }),
        ...(goal.deadline && { by: goal.deadline }),
      };
      if (!isBySteps(goal)) {
        const moved = latestValue(engine, goal.id) === undefined ? undefined : engine.checkinsOf(goal.id).reduce((last, { date }) => (date > last ? date : last), "");
        const unit = goal.unit ? ` ${goal.unit}` : "";
        return { ...shared, ...(moved && { moved }), number: { at: formatFull(current, goal.prefix, regionalLocale()), of: `${formatFull(goal.targetValue, goal.prefix, regionalLocale())}${unit}` } };
      }
      const done = tasks.filter((task) => task.status === TaskStatus.DONE).sort((a, b) => completedMs(b) - completedMs(a) || (a.id < b.id ? 1 : -1));
      const last = done[0] && completedMs(done[0]);
      const moved = last === undefined ? undefined : last === Infinity ? today() : isoOfEpochDay(wallClock(last, zone).day);
      return { ...shared, ...(moved && { moved }), steps: { open: openSteps(tasks.filter((task) => task.status !== TaskStatus.NOTE), goal.id, zone).map(stepOf), done: done.map(stepOf) } };
    }),
  );

  const noteIn = (task: TodopiaTask): PlanNote => {
    const list = engine.lists.get(task.listId)!;
    return {
      id: task.id,
      title: plainTitle(task.title),
      text: task.descriptionMd,
      list: { id: list.id, name: listTitle(list), c: colourOf(task) },
      pinned: task.pinned,
      at: changedMs(task),
    };
  };
  const notes = $derived(notesInOrder(engine).map(noteIn));
  const noteLists = $derived.by((): PlanList[] => {
    const used = new Map(notes.map(({ list }) => [list.id, list])); // eslint-disable-line svelte/prefer-svelte-reactivity -- made anew by each derivation, never changed
    return listTreeOrder(engine, inboxId(engine)).flatMap((id) => used.get(id) ?? []);
  });

  /** What is written here is the Inbox's, whatever list the sidebar added to last. */
  const inInbox = (): { listId?: string } => {
    const listId = inboxId(engine);
    return listId === undefined ? {} : { listId };
  };
  const allDay = (day: Day): Schedule => ({ kind: "allDay", start: day, end: day });
  const hoursOn = (day: Day, s: number, e: number, atLeast = SHOWN_AT_LEAST): Schedule =>
    slotSchedule(dateOfEpochDay(epochDayOfIso(day) ?? epochDayOf(localDay(nowInstant(), zone))), Math.round(s * MINUTES), Math.max(atLeast, Math.round((e - s) * MINUTES)), zone);
  const subjectOf = (id: string) => {
    const { task, occ } = parseItemKey(id);
    return occ === undefined ? { id: task } : { id: task, occurrence: occ };
  };

  return {
    on: (day) => (day === today() ? eventsToday : read(day)),
    get three() {
      return unfinished.slice(0, THREE);
    },
    get more() {
      return Math.max(0, unfinished.length - THREE);
    },
    get finished() {
      return finished;
    },
    get later() {
      return later;
    },
    get done() {
      return done;
    },
    addToday(title) {
      commands.run("task.create", { ...inInbox(), title, ...(unfinished.length < THREE && { schedule: allDay(today()) }) });
    },
    addLater: (title) => void commands.run("task.create", { ...inInbox(), title }),
    addEvent: ({ title, date, s, e }: NewEvent) =>
      void commands.run("task.create", { ...inInbox(), title, schedule: s === undefined ? allDay(date) : hoursOn(date, s, e ?? s + 1) }),
    toggle(id) {
      commands.run("task.toggleDone", subjectOf(id));
      // Seen now, also when nothing shows the finished ones: the next one comes after it.
      void finished;
    },
    rename: (id, title) => void commands.run("task.rename", { id: parseItemKey(id).task, title }),
    move: (id, to) =>
      void commands.run("task.setSchedule", { ...subjectOf(id), schedule: to === "today" ? allDay(today()) : { kind: "none" }, session: uuidv7() }),
    get taskHours() {
      return taskMinutes() / MINUTES;
    },
    reschedule(id, s, e) {
      const length = lengths.get(id);
      const isShort = length !== undefined && length < SHOWN_AT_LEAST && Math.round((e - s) * MINUTES) === SHOWN_AT_LEAST;
      // One that had no time is not drawn yet: it lasts as long as it is told.
      const schedule = isShort ? hoursOn(today(), s, s + length / MINUTES, 1) : hoursOn(today(), s, e, length === undefined ? 1 : SHOWN_AT_LEAST);
      commands.run("task.setSchedule", { ...subjectOf(id), schedule, session: uuidv7() });
    },
    canPlace: (id, to) => placeable.has(id) && (!unfinished[to] || placeable.has(unfinished[to].id)),
    place(id, to) {
      // The three follow the calendar's own order: whole days by hand, hours by the clock. There the finished ones stand
      // between the others, so a place is told by the unfinished task above it.
      const above = unfinished.filter((task) => task.id !== id)[to - 1];
      const day = epochDayOfIso(today());
      if (day === undefined || !placeable.has(id) || above?.s !== undefined) return;
      const after = above && placeable.has(above.id) ? parseItemKey(above.id).task : null;
      commands.run("task.headerMove", { id: parseItemKey(id).task, day, after, session: uuidv7() });
    },
    get goals() {
      return goals;
    },
    openGoal: (id) => void commands.run("goal.open", { id }),
    newGoal: (area) => void commands.run("goal.new", area && { area }),
    editGoal: (id) => void commands.run("goal.editDialog", { id }),
    removeGoal: (id) => void commands.run("goal.delete", { id }),
    addStep: (goalId, title) => void commands.run("task.create", { ...inInbox(), title, goalId }),
    press: (goalId, by) => void commands.run("goal.press", { goalId, by }),
    get notes() {
      return notes;
    },
    get noteLists() {
      return noteLists;
    },
    newNote: (listId) => void commands.run("note.new", { stay: true, ...(listId !== undefined && { listId }) }),
    addNote: (text) => void commands.run("note.create", noteOf(text)),
    openNote: (id) => void commands.run("task.open", { id, mode: "full" }),
    pinNote: (id) => void commands.run("note.togglePin", { id }),
    remove: (id) => void commands.run("task.delete", subjectOf(id)),
    open(id) {
      if (engine.externalEvent(id)) return;
      commands.run("task.open", { ...subjectOf(id), mode: "full" });
    },
  };
}
