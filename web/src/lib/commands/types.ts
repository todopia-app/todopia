import type { AuthClient, AuthErrorCode, ProviderName } from "../auth";
import type { LangChoice } from "../core/i18n";
import type { TaskCover } from "../core/pb/todopia/sync/v1/entities_pb";
import type { Account } from "../model/account.svelte";
import type { CalendarViewKind, CalendarViewState } from "../model/calendar-view";
import type { NewAttachment } from "../model/attachment-create";
import type { DropTarget } from "../model/drop";
import type { Hue } from "../model/list";
import type { GoalFields } from "../model/goal";
import type { Attachments } from "../model/attachments.svelte";
import type { Notifications, NotifyError } from "../model/notifications.svelte";
import type { Reminder, ReminderKind } from "../model/reminders";
import type { Schedule } from "../model/schedule";
import type { CompletionSoundChoice, CursorSizeChoice, DeleteKeyChoice, MascotLightingChoice, PrivatePage, TemperatureUnitChoice, TimeFormatChoice, WeatherChoice, WeatherPlace } from "../model/settings";
import type { AppIconStyle } from "../ui/theme-icon";
import type { AddTarget, GroupBy } from "../model/sidebar";
import type { Priority } from "../model/task";
import type { TrashRoot } from "../model/trash";
import type { CurrencyId } from "../life/domain/currencies";
import type { LifeArea, LifePage } from "../life/pages";
import type { Access, Mutation, SyncEngine } from "../sync";

// Command types (spec M1c §2.1–§2.2, ADR 0004). A command returns data (mutations, one undo
// step) or an effect (navigation, focus, account calls); it never calls `fetch` and never writes
// the store.

/** The sections of the settings dialog (settings polish 2026-11-21); a route may name the one to show. */
export type SettingsSection = "appearance" | "pages" | "calendar" | "calendars" | "tasks" | "reminders" | "account" | "storage" | "import" | "assistants" | "weather" | "plan";

/** `connect`: the consent page of an assistant's pending request (`/app/connect/<request>`, AI assistants spec §1.2). */
/** `page`: a life page beside the calendar (`/app/today`, ADR 0097). */
export type Route = { name: "home" } | { name: "page"; page: LifePage; area?: LifeArea; /** A goal's own page, `/app/goals/<id>` (ADR 0100). */ goal?: string; /** A book open for reading, `/app/library/<id>` (ADR 0114). */ book?: string } | { name: "settings"; section?: SettingsSection; dialog?: "deleteAccount" } | { name: "connect"; request: string };

export type FocusTarget =
  /** The draft of `group` (M4b spec §8.4); without a group, the sidebar's own target. */
  | { kind: "newTask"; group?: AddTarget; top?: true }
  /** The inline subtask draft at the end of the task's subtasks in the sidebar (add-subtask spec 2026-11-20). */
  | { kind: "newSubtask"; parentId: string }
  /** The sidebar's search field (M4b spec §7.1). */
  | { kind: "search" }
  | { kind: "taskTitle"; id: string }
  | { kind: "newList"; parentId: string | null }
  | { kind: "listName"; id: string }
  | { kind: "tagName"; id: string }
  /** The list's row (its main button), not its name input (M4a spec §4.3). */
  | { kind: "listRow"; id: string }
  /** The calendar's scroller, so the arrow keys act on it. */
  | { kind: "calendar" }
  /** The top bar's motto line, opened for editing (Motto 2026-11-20). */
  | { kind: "motto" }
  /** The top bar's mascot: opened in its big mode and focused (app mascot, `mascot.play`). */
  | { kind: "mascot" }
  /** A draft at the calendar's keyboard slot, its field focused (M4c spec §7.6, A20). */
  | { kind: "calendarDraft" }
  /** The shown side panel's header control (M5a A4): its × when a panel opened, the lists' ⋯ "More" when back. */
  | { kind: "panel" };

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
}

/** A question with more than two answers (M5b A20): one button per choice, in order, plus Cancel. */
export interface AskOptions {
  title: string;
  body: string;
  choices: readonly { value: string; label: string; danger?: boolean }[];
}

export interface Notice {
  message: string;
  tone?: "info" | "error";
  /** How long it shows, in ms; the tone's default otherwise (5 s info, 8 s error). */
  ms?: number;
  action?: { label: string; command: VoidCommandId };
}

export interface PickListOptions {
  title: string;
  /** Lists the picker shows but does not let the user choose. */
  disabled?(id: string): boolean;
  /** Offer a "Top level" row (answers `null`). */
  allowTop?: boolean;
  /** Where the subject is now, marked in the picker: a list id, `null` for the top level; none when a set spans several. */
  current?: string | null;
}

/** The narrow shell shows one pane at a time (M2b spec §5.7). */
export type Pane = "lists" | "calendar";

/** The task editor's two forms (M2c spec §6.2): a popover beside the row, or the dialog / full-screen sheet. */
export type EditorMode = "compact" | "full";

/** An image block's display size (M5d A39): Small `w=33`, Medium `w=66`, Full width `w=100`, Default (no `w`). */
export type ImageSize = "small" | "medium" | "full" | "default";

/** The full-screen overlays of the shell (M4a spec §4.1): one is open at a time. */
/** `themes`: the top bar's theme window (themes spec), rendered by `Shell` anchored to its button, not by `OverlayHost`. */
/** `paywall`: the plans and Paddle's checkout (billing spec §5.4), a lazy dialog `Shell` renders; opened by `openPaywall`. */
/** `jot`: the life pages' quick add, rendered by `Shell`; so are `account` and `transfer`, the two forms of their money. */
export type Overlay = "jot" | "account" | "transfer" | "palette" | "shortcuts" | "themes" | "calendars" | "onboarding" | "paywall";

/** What a checkout buys (billing spec §5.5; the server's `product`). */
/** What the paywall may open a checkout for (the landing's `?plan=`): Lifetime or the year pass (ADR 0088). */
export type CheckoutPlan = "lifetime" | "year-pass" | "chill";

/**
 * What the sidebar's slot shows (M5a spec §4.4, A1): app UI state, never persisted; reset to the
 * lists when the route leaves home and on an engine change. Narrow, it lives in the lists pane.
 */
export type SidePanel = "lists" | "backlog" | "trash";

/**
 * The surfaces a task item can be selected in (M4c spec §4.2); `editor`: the task editor's subtask rows, which only
 * ⌘ / Ctrl- and Shift-clicks select (owner 2026-12-11: subtasks multi-select; a plain click opens the subtask).
 */
export type SelectionSurface = "sidebar" | "calendar" | "editor";

/**
 * A task and, for a calendar item of a repeating task, the occurrence it names (`YYYY-MM-DD`,
 * ADR 0017; M5b A13): a card is an occurrence, a sidebar row and the editor are the series. The
 * identity of a selected item (ADR 0023).
 */
export type Subject = { id: string; occurrence?: string };

