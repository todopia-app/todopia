import { create } from "@bufbuild/protobuf";
import { AttachmentKind, AttachmentSchema, EntityKind, ListKind, Op, ScheduleKind, TaskSchema, TaskStatus, TemperatureUnit, UploadState, WeatherMode, type List, type Task } from "../../../lib/core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation, type Snapshot } from "../../../lib/core/pb/todopia/sync/v1/sync_pb";
import { uuidv7 } from "../../../lib/core/id";
import type { ImportSource, Run, Summary } from "../../../lib/imports/client";
import type { SyncEngine } from "../../../lib/sync";
import { themeById } from "../../../lib/ui/themes/catalog";
import type { Did } from "./assistant";
import { named, type Stage } from "./stage";

// What each scene does, in the owner's order (2026-12-19). `from`: the calendar's left day, from today, so the same tasks
// are in view on any day of the week. `ready` runs before the scene is shown.

export interface Scene {
  from: number;
  /** The commands that need the server and are offered all the same (a cover's search). */
  offers?: readonly string[];
  weather?: () => unknown;
  /** What the import's endpoints answer (`/api/import/…`); with it the settings can be opened. */
  imports?: (path: string) => Promise<unknown>;
  /** The calendar alone, this many days wide. */
  days?: number;
  /** Beside it, the lists at their narrowest (a wide screen's; a phone's stay in their pane). */
  lists?: boolean;
  seed?(s: Snapshot): void;
  ready?(s: Stage): Promise<void>;
  /** `mod`: the key on the visitor's keyboard. */
  play?(s: Stage, mod: string, engine: SyncEngine): Promise<void>;
  /** In place of `play`: the page asks, the app changes (the AI block). */
  hands?(s: Stage, engine: SyncEngine): Promise<{ ask(ask: string, did: (d: Did) => void): Promise<void>; undo(): Promise<void> }>;
}

export const PICTURE_URL = "https://images.unsplash.com/photo-1653580978823-2f087049fa04?w=1600&h=900&fit=crop&q=80&fm=jpg";

const calendar = () => document.querySelector<HTMLElement>('[aria-label="Calendar"]')!;
const card = (title: string) => () => named("[aria-label]", `${title}, …`, calendar());
const button = (name: string) => () => named("button, [role=button]", name);
/** A task's row in the lists. */
const row = (title: string) => () => named("button, [role=treeitem], [role=button]", `${title}…`);
const item = (name: string) => () => named("[role=menuitem]", name);
const box = (name: string) => () => named('[role=checkbox], input[type="checkbox"]', name);
const dialog = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].find((e) => e.checkVisibility())!;

const taskOf = (s: Snapshot, title: string): Task => {
  const t = s.tasks.find((t) => t.title === title);
  if (!t) throw new Error(`scene: no task ${title}`);
  return t;
};

