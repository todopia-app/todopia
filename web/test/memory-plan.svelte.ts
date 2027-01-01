import type { AreaId, Day, PlanEvent, Task } from "../src/lib/life/domain/types";
import { noteOf } from "../src/lib/life/domain/jots";
import type { NewEvent, Plan, PlanGoal, PlanList, PlanNote, TodayTask } from "../src/lib/life/plan";

/** A `Plan` in memory: what todopia's tasks are to the life pages, without an engine. */
const step = (id: string, t: string, on?: string) => ({ id, t, c: "", ...(on !== undefined && { on }) });
/** Aria's goals: two by steps, three by a number, one of them without a life area. */
export const SAMPLE_GOALS: readonly PlanGoal[] = [
  { id: "studio", title: "Open my own studio", why: "A door with my name on it.", area: "work", share: 0.4, by: "2027-09-01", steps: { open: [step("spaces", "View five spaces", "Tue, Jan 5, 11:00"), step("lease", "Sign the lease"), step("party", "Throw a party")], done: [{ ...step("deposit", "Save the deposit"), done: true }, { ...step("place", "Pick the neighbourhood"), done: true }] } },
  { id: "swim", title: "Swim 100 km", why: "One lap at a time, all year.", area: "body", share: 0.38, by: "2027-12-01", number: { at: "38", of: "100 km" } },
  { id: "songs", title: "Play ten songs by heart", why: "", share: 0.4, number: { at: "4", of: "10 songs" } },
  { id: "savings", title: "Six weeks of breathing room", why: "So a slow month is only a slow month.", area: "money", share: 0.63, number: { at: "$2,650", of: "$4,200" } },
  { id: "dinners", title: "Host a dinner every month", why: "", area: "social", share: 0.25, steps: { open: [step("soup", "January: soup night")], done: [{ ...step("chairs", "Buy eight chairs"), done: true }] } },
];

const NOTES_LIST: PlanList = { id: "list-notes", name: "Notes", c: "#5b7fb4" };
const TRAVEL: PlanList = { id: "list-travel", name: "Travel", c: "#2b9482" };
const note = (id: string, title: string, text: string, over: Partial<PlanNote> = {}): PlanNote => ({ id, title, text, list: NOTES_LIST, pinned: false, at: 0, ...over });
/** Aria's notes: two of five pinned, one in a list of her own. */
export const SAMPLE_NOTES: readonly PlanNote[] = [
  note("wishes", "Studio wish list", "- North light\n- A sink big enough for brushes\n- Neighbours who like music\n- Under 40 minutes by bike", { pinned: true }),
  note("dinner", "Dinner that always works", "Roast tomatoes, white beans, a lot of olive oil. Bread. **Do not skip the lemon.**", { pinned: true }),
  note("songs", "Songs to learn", "1. Blackbird\n2. Dust in the Wind\n3. The one Theo hums"),
  note("mum", "Things Mum said", "You can start again at four in the afternoon. The day does not mind."),
  note("kyoto", "Kyoto shortlist", "- Philosopher’s Path before eight\n- Nishiki Market, hungry\n- One night in a ryokan", { list: TRAVEL }),
];

export class MemoryPlan implements Plan {
  events = $state.raw<readonly PlanEvent[]>([]);
  later = $state.raw<readonly Task[]>([]);
  done = $state.raw<Readonly<Record<Day, number>>>({});
  /** The ids that were opened in todopia's editor. */
  readonly opened: string[] = [];
  taskHours = 1;
  readonly #today: Day;
  #count = 0;
  /** The finished ones, the last one first. */
  #ticked = $state.raw<readonly string[]>([]);

  constructor(today: Day, o: { events?: readonly PlanEvent[]; three?: readonly Omit<TodayTask, "c">[]; later?: readonly Omit<Task, "c">[]; goals?: readonly PlanGoal[]; notes?: readonly PlanNote[] } = {}) {
    this.#today = today;
    this.notes = o.notes ?? [];
    this.goals = o.goals ?? [];
    const c = "#5b7fb4";
    this.events = [...(o.three ?? []).map(({ id, t, done, s }): PlanEvent => ({ id, title: t, date: today, c, ...(s === undefined ? { allDay: true } : { s, e: s + 1 }), ...(done && { done }) })), ...(o.events ?? [])];
    this.later = (o.later ?? []).map((task) => ({ c, ...task }));
  }