/**
 * One selected task item (ADR 0015, M4c spec §4.1; ADR 0023): `surface` null: selected by opening the
 * editor from elsewhere (A4); `key` is the sidebar row key of the selected row (`t:<id>`,
 * `t:<tagId>:<id>` in Tag mode); `occurrence` the selected calendar item's occurrence of a repeating
 * task (`YYYY-MM-DD`, ADR 0017). Its identity is `id` + `occurrence` (`surface` and `key` say where it
 * was picked): a sidebar row and a calendar card of one non-repeating task are one item.
 */
export interface SelectionItem {
  id: string;
  surface: SelectionSurface | null;
  key?: string;
  occurrence?: string;
}

/**
 * The tasks the keyboard acts on (ADR 0015, ADR 0023): app UI state, never persisted, synced, a
 * mutation or an undo step. The top-level fields name the **primary** item (the last one clicked,
 * focused or stepped to), so a single-task reader reads it as before.
 */
export interface Selection extends SelectionItem {
  /** Every selected item, the primary included; length ≥ 1; an identity (`id` + `occurrence`) appears once. */
  readonly items: readonly SelectionItem[];
  /** The sidebar row key a Shift-click range starts from (the last plain or ⌘-clicked sidebar row). */
  readonly anchor?: string;
  /**
   * Picked by a selection gesture (a ⌘ / Shift press, a day select, the band; ADR 0023): a lone calendar item
   * shows as a set's member, so `Esc` clears it as it clears a set (owner bug 2026-11-22).
   */
  readonly marked?: true;
}

/** The set form of a list command (ADR 0039): the selected lists, which the command reduces to the topmost ones. */
export interface ListSet {
  readonly ids: readonly string[];
}

/**
 * The set form of a task command's arguments (ADR 0023, multi-selection spec §3.2): the subjects of a
 * multi-set. Occurrence-acting commands read a series item without an occurrence as its current one;
 * series-level commands read an occurrence as its series (plan R4).
 */
export interface SubjectSet {
  readonly items: readonly Subject[];
}

/**
 * An item of `task.duplicate`'s drop form (duplicate tasks spec §6, plan R1): the subject, the copy's
 * schedule (read only with a calendar target, required there) and the Tag-mode source row's tag
 * (read only with a `task-retag` target; default the target's `from`).
 */
export type CopyItem = Subject & { schedule?: Schedule; from?: string | null };

/**
 * Where `task.duplicate`'s drop form puts its copies (plan R1): the calendar at each item's schedule
 * (`header`: a header place, read with one item, ADR 0021), or the sidebar's target as a move would
 * apply it (`unschedule`: the copies have no date, a calendar → sidebar drop).
 */
export type CopyTarget =
  | { kind: "calendar"; header?: { day: number; after: string | null } }
  | (Extract<DropTarget, { kind: "task-move" | "task-priority" | "task-retag" }> & { unschedule?: true });

/** A multi-set (≥ 2 items) as the surfaces receive it: its items and their task ids (ADR 0023). */
export interface SelectionGroup {
  readonly items: readonly SelectionItem[];
  readonly ids: ReadonlySet<string>;
}

/** Implemented by `app` (layer 7), so commands never import features or components. */
export interface UiPorts {
  route(): Route;
  navigate(r: Route): void;
  /** Leaves the settings or an assistant's request for what lies under it: the calendar or a life page. */
  back(): void;
  confirm(o: ConfirmOptions): Promise<boolean>;
  focus(t: FocusTarget): void;
  notify(n: Notice): void;
  /** The list picker: the chosen list id, `null` for "Top level", `undefined` when cancelled. */
  pickList(o: PickListOptions): Promise<string | null | undefined>;
  /** `sheet` (narrow, the calendar's pane): the lists are open under the calendar. */
  layout(): { narrow: boolean; pane: Pane; sheet?: boolean };
  /** Narrow: `lists` is the lists' sheet over the whole calendar, `calendar` its strip or its half. */
  showPane(p: Pane): void;
  /** Narrow: opens the lists under the calendar, or closes them to their strip. */
  showSheet(open: boolean): void;
  /**
   * Opens the task editor on a task, or re-targets an open one (spec M2c §6.2). `focus: false`: a
   * re-target that leaves focus where it is (`j` / `k`, M4c A11: the next key keeps walking); any
   * other open moves it to the title of an untitled task; `focus: "title"` to the title even of a titled one
   * (Rename on a task the sidebar hides, 2026-11-22). `occurrence` (ADR 0017): the editor shows that occurrence of
   * a repeating task (its checkbox completes it); the task's fields stay the series'. `cover`
   * (task cover A16): the editor opens its cover picker; each such request counts, so a second one
   * on the open editor opens it again. `subtask` (`task.newSubtask`): its "Add subtask" field takes
   * the focus, counted the same way.
   */
  openEditor(o: { id: string; mode: EditorMode; focus?: boolean | "title"; occurrence?: string; cover?: boolean; subtask?: boolean }): void;
  closeEditor(): void;
  /** The open editor's target, `null` when closed. */
  editor(): { id: string; mode: EditorMode; occurrence?: string } | null;
  /** Opens the goal page (goals spec §6.2) in the calendar's area, or as a page of its own beside the goals (ADR 0100) when a
   * page is open; `goal()` answers its goal while either shows, and `closeGoal` goes back to where it opened. */
  openGoal(id: string): void;
  closeGoal(): void;
  /** The open goal page's goal, `undefined` when none shows. */
  goal(): string | undefined;
  /** The goal dialog: create (no `id`; `area` chosen already) or edit. */
  goalDialog(o: { id?: string; area?: LifeArea }): void;
  /** Opens the log popover (goals spec §6.5) on the goal page of `goalId`. */
  logProgress(goalId: string): void;
  /** The open overlay, `null` when none. */
  overlay(): Overlay | null;
  /** Opens an overlay (closing the other one), or closes it with `null`. */
  showOverlay(o: Overlay | null): void;
  /**
   * The paywall (billing spec §5.4): the overlay `paywall`, on the plans, or straight into `plan`'s checkout (the
   * landing's `?plan=`).
   */
  openPaywall(plan?: CheckoutPlan): void;
  /** The Lifetime offer is due: a small card shows itself at the next calm moment, once per account (`billing.offer`). */
  offerLifetime(): void;
  /**
   * The selection (ADR 0015, ADR 0023). A single item: `null` when none or while its surface's pane is
   * hidden (narrow, A30) or it is the sidebar's while the panel is hidden. A multi-set (≥ 2 items)
   * answers whatever the pane (D16: the selection bar shows its count).
   */
  selection(): Selection | null;
  /**
   * The selected list ids (list multi-selection, ADR 0039): at least one, `null` with no list set. A task set and a
   * list set never coexist, so `selection()` is `null` while this answers. Like a task multi-set it answers whatever
   * the pane.
   */
  listSelection(): readonly string[] | null;
  /**
   * Moves the selection to the next (1) / previous (-1) task item and focuses it (A10): the new task
   * id, `undefined` when nothing moved. `extend` (ADR 0023): the stepped item joins the set as its
   * primary instead of replacing it.
   */
  stepSelection(by: 1 | -1, extend?: boolean): string | undefined;
  /**
   * Moves each selected item named by a `from` to its `to` (ADR 0023; M5b A21 per item): a sidebar
   * item stays the sidebar's, any other becomes the calendar's; items that become one merge; the
   * primary follows its item. Like `select`, called while a command runs, before its step reaches the store.
   */
  follow(moves: readonly { from: Subject; to: Subject }[]): void;
  /** Clears the selection (ADR 0023: the multi-set `Esc`, the selection bar's ✕). */
  clearSelection(): void;
  /**
   * Moves the selection to a task item (M5b A21): the calendar's when the current selection is not
   * the sidebar's; focus follows when the old item had it. A command calls it while it runs, before
   * its step reaches the store (the copy it names exists once the run returns).
   */
  select(s: Subject): void;
  /** A question with more than two answers (M5b A20): the chosen `value`, `undefined` when cancelled. */
  ask(o: AskOptions): Promise<string | undefined>;
  /** The go-to-date picker (A19): the chosen epoch day, `undefined` when cancelled. */
  pickDate(o: { title: string }): Promise<number | undefined>;
  /** The side panel shown (M5a A1). */
  panel(): SidePanel;
  /** Shows a side panel; the app clears a sidebar selection and the search query on a change (A6, A7). */
  showPanel(p: SidePanel): void;
  /** Opens the cover picker under the list's sidebar row (list covers spec §4.4). */
  pickListCover(id: string): void;
  /** Opens an external event's popover, anchored to its card or bar (spec 2026-11-27 §5.4, ADR 0045). */
  openEvent(id: string): void;
  /** Plays a completion sound once (the settings preview): on the spot when the sound's chunk is loaded, else once it arrives if that is within 150 ms, else not at all; never throws. */
  previewSound(sound: "bubble" | "glass"): void;
  /**
   * The user completed tasks with `task.toggleDone`. The app plays the completion sound and marks `ids` as celebrating, so a box
   * that does not flip still plays the completion (spec §1, Occurrences). Called while the command runs. It never awaits.
   */
  completed(o: { ids: readonly string[] }): void;
  /**
   * The image block selected in the open editor's description (M5d A39), `null` when none: its
   * `setSize` rewrites the reference's `?w=` (an editor text edit, one step of the field's own undo).
   */
  selectedImage(): { setSize(size: ImageSize): void } | null;
  /**
   * The attachment block selected in the open editor's description (M5d A33), `null` when none: its
   * `open` shows an image in the viewer, plays a voice note or opens a file, `download` saves the
   * original (both tell the user when the file has not finished uploading).
   */
  selectedAttachment(): { id: string; open(): void; download(): void } | null;
  /** The open editor takes a file (the system picker) or a voice note (the recorder) at its caret (M5d A33); a no-op while no editor is mounted. */
  attach(kind: "file" | "voice"): void;
}