function scroller(e: Element): HTMLElement {
  for (let p = e.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return document.documentElement;
}

/** Puts `title`'s card at `y` from the top of the window, at once. */
async function bring(s: Stage, title: string, y: number) {
  const c = await s.see(card(title));
  scroller(c).scrollTop += c.getBoundingClientRect().y - y;
  await s.wait(120);
}

/** Every timed task of the day `offset` from today that ends after noon goes: room for what the scene moves there. */
function clearAfternoon(s: Snapshot, offset: number) {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  const noon = day.setHours(12, 0, 0, 0) / 1000;
  const gone = new Set(s.tasks.filter((t) => t.scheduleKind === ScheduleKind.TIMED && Number(t.endAt!.seconds) > noon && Number(t.startAt!.seconds) < noon + 43_200).map((t) => t.id));
  s.tasks = s.tasks.filter((t) => !gone.has(t.id) && !gone.has(t.parentTaskId));
}

/** Rain tomorrow, sun the day after. */
function forecast() {
  const sky = ["partly_cloudy", "rain", "clear", "cloudy", "clear", "partly_cloudy", "clear", "clear", "cloudy", "clear"];
  const highs = [16, 12, 19, 15, 17, 16, 17, 18, 15, 16];
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const at = (day: number, hour: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, hour);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return {
    updated: Math.floor(Date.now() / 1000),
    days: sky.map((sk, d) => ({ date: iso(at(d, 0)), sky: sk, max: highs[d], min: highs[d]! - 6, precip: sk === "rain" ? 8.4 : 0 })),
    hours: sky.flatMap((sk, d) =>
      Array.from({ length: 24 }, (_, h) => {
        const day = h >= 8 && h < 18;
        const temp = highs[d]! - 6 + 3 * (1 + Math.cos((2 * Math.PI * (h - 15)) / 24));
        return { t: at(d, h).getTime() / 1000, sky: day || sk === "rain" ? sk : "clear", temp: Math.round(temp * 10) / 10, day };
      }),
    ),
  };
}

/** The week that comes out of the visitor's old app: taken out of the seed, so what the preview counts is what arrives. */
const backup: { lists: List[]; tasks: Task[] } = { lists: [], tasks: [] };

/**
 * An account with nothing in it yet; a backup holds no covers and no goals, so neither does what comes back. Todoist's
 * files (`done` false) hold no completed task either.
 */
function emptied(s: Snapshot, done: boolean) {
  const inbox = s.lists.filter((l) => l.kind === ListKind.INBOX);
  backup.lists = s.lists.filter((l) => l.kind !== ListKind.INBOX);
  const closed = new Set(done ? [] : s.tasks.filter((t) => t.status === TaskStatus.DONE).map((t) => t.id));
  backup.tasks = s.tasks
    .filter((t) => !closed.has(t.id) && !closed.has(t.parentTaskId))
    .map((t) => create(TaskSchema, { ...t, cover: undefined, goalId: "", goalSortKey: "" }));
  Object.assign(s, { lists: inbox, tasks: [], goals: [], goalCheckins: [], calendarAccounts: [], externalCalendars: [], externalEvents: [] });
}

/** As the server counts (`imports/plan/summary.go`): a subtask is also one of the open or done. */
function summary(): Summary {
  const is = (status: TaskStatus) => backup.tasks.filter((t) => t.status === status).length;
  return {
    rows: backup.tasks.length,
    already_imported: 0,
    watermark: "",
    lists: backup.lists.map((l) => ({ name: l.name, parent: "", merged: false })),
    tags: [],
    tasks: { open: is(TaskStatus.TODO) + is(TaskStatus.BACKLOG), done: is(TaskStatus.DONE), wont_do: 0, notes: 0, subtasks: backup.tasks.filter((t) => t.parentTaskId).length, checklist_items: 0 },
    skips: [],
    changes: [],
    dropped: {},
    unknown_columns: [],
  };
}

const imported = (app: ImportSource): Run => ({ id: uuidv7(), source: `${app}_file`, started_at: new Date().toISOString(), finished_at: new Date().toISOString(), undone_at: null, summary: summary() });

/** The server resets the devices after an import; here the rows come in at once, parents first. */
function arrive(engine: SyncEngine) {
  const row = (id: string, entity: EntityKind, patch: Mutation["patch"]) => create(MutationSchema, { clientMutId: uuidv7(), id, entity, op: Op.CREATE, patch });
  const tasks = [...backup.tasks].sort((a, b) => Number(!!a.parentTaskId) - Number(!!b.parentTaskId));
  engine.mutate([...backup.lists.map((l) => row(l.id, EntityKind.LIST, { case: "list", value: l })), ...tasks.map((t) => row(t.id, EntityKind.TASK, { case: "task", value: t }))]);
}

/** An empty account, the backup `name` dropped on the real import, and the week is there. */
const importing = (app: ImportSource, name: string): Scene => ({
  // Yesterday is all done: only TickTick's file has it.
  from: app === "ticktick" ? -1 : 0,
  offers: ["import.open"],
  seed: (s) => emptied(s, app === "ticktick"),
  async imports(path) {
    if (path.endsWith("/runs")) return { runs: [] };
    await new Promise((done) => setTimeout(done, 420));
    return path.endsWith("/preview") ? summary() : imported(app);
  },
  async ready(s) {
    s.key("k", { mod: true });
    await s.see(() => document.querySelector("[role=dialog] input, [role=combobox]"));
    await s.type("import from", 0);
    await s.see(() => named('[role=option][aria-selected="true"]', "Import from…"));
    s.key("Enter");
    (await s.see(() => named("label", app === "ticktick" ? "TickTick" : "Todoist", dialog()))).click();
    (document.activeElement as HTMLElement | null)?.blur(); // the choice was made by a key: its ring would stay
    await s.see(() => named("button", "Choose file…"));
  },
  async play(s, _mod, engine) {
    s.step(0);
    const zone = (await s.see(() => named("button", "Choose file…"))).getBoundingClientRect();
    const file = new File(["backup"], name);
    s.carry(file.name);
    await s.wait(250);
    s.zoom(zone, 1.6, 520);
    await s.glide(zone.x + zone.width * 0.42, zone.y + zone.height * 0.45, 950);
    s.file("dragover", file);
    await s.wait(420);
    s.file("drop", file);
    s.carry();
    // The preview's own button: the settings' nav has an Import too.
    const go = await s.see(() => named("button", "Choose another file")?.parentElement?.querySelector("button"));
    // The preview whole, the Import under its lines; a phone looks at their beginning.
    const sheet = go.closest("fieldset")!.getBoundingClientRect();
    s.zoom({ x: sheet.x + sheet.width / 2, y: sheet.y + sheet.height / 2 }, 1.6, 340, sheet.x + 165);
    s.step(1);
    await s.wait(1500);
    await s.click(go, { ms: 550 });
    await s.see(() => named("h4", "Imported"));
    await s.wait(750);
    s.step(2);
    s.zoom();
    s.look(430);
    s.key("Escape");
    await s.glide(innerWidth * 0.6, innerHeight + 40, 450);
    arrive(engine);
    await s.wait(1900);
    await s.away(100);
    await s.wait(300);
  },

});

/** The theme the scene puts on: the landing names the season's (`src/landing/season.ts`). */
const SEASONAL = themeById(new URLSearchParams(location.hash.slice(1)).get("to") ?? "") ?? themeById("christmas")!;

export const SCENES = {
  // A task from the list onto tomorrow, stretched; then plans change: ⌥ and a box around the afternoon, all of it to a free day.
  plan: {
    from: 0,
    seed: (s) => clearAfternoon(s, 3),
    async ready(s) {
      await bring(s, "Walk without my phone", 200);
      // A touch screen's rows are taller: the task may stand below the window, or under the landing's "Tap to try" at its foot.
      const foot = innerHeight - (matchMedia("(pointer: coarse)").matches ? 96 : 24);
      const lists = scroller(await s.see(button("Inbox")));
      for (let i = 0; i < 12 && !((row("Start my side project")()?.getBoundingClientRect().bottom ?? Infinity) < foot); i++) {
        lists.scrollTop += 80;
        await s.wait(60);
      }
    },
    async play(s, mod) {
      const title = "Start my side project";
      const a = (await s.see(card("Walk without my phone"))).getBoundingClientRect();
      const dentist = (await s.see(card("Dentist (finally)"))).getBoundingClientRect();
      const from = (await s.see(row(title))).getBoundingClientRect();
      const hour = (dentist.height / 45) * 60;
      s.step(0);
      await s.wait(100);
      await s.glide(from.x + Math.min(90, from.width / 2), from.y + from.height / 2, 550);
      await s.wait(100);
      // Quickly past the calendar's edge, where a held task would turn the days.
      s.down();
      await s.wait(110);
      await s.glide(a.x + a.width * 2.1, dentist.bottom + hour * 1.2, 400);
      await s.glide(a.x + a.width * 0.45, dentist.bottom + hour * 0.32, 600);
      await s.wait(150);
      s.up();
      await s.wait(650);

      s.step(1);
      await s.glide(a.right - 3, a.y - 6, 500);
      s.caps(mod === "⌘" ? "⌥ Option" : "Alt");
      await s.wait(450);
      s.hold({ alt: true });
      s.down();
      const z = (await s.see(card("Pizza with old friends"))).getBoundingClientRect();
      await s.glide(a.x + 12, Math.min(z.y + 40, innerHeight - 90), 850);
      await s.wait(250);
      s.up();
      s.hold({ alt: false });
      await s.wait(350);
      s.caps();
      const b = (await s.see(card("Walk without my phone"))).getBoundingClientRect();
      await s.glide(b.x + b.width * 0.6, b.y + 60, 450);
      await s.wait(80);
      await s.drag(b.x + b.width * 2.65, b.y + 60, 850, 180);
      await s.wait(550);

      // The good part: today's tasks done one after another, each with its sparks.
      s.step(2);
      s.key("Escape");
      const done = ["Lunch outside", "Ask for a raise"].map((t) => box(`Complete ${t}`)()!);
      const first = done[0]!.getBoundingClientRect();
      s.zoom({ x: first.x + 110, y: first.y + 50 }, 2.7, 300);
      for (const [n, e] of done.entries()) {
        // By its corner: the pointer does not cover the sparks.
        await s.click(e, { ms: n ? 400 : 900, dx: first.width - 2, dy: first.height - 1 });
        await s.wait(n ? 1000 : 450);
      }
      s.zoom();
      await s.away(700);
      await s.wait(300);
    },
  },

  // A dinner gets a photo: the picker, a search, a choice, the card.
  covers: {
    from: -1,
    offers: ["task.pickCover", "task.setCover"],
    ready: (s) => bring(s, "Pizza with old friends", 470),
    async play(s) {
      s.step(0);
      await s.wait(100);
      await s.click(await s.see(card("Pizza with old friends")), { dx: 80, dy: 16, ms: 450 });
      await s.click(await s.see(() => named("button", "More actions", dialog())), { ms: 350 });
      await s.click(await s.see(item("Set cover…")), { ms: 300, dx: 50 });
      const photos = (await s.see(() => document.querySelector('[aria-label="Photos"]'))).getBoundingClientRect();
      const editor = dialog().getBoundingClientRect();
      // Both windows, the photos and the task they go on.
      const middle = (Math.min(photos.left, editor.left) + Math.max(photos.right, editor.right)) / 2;
      s.zoom({ x: middle, y: photos.y + photos.height / 2 - 30 }, 1.5, 390, photos.x + photos.width / 2);
      await s.see(() => document.querySelector('[aria-label="Photos"] button'));
      await s.wait(250);
      await s.type("pizza", 80);
      await s.wait(850);
      s.step(1);
      await s.click(await s.see(() => document.querySelectorAll('[aria-label="Photos"] button')[4]), { ms: 450 });
      // The cover comes on top of the task: the camera rises with it.
      s.zoom({ x: middle, y: editor.y + 100 }, 1.5, 400, editor.x + editor.width / 2);
      await s.wait(1300);
      s.step(2);
      s.key("Escape");
      await s.wait(150);
      s.key("Escape");
      s.zoom(card("Pizza with old friends")()!, 1.9);
      await s.away(600);
      await s.wait(900);
      s.zoom();
      await s.wait(1000);
    },
  },

  // Rain tomorrow: the walk goes to the sunny day after.
  weather: {
    from: 0,
    weather: forecast,
    seed: (s) =>
      void Object.assign(s.userSettings[0]!, { weather: WeatherMode.DAY_AND_HOUR, weatherPlace: "Lisbon", weatherLat: 38.72, weatherLon: -9.14, temperatureUnit: TemperatureUnit.CELSIUS }),
    async ready(s) {
      await bring(s, "Walk without my phone", 330);
      await s.see(() => document.querySelector("[data-weather-hour]"));
    },
    async play(s) {
      const days = [...document.querySelectorAll("[data-weather-day]")]
        .filter((e) => e.checkVisibility() && e.getBoundingClientRect().x > 60)
        .map((e) => e.getBoundingClientRect())
        .sort((a, b) => a.x - b.x);
      const walk = (await s.see(card("Walk without my phone"))).getBoundingClientRect();
      s.step(0);
      await s.wait(100);
      s.zoom({ x: (days[1]!.right + days[2]!.right) / 2, y: 0 }, 2.4, 400);
      // The tip on the mark's last pixel, under the degree sign: the arrow hangs beside the number and above its note.
      await s.glide(days[1]!.right - 1, days[1]!.y + 7, 850);
      await s.wait(1250);
      s.step(1);
      await s.glide(days[2]!.right - 1, days[2]!.y + 7, 550);
      await s.wait(1150);
      s.step(2);
      s.zoom();
      await s.glide(walk.x + walk.width * 0.55, walk.y + 40, 700);
      await s.wait(120);
      await s.drag(walk.x + walk.width * 1.6, walk.y + 160, 800);
      await s.away(600);
      await s.wait(900);
    },
  },

  // A goal's whole page: 18 logged with L, the milestone, a step done.
  goals: {
    from: -1,
    async play(s) {
      s.step(0);
      await s.wait(50);
      await s.click(await s.see(() => named("button, [role=button], a", "Read 24 books…")), { ms: 500 });
      await s.see(() => document.querySelector('[aria-labelledby="goal-page-title"]'));
      s.look(300);
      await s.wait(700);
      s.look(620);
      await s.press("l", ["L"], {}, 300, 400);
      const field = await s.see(() => document.querySelector<HTMLInputElement>("[role=dialog] input"));
      (field as HTMLInputElement).select();
      s.zoom(field, 1.9);
      await s.type("18", 150);
      await s.wait(500);
      s.step(1);
      s.zoom();
      await s.press("Enter", ["Enter"], {}, 500, 350);
      await s.wait(2400);
      // The celebration closes by itself a little later; a press closes it now.
      named("[role=status]", "Celebration…")?.click();
      await s.wait(600);
      s.step(2);
      s.look(300);
      await s.click(await s.see(() => named('input[type="checkbox"]', 'Complete Finish "Deep Work"…', document.querySelector('[aria-labelledby="goal-page-title"]')!)), { ms: 650 });
      await s.wait(400);
      await s.away(600);
      await s.wait(500);
    },
  },

  // A task's page: headings that fold, a table, a picture made larger, subtasks.
  tasks: {
    from: -1,
    seed(s) {
      const trip = taskOf(s, "Book flights to Lisbon");
      const id = uuidv7();
      trip.title = "Trip to Lisbon";
      trip.descriptionMd = [
        "# The plan",
        "Four days by the ocean. Land on **Friday at 18:40**.",
        "# Budget",
        "| What | Cost |\n| --- | --- |\n| Flights | $180 |\n| Hotel | $320 |\n| Food | $140 |",
        "# Where we stay",
        `![Alfama](att:${id}?w=40)`,
      ].join("\n\n");
      const { workspaceId, createdAt, updatedAt, listId } = trip;
      s.attachments.push(
        create(AttachmentSchema, { id, workspaceId, taskId: trip.id, kind: AttachmentKind.IMAGE, name: "Alfama.jpg", mime: "image/jpeg", sizeBytes: 1n, previewMime: "image/jpeg", previewBytes: 1n, width: 1600, height: 900, uploadState: UploadState.READY, referenced: true, createdAt, updatedAt }),
      );
      (["Compare flights", "Book the hotel", "Pack light"] as const).forEach((title, i) =>
        s.tasks.push(
          create(TaskSchema, { id: uuidv7(), workspaceId, listId, parentTaskId: trip.id, title, scheduleKind: ScheduleKind.NONE, sortKey: `a${i}`, createdAt, updatedAt, ...(i === 0 ? { status: TaskStatus.DONE, completedAt: createdAt! } : { status: TaskStatus.TODO }) }),
        ),
      );
    },
    async ready(s) {
      await s.click(await s.see(() => named("button, [role=treeitem], [role=button]", "Trip to Lisbon…")), { ms: 1 });
      // Not by the pointer: a touch screen's taller editor has the button below the window.
      (await s.see(() => named("button", "Expand", dialog()))).click();
      await s.see(() => document.querySelector(".att-image img[src]"));
      await s.glide(innerWidth * 0.6, innerHeight + 40, 1);
      await s.wait(400);
    },
    async play(s) {
      const page = scroller(await s.see(() => named("[role=dialog] h1", "Budget…")));
      s.look(540);
      s.step(0);
      await s.wait(700);
      await s.scroll(page, 330, 700);
      s.step(1);
      const picture = document.querySelector(".att-image")!;
      const column = picture.parentElement!.clientWidth;
      await s.click(picture, { ms: 600 });
      await s.wait(200);
      const edge = (await s.see(() => document.querySelector(".att-handle-right"))).getBoundingClientRect();
      await s.glide(edge.x + edge.width / 2, edge.y + edge.height / 2, 350);
      await s.wait(100);
      await s.drag(edge.x + column * 0.6, edge.y + edge.height / 2, 900, 150);
      await s.wait(450);
      s.step(2);
      await s.scroll(page, 900, 600);
      const hotel = await s.see(() => named('input[type="checkbox"]', "Complete Book the hotel", dialog()));
      const at = hotel.getBoundingClientRect();
      s.zoom({ x: at.x + 250, y: at.y + 20 }, 1.8, 520);
      await s.click(hotel, { ms: 700 });
      await s.wait(400);
      await s.click(await s.see(() => named("input", "Add subtask", dialog())), { ms: 350, dx: 40 });
      await s.type("Day trip to Sintra", 45);
      s.key("Enter");
      await s.wait(700);
      s.zoom();
      await s.away(600);
      await s.wait(800);
    },
  },

  // ⌘K and the whole app has a new look within three seconds; then a day picked by its date,
  // deleted, and back.
  shortcuts: {
    from: -1,
    ready: (s) => bring(s, "Lunch outside", 330),
    async play(s, mod) {
      s.step(0);
      s.look(600);
      await s.wait(100);
      await s.press("k", [mod, "K"], { mod: true }, 300, 350);
      const query = (await s.see(() => document.querySelector("[role=dialog] input, [role=combobox]"))).getBoundingClientRect();
      s.zoom({ x: 600, y: query.y + 90 }, 1.7, 540);
      // A short name is typed slower: the scene keeps its length.
      const { title } = SEASONAL;
      await s.type(title.toLowerCase(), Math.min(120, 585 / title.length));
      await s.see(() => named('[role=option][aria-selected="true"]', `Theme: ${title}…`));
      await s.wait(150);
      s.caps("Enter");
      await s.wait(300);
      // Out as the theme changes: all of the app turns at once.
      s.zoom();
      await s.press("Enter", ["Enter"], {}, 600, 120);
      await s.wait(900);
      s.step(1);
      s.look();
      const today = new Date();
      const names = [...document.querySelectorAll<HTMLElement>('button[aria-label^="Select tasks on "]')].filter((e) => e.getAttribute("aria-label")!.includes(` ${today.getDate()} `));
      await s.click(names.find((e) => e.checkVisibility())!, { ms: 600, dx: 22 });
      await s.wait(300);
      await s.press("Backspace", ["Delete"], {}, 1000, 450);
      s.step(2);
      await s.press("z", [mod, "Z"], { mod: true }, 1300, 450);
      await s.away(500);
      await s.wait(500);
    },
  },

  // The calendars' window: each one on and off.
  google: {
    from: -1,
    ready: (s) => bring(s, "Ask for a raise", 300),
    async play(s) {
      s.step(0);
      await s.wait(100);
      await s.click(await s.see(button("Calendars")), { ms: 650 });
      await s.wait(250);
      await s.click(await s.see(box("Meetings")), { ms: 400 });
      await s.wait(700);
      s.step(1);
      for (const name of ["Family", "Birthdays", "Football"]) {
        await s.click(await s.see(box(name)), { ms: 300 });
        await s.wait(400);
      }
      await s.wait(300);
      s.step(2);
      await s.click(await s.see(box("Football")), { ms: 80 });
      await s.wait(600);
      s.key("Escape");
      await s.away(700);
      await s.wait(1000);
    },
  },

  // The AI block's (owner 2026-12-20): an empty week and the lists at their narrowest, every task and list the assistant's, so what
  // it adds shows at once. The three days from tomorrow, from ten in the morning.
  assistant: {
    from: 1,
    days: 3,
    lists: true,
    seed: (s) => void Object.assign(s, { lists: s.lists.filter((l) => l.kind === ListKind.INBOX), tasks: [], goals: [], goalCheckins: [], calendarAccounts: [], externalCalendars: [], externalEvents: [] }),
    async ready(s) {
      // `stage.css`, now that a phone's calendar is open.
      document.documentElement.dataset.alone = "";
      const ten = await s.see(() => [...document.querySelectorAll<HTMLElement>(".hour")].find((h) => h.style.getPropertyValue("--hour") === "10"));
      const top = (await s.see(() => document.querySelector(".ribbon .lanes"))).getBoundingClientRect().bottom;
      scroller(ten).scrollTop += ten.getBoundingClientRect().y - top - 6;
      await s.wait(120);
    },
    // Its own chunk: the hero's demo never needs it.
    hands: async (s, engine) => (await import("./assistant")).assistantHands(s, engine),
  },

  ticktick: importing("ticktick", "TickTick-backup.csv"),
  todoist: importing("todoist", "Todoist_backup.zip"),
} satisfies Record<string, Scene> as Record<string, Scene>;