  on(day: Day): readonly PlanEvent[] {
    const start = (event: PlanEvent) => (event.allDay ? -1 : (event.s ?? 0));
    return this.events.filter((event) => event.date === day).sort((a, b) => start(a) - start(b));
  }
  get #tasks(): TodayTask[] {
    return this.on(this.#today)
      .filter((event) => !event.external)
      .map(({ id, title, c, done, s }) => ({ id, t: title, c, ...(done && { done }), ...(s !== undefined && { s }) }));
  }
  get #unfinished(): TodayTask[] {
    return this.#tasks.filter((task) => !task.done);
  }
  get three(): readonly TodayTask[] {
    return this.#unfinished.slice(0, 3);
  }
  get more(): number {
    return Math.max(0, this.#unfinished.length - 3);
  }
  get finished(): readonly TodayTask[] {
    const place = ({ id }: TodayTask) => (this.#ticked.includes(id) ? this.#ticked.indexOf(id) : Infinity);
    return this.#tasks.filter((task) => task.done).sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
  }
  #newId = () => `new-${++this.#count}`;
  #change(id: string, patch: Partial<PlanEvent>): void {
    this.events = this.events.map((event) => (event.id === id ? { ...event, ...patch } : event));
  }

  addToday(title: string): void {
    if (this.#unfinished.length >= 3) return this.addLater(title);
    this.events = [...this.events, { id: this.#newId(), title, date: this.#today, allDay: true, c: "#5b7fb4" }];
  }
  addLater(title: string): void {
    this.later = [...this.later, { id: this.#newId(), t: title, c: "#5b7fb4" }];
  }
  addEvent({ title, date, s, e }: NewEvent): void {
    this.events = [...this.events, { id: this.#newId(), title, date, c: "#5b7fb4", ...(s === undefined ? { allDay: true } : { s, e: e ?? s + 1 }) }];
  }
  toggle(id: string): void {
    this.#ticked = [id, ...this.#ticked.filter((one) => one !== id)];
    if (this.later.some((task) => task.id === id)) this.later = this.later.filter((task) => task.id !== id);
    else this.#change(id, { done: !this.events.find((event) => event.id === id)?.done });
  }
  rename(id: string, title: string): void {
    this.#change(id, { title });
  }
  move(id: string, to: "today" | "later"): void {
    const event = this.events.find((one) => one.id === id);
    const task = this.later.find((one) => one.id === id);
    if (to === "later" && event) {
      this.events = this.events.filter((one) => one !== event);
      this.later = [{ id, t: event.title, c: event.c }, ...this.later];
    } else if (to === "today" && task) {
      this.later = this.later.filter((one) => one !== task);
      this.events = [...this.events, { id, title: task.t, date: this.#today, allDay: true, c: task.c }];
    }
  }
  reschedule(id: string, s: number, e: number): void {
    const task = this.later.find((one) => one.id === id);
    if (!task) return this.#change(id, { s, e });
    this.later = this.later.filter((one) => one !== task);
    this.events = [...this.events, { id, title: task.t, date: this.#today, c: task.c, s, e }];
  }
  canPlace(): boolean {
    return true;
  }
  place(id: string, to: number): void {
    const event = this.events.find((one) => one.id === id);
    if (!event) return;
    const above = this.#unfinished.filter((one) => one.id !== id)[to - 1];
    const others = this.events.filter((one) => one !== event);
    const at = above ? others.findIndex((one) => one.id === above.id) + 1 : 0;
    this.events = [...others.slice(0, at), event, ...others.slice(at)];
  }
  remove(id: string): void {
    this.events = this.events.filter((event) => event.id !== id);
    this.later = this.later.filter((task) => task.id !== id);
  }
  goals = $state.raw<readonly PlanGoal[]>([]);
  openGoal(id: string): void {
    this.opened.push(id);
  }
  newGoal(area?: AreaId): void {
    this.opened.push(area === undefined ? "new-goal" : `new-goal:${area}`);
  }
  editGoal(id: string): void {
    this.opened.push(`edit:${id}`);
  }
  removeGoal(id: string): void {
    this.goals = this.goals.filter((goal) => goal.id !== id);
  }
  addStep(goal: string, title: string): void {
    this.goals = this.goals.map((one) => (one.id === goal && one.steps ? { ...one, steps: { ...one.steps, open: [...one.steps.open, { id: title, t: title, c: "" }] } } : one));
  }
  press(goal: string, by: 1 | -1): void {
    this.opened.push(`press:${goal}:${by}`);
  }
  notes = $state.raw<readonly PlanNote[]>([]);
  get noteLists(): readonly PlanList[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew by each read
    return [...new Map(this.notes.map(({ list }) => [list.id, list])).values()];
  }
  newNote(list?: string): void {
    this.opened.push(list === undefined ? "new-note" : `new-note:${list}`);
  }
  addNote(text: string): void {
    const written = noteOf(text);
    this.notes = [note(this.#newId(), written.title, written.text ?? ""), ...this.notes];
  }
  openNote(id: string): void {
    this.opened.push(id);
  }
  pinNote(id: string): void {
    this.notes = this.notes.map((one) => (one.id === id ? { ...one, pinned: !one.pinned } : one));
  }
  open(id: string): void {
    this.opened.push(id);
  }
}