/** The sidebar's per-device view state (M2b spec §5.6); implemented by `app`, read and changed by commands. */
export interface SidebarView {
  readonly groupBy: GroupBy;
  setGroupBy(g: GroupBy): void;
  /**
   * Whether the lists hide the tasks that have a schedule (they are on the calendar); on by default.
   * Per device, not an undo step (ADR 0011). A command that places a task by its index among the
   * open siblings counts them as the sidebar shows them (`task.move`).
   */
  readonly hideScheduled: boolean;
  setHideScheduled(hide: boolean): void;
  /** A list id, a task id, a priority group (`p0`-`p3`), a tag group (`t:<tagId>` / `t:none`) or an editor's subtask list (`subtasksKey`). */
  isCollapsed(key: string): boolean;
  toggleCollapsed(key: string): void;
  /** Folds (`fold: true`, moved to the end as the newest keys ahead of the cap) or opens every one of `keys` in one write. */
  foldCollapsed(keys: readonly string[], fold: boolean): void;
  expand(key: string): void;
  /** Whether a list's "Completed" section is open (List mode; not persisted). */
  isDoneOpen(listId: string): boolean;
  toggleDone(listId: string): void;
  /** The list `c` opens the draft of (List mode); `undefined` = the Inbox. */
  readonly targetListId: string | undefined;
  /** The priority a new task gets (Priority mode). */
  readonly targetPriority: Priority;
  /** The tag group `c` opens in Tag mode (M4b A26); `null` = none, which means "No tags". */
  readonly targetTagId: string | null;
  /** Makes a list, priority group and tag group the target of new tasks (`priority` / `tagId` omitted keep the current one): view memory, not a setting. */
  setTarget(listId: string | undefined, priority?: Priority, tagId?: string | null): void;
  /** The right panel's width in px (240-560, persisted); the same slot holds the lists, the backlog and the trash. */
  readonly width: number;
  /** Clamps to 240-560 and persists; the drag handle calls it once, on release. */
  setWidth(px: number): void;
  /** The whole right panel is hidden (persisted); on a narrow screen it has no effect (the Lists pane is always reachable). */
  readonly hidden: boolean;
  setHidden(hidden: boolean): void;
}

/**
 * What a mounted calendar answers to `CalendarView.scrollTo`: jump to today, move by whole periods
 * (R8), or go to an epoch day (M4c "Go to date": Week aligned to its week start).
 */
export type CalendarScrollTarget = { today: true } | { by: number } | { day: number };

/**
 * The calendar's per-device view state (M3a spec §6.6, §6.7, ADR 0011); implemented by `app`, read
 * and changed by commands. It is UI state: not a mutation, not synced, not an undo step.
 */
export interface CalendarView extends Readonly<CalendarViewState> {
  /** Days shown at once: 1 (Day), 7 (Week) or `days`. */
  readonly visibleDays: number;
  setView(v: CalendarViewKind): void;
  /** Clamps to 2-14 days; does not switch the view. */
  setDays(n: number): void;
  /** Clamps to 0.25-4 px/min and persists; the pinch calls it once, after it ends. */
  setPxPerMin(px: number): void;
  toggleHeader(): void;
  /** Turns the date cells' day progress rings on or off (persisted). */
  toggleDayProgress(): void;
  /** Whether a sideways scroll rests on a whole day or stays where it stops (persisted). */
  toggleFreeScroll(): void;
  /** Clamps to 1-8 lanes, persists, and collapses the lane (the chosen height replaces the expanded state). */
  setHeaderLanes(n: number): void;
  /**
   * The external calendars the `e` key's hide-all hid (ADR 0045), remembered on this device through the shell's
   * storage (memory in the demo): `null` when none is remembered or the storage cannot be read.
   */
  calendarsBeforeHideAll(): readonly string[] | null;
  /** Remembers them, or forgets with `null`; a storage that refuses only forgets. */
  setCalendarsBeforeHideAll(ids: readonly string[] | null): void;
  /** The hidden night is expanded (night spec 2026-11-30): transient, per device, false on every start, never stored. */
  readonly nightOpen: boolean;
  setNightOpen(open: boolean): void;
  /** Forwarded as is to the attached calendar (it accumulates, R8); a no-op while none is mounted. */
  scrollTo(t: CalendarScrollTarget): void;
  /** The mounted calendar registers itself; the returned function detaches it. */
  attach(target: { scrollTo(t: CalendarScrollTarget): void }): () => void;
}

export interface History {
  undo(): void;
  redo(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** The step that takes back the creation of the row `id`, whole, while it can still be undone. */
  creationOf(id: string): readonly Mutation[] | undefined;
}

export interface CommandContext {
  engine: SyncEngine;
  account: Account;
  auth: AuthClient;
  inboxId(): string | undefined;
  ui: UiPorts;
  view: SidebarView;
  calendar: CalendarView;
  history: History;
  /**
   * The runner's own `run` (ADR 0005): an effect calls it after it has really awaited something
   * (a confirm, a picker) to start a data command, re-checking its `when`. Calling it
   * synchronously inside a command's `run` throws, also before an async effect's first `await`;
   * with nothing to ask, return the `data` result directly instead.
   */
  run<K extends CommandId>(id: K, ...args: Args<K>): RunOutcome;
  now(): Date;
  /** This browser's notifications (M5c A24, R16): the effects `notifications.*` run, the state their `when` reads. */
  notifications: Notifications;
  /** The attachments controller (M5d §6.3): uploads, the device store, `pendingUploads()` (sign-out awaits it and asks first). */
  attachments: Attachments;
  /** The live demo at `/app/demo` (ADR 0042): a local engine, no account; commands marked `server` are unavailable. */
  demo: boolean;
  /** The `server` commands a demo offers all the same: a scene of the landing answers for the server (`app/demo/scenes`). */
  demoOffers?: readonly string[];
  /**
   * The account's access (billing spec §5.4, ADR 0064; `model/access`): while `!current.canEdit` the runner refuses every
   * step holding a mutation of a kind other than `user_settings` and every `input` command ("paywall"). The demo's row is
   * UNLIMITED, so it is never refused.
   */
  access: { readonly current: Access };
}

/** A way to add a calendar: one per service (ADR 0084). */
export type CalendarSource = "google" | "outlook" | "icloud" | "link";

/**
 * `retryAfter` (seconds) is the server's wait for `rate_limited`, for `messageFor(error, retryAfter)`; `detail` a command's
 * own code (a refused calendar link's).
 */
export type EffectOutcome =
  | { ok: true }
  | { ok: false; error: AuthErrorCode | NotifyError | "cancelled"; retryAfter?: number; detail?: string };

/**
 * `data`: one undo step; the runner computes `inverse` when it is absent. `coalesce` (ADR 0008):
 * a data result whose key equals the top undo entry's, with no other step since, merges into that
 * entry (sent, but the entry keeps its first inverse) when it only UPDATEs fields that inverse
 * restores; otherwise it is its own step. `undo: false` (ADR 0011, a preference): sent like any
 * data step, but no undo entry, redo and any coalescing run untouched. `effect`: no mutations,
 * never on the undo stack. `null`: not applicable now, nothing happened.
 */
export type CommandResult =
  | { kind: "data"; mutations: Mutation[]; inverse?: Mutation[]; coalesce?: string; undo?: false }
  | { kind: "effect"; done?: Promise<EffectOutcome> }
  | null;

/** Every command id of spec §2.4 with its argument type. */
export interface CommandArgs {
  "app.undo": void;
  "app.redo": void;
  "nav.home": void;
  "nav.settings": void;
  "nav.settingsSection": { section: SettingsSection };
  "nav.lists": void;
  "nav.calendar": void;
  /** Opens a life page (ADR 0097); `area` only with the page `area`. */
  "nav.page": { page: LifePage; area?: LifeArea; /** Opens it for reading (`library`, ADR 0114). */ book?: string };
  /** The life pages' quick add: a line becomes a task, an event, an expense, a note or a habit. */
  "life.quickAdd": void;
  /** The Money page's forms: a new account; money from one own account to another. */
  "life.addAccount": void;
  "life.transfer": void;
  /** Internal: what a change on a life page writes. */
  /** What Today calls the person (at most 60 characters; "" = nothing). */
  "life.setName": { name: string };
  "life.setCurrency": { currency: CurrencyId };
  /** Today's scene follows the real time of day, or keeps a bright morning. */
  "life.livingSky": void;
  /** Installs the web app on this device, or shows how where the browser has no question for it (ADR 0079). */
  "app.install": void;
  "life.change": { mutations: readonly Mutation[]; undo?: boolean; coalesce?: string };
  /** Shows or hides the side menu with the pages, on every device. */
  "settings.sideMenu": void;
  "nav.inbox": void;
  /** `g b` / `g t` (M5a A2): open that panel, or close it when it is the one in view. */
  "nav.backlog": void;
  "nav.trash": void;
  /** `j` / `k` (M4c spec §4.5): the selection steps to the next / previous task item. */
  "nav.next": void;
  "nav.prev": void;
  /** `shift+j` / `shift+k` (ADR 0023, multi-selection spec §4.2): the next / previous task item joins the selection and becomes its primary. */
  "nav.extendNext": void;
  "nav.extendPrev": void;
  /** `Esc` (spec §4.2, R12): clears a multi-set, unless an editor or an overlay is open. */
  "selection.clear": void;
  "app.palette": void;
  "app.shortcuts": void;
  "app.search": void;
  /** The upgrade notice's action (billing spec §5.3): the server needs a newer build; reloads the page. */
  "app.reload": void;
  "list.reveal": { id: string };
  /** No arguments: the target group of the current grouping (M4b spec §8.4). */
  "task.new": { group?: AddTarget; top?: true } | void;
  /** No arguments: the selected task (add-subtask spec 2026-11-20). */
  "task.newSubtask": { id: string } | void;
  /**
   * `group` (A25): a list, a priority group (Inbox, that priority) or a tag group (Inbox plus that tag); `parentId` wins over it.
   * `id` (M4c A20): a client-made UUIDv7 (invariant 5), so the caller can focus what it created; refused when taken.
   * `backlog` (M5a A16): created in the backlog (the backlog's add rows and drafts); refused with a `schedule`.
   */
  "task.create": { id?: string; title: string; listId?: string; parentId?: string; schedule?: Schedule; group?: AddTarget; backlog?: true; top?: true; goalId?: string };
  "task.startRename": { id: string };
  "task.rename": { id: string; title: string };
  /**
   * `occurrence` (M5b A13, ADR 0017): an occurrence of a repeating task (`YYYY-MM-DD`), as a calendar
   * item names it; without it a series acts at its current occurrence. A stale one is unavailable.
   * `{items}` (ADR 0023, multi-selection spec §5): the set form — any open item → every open one
   * completes, else every item reopens; one step.
   */
  "task.toggleDone": Subject | SubjectSet;
  /**
   * Won't do 2026-11-22 (ADR 0035, spec §5.1): close the task without it being done, or reopen a won't-do one.
   * `occurrence` and `{items}` as `task.toggleDone`: the set form marks every member that is not won't do,
   * else reopens every one; a note is never a member. It never celebrates (`UiPorts.completed` is not called).
   */
  "task.toggleWontDo": Subject | SubjectSet;
  /**
   * Duplicate tasks (spec 2026-11-19 §5, ADR 0025): the plain forms (the key, `⌘K`, the menus) copy each
   * item right after its original, one step; `{items, to}` is a drop's form (each copy where the move
   * would have put it, `skipped`: members the caller left out, for the "4 of 5 duplicated" notice).
   */
  "task.duplicate": Subject | SubjectSet | { items: readonly CopyItem[]; to: CopyTarget; skipped?: number };
  /** Internal (O1 = B): `task.duplicate`'s data step, run once the copy step's lazy chunk has landed. */
  "task.copy": CommandArgs["task.duplicate"];
  /**
   * A repeating task: an effect that asks the scope (A18), then `task.deleteRepeat`. `{items}`: one
   * step trashing every item, or the scope question once when any item repeats (spec §5.1).
   */
  "task.delete": Subject | SubjectSet;
  /** Internal (A18): the scope the delete question answered; `{items}` also trashes the plain items, in the same step. */
  "task.deleteRepeat": (Subject | SubjectSet) & { scope: "this" | "future" | "unfinished" };
  /** A19: an exdate, or the series' advance at its current occurrence; unavailable at the last one. */
  "task.skipOccurrence": { id: string; occurrence?: string };
  /** A14 / A15: a to-do copy of the occurrence, opened in the editor. */
  "task.detachOccurrence": { id: string; occurrence?: string };
  /** A7 / A8 / A23: `rrule` "" clears; `mode` defaults to the task's own; `session` coalesces as `repeat:<id>:<session>` (A27). */
  "task.setRepeat": { id: string; rrule: string; mode?: "due" | "completion"; session?: string };
  /** M5c A27: the whole list (canonical order is applied); `session` coalesces as `remind:<id>:<session>`. No occurrence: reminders are the series'. */
  "task.setReminders": { id: string; reminders: readonly Reminder[]; session?: string };
  /**
   * `parentId` null = the list's top level; `index` counts the new parent's (or the list's) open tasks without this one (M2c R1).
   * `{items}` (ADR 0023): the topmost items, consecutively in the given order, at `index` counted without any of them.
   * `before` (the task editor's subtask list): right before this live sibling, `null` the end; given, `index` is not
   * read; a `before` that is no live sibling there, or is moved itself, makes it unavailable.
   */
  "task.move": ({ id: string } | SubjectSet) & { listId: string; parentId: string | null; index: number; before?: string | null };
  /** `{items}`: one pick; the topmost items go top-level to the end of the list in tree order (multi-selection R7). */
  "task.pickList": { id: string } | SubjectSet;
  /** A15 / A16: opens the task editor with its cover picker. */
  "task.pickCover": { id: string };
  /** Internal (A15): the cover as a whole; `session` (a reposition, `cover:<id>:<session>`) coalesces its runs (ADR 0008). */
  "task.setCover": { id: string; cover: TaskCover; session?: string };
  /** A15: unavailable without a cover. */
  "task.removeCover": { id: string };
  /** List covers: drops the task's own cover field so it shows its list's again; available with a cover field and a list cover. */
  "task.useListCover": { id: string };
  /** `b` (M5a A14): the task and its subtree into the backlog, or out of it. `{items}`: in when any item can go in, else out. */
  "task.toggleBacklog": { id: string } | SubjectSet;
  /** Convert to note (notes spec §5.1): the task, or each task of the set, becomes a note with every field a note cannot have cleared. */
  "task.toNote": { id: string } | SubjectSet;
  /** Convert to task: the note, or each note of the set, becomes a to-do (backlog under a backlog parent). */
  "task.toTask": { id: string } | SubjectSet;
  "task.setPriority": ({ id: string } | SubjectSet) & { priority: Priority };
  /**
   * A new note, opened in the full editor (ADR 0102): in `listId`, else in the list "Notes", made with the first one. It goes to
   * the Notes page unless told to `stay`.
   */
  "note.new": { listId?: string; stay?: true } | void;
  /** Internal: a note written elsewhere (a jotted line), in the list "Notes" unless told. `id`: a client-made one, refused when taken. */
  "note.create": { id?: string; title: string; text?: string; listId?: string };
  "note.togglePin": { id: string };
  /** Internal: a note closed with nothing in it is gone, with what was made for it. */
  "note.discard": { id: string };
  /** `subtask`: ready to type a new subtask (the sidebar's answer to `task.newSubtask` on a task without a row). */
  "task.open": { id: string; mode?: EditorMode; occurrence?: string; subtask?: true };
  /** Internal (M5c A21): a notification's click — home, the calendar at its day, the full editor; a stale occurrence is dropped. */
  "task.reveal": { id: string; occurrence?: string };
  /** Folds or unfolds the editor's subtask list of a task; without one, the open editor's. */
  "task.toggleSubtasks": { id: string } | void;
  "task.expandEditor": void;
  "task.closeEditor": void;
  /** `session` is the editor session id (M2c R5): the coalesce key is `desc:<id>:<session>` (ADR 0008). */
  "task.setDescription": { id: string; md: string; session: string };
  /**
   * `session` is the schedule panel's session id: the coalesce key is `sched:<id>:<session>` (ADR 0008).
   * With `occurrence` (a calendar gesture, M5b A14): that occurrence detaches to `schedule`, its own step.
   * `{items}` (ADR 0023, a group drag or drop): each item to its own schedule in one step, no coalescing;
   * a bar that changes start day goes to the end of its new start group (ADR 0021). `skipped`: the
   * members the caller left out (unscheduled ones, D17), counted by the "4 of 5 moved" notice.
   */
  "task.setSchedule":
    | { id: string; schedule: Schedule; session: string; occurrence?: string }
    | { items: readonly (Subject & { schedule: Schedule })[]; session: string; skipped?: number };
  /**
   * One UPDATE through `model/schedule`'s `preset` (the date panel's quick buttons); no coalescing. With `occurrence`: it detaches there ("clear" unavailable).
   * `{items}`: every item that the preset changes, one step.
   */
  "task.schedulePreset": (Subject | SubjectSet) & { preset: "today" | "tomorrow" | "nextWeek" | "clear" };
  /**
   * The header order (spec 2026-11-18 §5.5, ADR 0021): task `id` stands directly below the bar of task
   * `after` (`null`: the top) in the start group of epoch day `day`; with `schedule` (a drag to another
   * day) the schedule changes in the same step, with `occurrence` it detaches there (A14) and the copy
   * takes the place. One undo step; no coalescing.
   */
  "task.headerMove": { id: string; day: number; after: string | null; session: string; schedule?: Schedule; occurrence?: string };
  /** A calendar task dropped on the sidebar (calendar-to-sidebar spec): its date removed and the sidebar's target applied, one step. */
  "task.unscheduleTo": { id: string; to: Extract<DropTarget, { kind: "task-move" | "task-priority" | "task-retag" }> };
  "task.unlinkGoalTo": { id: string; to: Extract<DropTarget, { kind: "task-move" | "task-priority" | "task-retag" }> };
  "task.indent": { id: string };
  "task.outdent": { id: string };
  /** One open sibling earlier / later in its list and parent (M4c A15); coalesce key `order:<id>`. */
  "task.moveUp": { id: string };
  "task.moveDown": { id: string };
  /**
   * Quarter hours or whole days by `model/schedule`'s `shiftSchedule` (M4c A16); coalesce key `shift:<id>`.
   * With `occurrence`: it detaches to the shifted schedule (its own step) and the selection names the copy.
   * `{items}` (ADR 0023): every item that can take the move, one step coalesced as `shift:<sorted ids>`
   * unless it detaches an occurrence (D15: at most two undo steps per held key).
   */
  "task.shift": (Subject | SubjectSet) & { minutes?: number; days?: number };
  "task.addTag": { id: string; tagId: string } | { id: string; name: string };
  "task.removeTag": { id: string; tagId: string };
  /** Tag-mode drop: remove `from` (null = none), add `to`; `to: null` removes every tag. `{items}`: each item from its own `from`. */
  "task.retag": { id: string; from: string | null; to: string | null } | { items: readonly { id: string; from: string | null }[]; to: string | null };
  "tag.startRename": { id: string };
  "tag.rename": { id: string; name: string };
  "tag.setColor": { id: string; color: Hue };
  "tag.delete": { id: string };
  "tag.trash": { id: string };
  /** Goals (goals spec §6.8): `goal.new` opens the dialog; the dialog's Save runs `goal.create`, then `goal.pin` when none is pinned. */
  "goal.new": void | { area?: LifeArea };
  /** Data, one undo step: the goal and, with `firstCheckin`, its first check-in. Does not pin. */
  "goal.create": { /** A client-made id (the dialog pins and opens it); default a fresh UUIDv7. */ id?: string; fields: GoalFields; firstCheckin?: { date: string; value: number } };
  "goal.edit": { id: string; fields: Partial<GoalFields>; /** Where a goal that turns to a number is today, one undo step with it. */ firstCheckin?: { date: string; value: number } };
  /** `id` defaults to the open goal page's (⌘K). */
  "goal.editDialog": { id?: string };
  "goal.open": { id: string };
  "goal.close": void;
  /** A pure DELETE (trash): the app's goal host closes the page when its goal is no longer live. `id` defaults to the open page's (⌘K). */
  "goal.delete": { id?: string };
  "goal.reorder": { id: string; sortKey: string; /** The neighbours a rebalance renumbers (ADR 0006), written in the same undo step. */ changed?: { id: string; sortKey: string }[] };
  /** `l`: opens Log progress on the open goal page (`id` defaults to it). */
  "goal.startLog": { id?: string };
  /** Today's value: updates the read row of today's date, else creates one. */
  "goal.log": { goalId: string; value: number };
  /** One press of a goal card's − or + (`by` −1 or 1): today's value moved by `pressSize`. Presses in a row are one undo step. */
  "goal.press": { goalId: string; by: 1 | -1 };
  /** The read row of `id`'s date takes the value (`id` may be a hidden duplicate of that day). */
  "goal.editCheckin": { id: string; value: number };
  /** Deletes the day: every live check-in of `id`'s goal and date, one undo step. */
  "goal.deleteCheckin": { id: string };
  /** Preferences: puts a goal in the top bar (three at most, ADR 0090), or a pinned one elsewhere there: `at` its place among the others (default last). */
  "goal.pin": { id: string; at?: number };
  "goal.unpin": { id: string };
  "task.setGoal": { taskIds: string[]; goalId: string };
  /** Open step `id` of goal `goalId` right after open step `after` (`null`: first) in the steps' own order (ADR 0069). */
  "task.orderStep": { id: string; goalId: string; after: string | null };
  "list.new": { parentId?: string };
  "list.create": { name: string; parentId?: string };
  "list.startRename": { id: string };
  "list.rename": { id: string; name: string };
  "list.setColor": { id: string; color: Hue };
  /** List covers spec §4.4: reveals the row and opens the cover picker under it. */
  "list.pickCover": { id: string };
  /** Internal: the cover as a whole (`NONE` is not a list cover). */
  "list.setCover": { id: string; cover: TaskCover };
  "list.removeCover": { id: string };
  /** A list's goal, the default goal of its tasks (ADR 0076); "" clears. Asks whether to link the open tasks without one. */
  "list.setGoal": { id: string; goalId: string };
  /** Internal: the list's goal, and with `link` the open tasks without a live goal that would take it, one undo step. */
  "list.applyGoal": { id: string; goalId: string; link: boolean };
  "list.move": { id: string; parentId: string | null; index: number } | (ListSet & { parentId: string | null; index: number });
  "list.pickParent": { id: string } | ListSet;
  "list.delete": { id: string } | ListSet;
  "list.trash": { id: string } | ListSet;
  /** M5a A21-A23 (ADR 0016): a batch's root (`model/trash`). */
  "trash.restore": TrashRoot;
  "trash.purge": TrashRoot;
  "trash.purgeNow": TrashRoot;
  "trash.empty": void;
  "trash.emptyNow": void;
  "sidebar.groupBy": { by: GroupBy };
  "sidebar.toggleScheduled": void;
  /** Flips the synced "hide completed tasks" preference (ADR 0011: not undoable). */
  "sidebar.toggleCompleted": void;
  /** Flips the synced "hide notes" preference (notes 2026-11-21; ADR 0011: not undoable). */
  "sidebar.toggleNotes": void;
  /** Flips the synced "hide completed subtasks" preference (owner 2026-11-24; ADR 0011: not undoable). */
  "sidebar.toggleCompletedSubtasks": void;
  "sidebar.toggleCollapsed": { key: string };
  /** Folds every live task with subtasks and every group of the current grouping at once, or opens them all when every one is folded. */
  "sidebar.toggleCollapseAll": void;
  "sidebar.toggleDone": { listId: string };
  /** `]`: hides / shows the whole right panel (lists, backlog, trash). */
  "sidebar.toggleHidden": void;
  /** The drag handle's release, its keys and double-click; `px` is clamped to 240-560. The palette offers the default as "Reset sidebar width". */
  "sidebar.setWidth": { px: number };
  /** The view switch (M3a spec §6.6); `d` / `w` / `m` are its key bindings (ADR 0015: P17 folded back). */
  "calendar.view": { view: CalendarViewKind };
  /** `n` 2-14; switches to the "days" view. */
  "calendar.setDays": { n: number };
  "calendar.today": void;
  /** `g d` (M4c A19): asks `ui.pickDate`, then scrolls the calendar there; `{day}` (the month label's dropdown, UX polish 4) scrolls to that epoch day without asking. */
  "calendar.goToDate": { day: number } | void;
  /** `shift+c` (M4c A20): a draft at the calendar's keyboard slot. */
  "calendar.newTask": void;
  "calendar.prev": void;
  "calendar.next": void;
  "calendar.zoomIn": void;
  "calendar.zoomOut": void;
  "calendar.zoomReset": void;
  "calendar.toggleHeader": void;
  "calendar.toggleDayProgress": void;
  "calendar.toggleFreeScroll": void;
  "calendar.dayProgressDays": { todayOnly: boolean };
  /** Shade Saturday and Sunday or not: the synced `highlight_weekends` (ADR 0011: not undoable). */
  "calendar.toggleWeekends": void;
  /** Draw the calendar's grid lines clearly or quietly: the synced `stronger_grid` (ADR 0011: not undoable). */
  "calendar.toggleStrongerGrid": void;
  /** Hide the night or show it: the synced `night_hidden` (ADR 0011: not undoable). */
  "calendar.toggleNight": void;
  /** `{start, end}` minutes of day, both ends of the hidden range in one step; without arguments (`⌘K`) opens Settings → Calendar. Not undoable. */
  "calendar.nightHours": { start: number; end: number } | void;
  /** Expand or collapse the hidden night on this device; only while the night is hidden. */
  "calendar.toggleNightOpen": void;
  "calendar.setHeaderLanes": { n: number };
  /** `day` 0 follows the locale, 1 Monday … 7 Sunday (ADR 0011: not undoable). */
  "settings.weekStart": { day: number };
  "settings.timeFormat": { format: TimeFormatChoice };
  /** 5-1440 minutes in steps of 5. */
  "settings.defaultDuration": { min: number };
  /** M5c A4, R21: the default reminders of one kind; `quiet` (the settings screen prompts itself) skips the A23 notice. */
  "settings.defaultReminders": { kind: ReminderKind; reminders: readonly Reminder[]; quiet?: true };
  /** M5c A5, A39: the zone all-day reminders fire on. */
  "settings.timeZone": { zone: string };
  /** Display task titles in Title Case (a display preference; the stored title never changes). */
  "settings.titleCase": { on: boolean };
  /** Celebrations (gamification: the day-closed fanfare, the subtask rings), the synced `celebrations_off` inverted. */
  "settings.celebrations": { on: boolean };
  "settings.deleteKey": { key: DeleteKeyChoice };
  "settings.tabNavigation": { on: boolean };
  /** What AI assistants see of the life pages (ADR 0101): Money and the Journal, each closed until the person opens it. */
  "settings.assistantsSee": { page: PrivatePage; on: boolean };
  /** The UI's language, the synced `language` (`""`: this device's; ADR 0098, not undoable); another language starts the app again. */
  "settings.language": { language: LangChoice };
  /** The 3D theme mascot in the top bar, the synced `mascot_off` inverted (app mascot; ADR 0011: not undoable). */
  "settings.mascot": { on: boolean };
  /** The weekly report e-mail, the synced `weekly_report_off` inverted (retention e-mail spec; not undoable). */
  "settings.weeklyReport": { on: boolean };
  /** The mascot's sounds, the synced `mascot_sounds_off` inverted. */
  "settings.mascotSounds": { on: boolean };
  /** The mascot's lighting, the synced `mascot_lighting`. */
  "settings.mascotLighting": { lighting: MascotLightingChoice };
  /** Opens the mascot's big mode and focuses it (the focus port's kind `mascot`). */
  "mascot.play": void;
  /** The forecast's look (weather spec §6), the synced `weather`; turning it on with no place opens Settings → Weather. */
  "settings.weather": { weather: WeatherChoice };
  /** The forecast's place and coordinates, one masked UPDATE; internal: the Weather section's search writes it. `null` clears. */
  "settings.weatherPlace": { place: WeatherPlace | null };
  /** Temperatures in °C, °F or from the locale, the synced `temperature_unit`. */
  "settings.temperatureUnit": { unit: TemperatureUnitChoice };
  /** Opens Settings → Weather (the place field). */
  "weather.setPlace": void;
  /** The motto as typed: saved normalised (`model/settings.normalizeMotto`), one undo step (Motto 2026-11-20). */
  "settings.motto": { text: string };
  /** Focus the top bar's motto line in edit mode. */
  "motto.edit": void;
  /** The motto line in the top bar, the synced `motto_hidden` inverted (ADR 0011: not undoable; the text is kept). */
  "settings.showMotto": { on: boolean };
  /** The sound a completed task plays; choosing Bubble or Glass also previews it (ADR 0011: not undoable). */
  "settings.completionSound": { sound: CompletionSoundChoice };
  "settings.cursorSize": { size: CursorSizeChoice };
  /** App icons per theme: the app icon's style, the synced `app_icon` (ADR 0011: not undoable). */
  "settings.appIcon": { style: AppIconStyle };
  /** Themes spec: the Single theme, a catalog id (ADR 0011: not undoable). */
  "settings.theme": { id: string };
  /** Match system (`theme = ""`), keeping its picks. */
  "settings.themeMatchSystem": void;
  /** Match system's pick for light / dark mode, a catalog theme of that scheme; on a Single theme it also switches to Match system. */
  "settings.themeLight": { id: string };
  "settings.themeDark": { id: string };
  /** The theme window on a wide screen, Settings → Appearance on a narrow one. */
  "theme.pick": void;
  /** M5c A24: effects through `ctx.notifications`. */
  "notifications.enable": void;
  "notifications.disable": void;
  /** The import from TickTick or Todoist (specs 2026-11-22 §10, 2026-12-20 §8): Settings → Import. */
  "import.open": void;
  /** Leaves for Microsoft's sign-in to import from Microsoft To Do (spec 2026-12-20-microsoft-todo-import §6). */
  "import.connectMicrosoft": { ws: string };
  /** Deletes for good what an import run created, after a confirm (§5.7); `counts` are the run's, for the confirm's sentence. */
  "import.undo": { runId: string; counts: { tasks: number; lists: number; tags: number } };
  /** AI assistants (spec 2026-12-13 §1.1, §6): Settings → AI assistants, "Connect an AI assistant…" in `⌘K`. */
  "assistants.open": void;
  /** Asks first, then ends a connection on the server (`grantId`); `name` is the assistant's, for the question. */
  "assistants.disconnect": { grantId: string; name: string };
  /** Undoes an assistant's change on the server (`actionId`), without a question; `summary` is its line, for the title. */
  "assistants.undo": { actionId: string; summary: string };
  /** The paywall (billing spec §5.4): "Choose a plan…", optionally on one plan's checkout (the landing's `?plan=`). */
  "billing.open": { plan?: CheckoutPlan } | void;
  /** From Chill to the full version (ADR 0110): available at the Chill level only. */
  "billing.upgrade": void;
  /** The Lifetime offer after the account's first import (a trial's only); internal: the Import section runs it. */
  "billing.offer": void;
  /** The Lifetime offer has shown itself (`user_settings.lifetime_offer_seen` set); internal: the offer runs it as it shows. */
  "billing.offerShown": void;
  /** Every list, task, tag, link, setting and attachment's metadata as a JSON file (billing spec §5.4; any account, offline too). */
  "data.export": void;
  /** External calendars (spec 2026-11-27 §5.2, ADR 0045): the toolbar's Calendars window (overlay `calendars`). */
  "calendars.open": void;
  /** Shows the welcome tour (the overlay `onboarding`, onboarding spec); writes nothing. */
  "onboarding.open": void;
  /** Marks the welcome tour closed (`user_settings.onboarding_pending` cleared); run first by every way of closing it. */
  "onboarding.done": void;
  /**
   * Adds a calendar (ADR 0084): Google goes to the server's connect route (its consent), absent means Google; Outlook and
   * any other calendar by its link, and iCloud, open the Calendars window on their form. An effect: the data arrives through sync.
   */
  "calendars.connect": { provider?: CalendarSource } | void;
  /** Internal: the form's link, read and connected by the server; with `account` it replaces that link. */
  "calendars.addLink": { url: string; account?: string };
  /** Internal: the form's Apple Account and app-specific password (ADR 0084); one that is connected gets the new password. */
  "calendars.connectICloud": { email: string; password: string };
  /** A calendar link's name (the other services name their calendars themselves). */
  "calendars.rename": { id: string; name: string };
  /** A calendar's switch; the title says what it does ("Show calendar: X" / "Hide calendar: X"). */
  "calendars.toggle": { id: string };
  /** That calendar shown, every other of every account hidden (`⌥`-click in the window). */
  "calendars.showOnly": { id: string };
  "calendars.showAll": void;
  "calendars.hideAll": void;
  /** The shortcut's toggle: hides every calendar while any is shown, else shows the ones its last hide-all hid (remembered on the device). */
  "calendars.toggleAll": void;
  "calendars.setColor": { id: string; hue: Hue };
  /** Fetches now: one account, or every account when none is given (the palette's row). */
  "calendars.refresh": { account?: string };
  /** Asks first, then removes the connection on the server (its rows leave every device through sync). */
  "calendars.disconnect": { account: string };
  /** Internal: a card's or a bar's click opens its event's popover. */
  "event.open": { id: string };
  "account.signOut": void;
  "account.signOutAll": void;
  "account.changePassword": { current: string; password: string };
  "account.link": { provider: ProviderName };
  "account.unlink": { provider: ProviderName };
  "account.requestDelete": void;
  "account.sendDeleteCode": void;
  "account.confirmDelete": { code: string };
  /** M5d A22: the CREATE of an attachment row (internal: the attachments controller supplies it); a data result with `undo: false`. */
  "attachment.create": { attachment: NewAttachment };
  /** M5d A39: the selected image block of the open editor; an effect through `ui.selectedImage`. */
  "attachment.setSize": { size: ImageSize };
  /** M5d A33: the open editor's task takes a file (the picker) or a voice note (the recorder); effects through `ui.attach`. */
  "task.attachFile": void;
  "task.recordVoice": void;
  /** M5d A33: the selected attachment block of the open editor; effects through `ui.selectedAttachment` and `ctx.attachments`. */
  "attachment.open": void;
  "attachment.download": void;
  "attachment.retry": void;
}

export type CommandId = keyof CommandArgs;

export type VoidCommandId = {
  [K in CommandId]: CommandArgs[K] extends void ? K : never;
}[CommandId];

/** The rest arguments of `run(id, ...args)`: none for a void command, else its one argument. */
export type Args<K extends CommandId> = CommandArgs[K] extends void ? [] : [CommandArgs[K]];

/**
 * `'unavailable'`: `when` was false or the command did nothing (null or an empty step). `'paywall'` (billing spec §5.4):
 * the account cannot edit and the command would change data or open an input for it; nothing happened, and
 * `billing.open` runs after this run.
 */
export type RunOutcome = "ran" | "unavailable" | "paywall" | Promise<EffectOutcome>;

/**
 * A key that runs a command with arguments (ADR 0015, M4c spec §5.1): `x` runs `task.toggleDone`
 * on the subject, `d` runs `calendar.view {view: "day"}`.
 */
export interface KeyBinding<K extends CommandId> {
  /** One key of the single-key grammar (`x`, `1`, `alt+ArrowUp`, `Space`); no sequences. */
  shortcut: string;
  /** The cheat sheet's label when the arguments do not resolve now ("Priority: High"). */
  title: string;
  /** The arguments the key runs the command with now; `undefined`: the key is not handled (its default stays). */
  args(ctx: CommandContext): CommandArgs[K] | undefined;
}

export interface Command<K extends CommandId = CommandId> {
  id: K;
  /** Menu label; a function when it follows state ("Complete" / "Mark as not done"). */
  title: string | ((ctx: CommandContext, args: CommandArgs[K]) => string);
  /** Search words for `⌘K`; a function of the arguments when each variant has its own (the settings sections). */
  keywords?: readonly string[] | ((args: CommandArgs[K]) => readonly string[]);
  /** Its rows show in `⌘K` only as answers to a typed query, never in the empty palette's list (settings polish 2026-11-21). */
  searchOnly?: true;
  /** Grammar `[shift+][alt+][mod+]key` (spec §2.5); runs the command with no arguments: the key of a void command. */
  shortcut?: string;
  /**
   * Keys with arguments (ADR 0015), only on a command that takes arguments (a void command uses
   * `shortcut`: a binding's `undefined` args never fire, so the type refuses `keys` there); unique
   * together with every plain `shortcut`.
   */
  keys?: CommandArgs[K] extends void ? never : readonly KeyBinding<K>[];
  /**
   * A held key (keyboard auto-repeat) runs this command's `shortcut` and `keys` again (M4c ruling):
   * navigation and coalesced steps. Any other command ignores a repeated keydown (not handled, the
   * default stays), so holding `x` toggles once.
   */
  repeat?: true;
  danger?: boolean;
  /** Reached only through an effect that asks first (`ctx.run`, ADR 0005) or by the UI that supplies its arguments (task cover R7): never in menus or `⌘K`. */
  internal?: boolean;
  /** Needs the server or the account (ADR 0042): unavailable in the live demo (`ctx.demo`), before `when` is asked. */
  server?: true;
  /**
   * Opens an input, a picker or a question before a data change, or every path of it is one (a draft, a rename field,
   * the file picker, the recorder, a cover or list picker, a delete's question; billing spec §5.4): while the account
   * cannot edit, the runner refuses it before `run` ("paywall"), so nobody types or answers into a dead end. Still
   * available (`⌘K`, menus and keys keep it): pressing it opens the paywall.
   */
  input?: true;
  /** Nobody pressed anything: the app itself wrote (a count). It leaves the undo stack and a notice's "Undo" as they are. */
  background?(args: CommandArgs[K]): boolean;
  when?(ctx: CommandContext, args: CommandArgs[K]): boolean;
  /**
   * The argument sets this command offers as rows right now (ADR 0013): the palette shows one row
   * per variant, titled by `title`, while `when` holds. Must be cheap (a small fixed set or the
   * current subject, never a scan of the store). Without it a command is offered once when its
   * arguments are `void`, never otherwise.
   */
  variants?(ctx: CommandContext): readonly CommandArgs[K][];
  run(ctx: CommandContext, args: CommandArgs[K]): CommandResult;
}

/** A command of any id (the union, so each keeps its own argument type). */
export type AnyCommand = { [K in CommandId]: Command<K> }[CommandId];
