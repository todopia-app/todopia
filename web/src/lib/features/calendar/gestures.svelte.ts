import { isApplePlatform, selecting, type Commands, type SelectionItem } from "../../commands";
import { uuidv7 } from "../../core/id";
import { epochDayOfIso } from "../../core/time";
import { itemKey } from "../../model/calendar";
import {
  directed,
  groupBounds,
  groupMoves,
  groupOffset,
  propose,
  proposeGroup,
  type GestureCtx,
  type GridPoint,
  type GroupMember,
  type HeaderRow,
  type Point,
  type CreatePress,
  type Press,
  type Proposal,
} from "../../model/calendar-gesture";
import type { DragItem, DragMember } from "../../model/drop";
import { createGesture, TOUCH_HOLD_MS, type GestureOutput } from "../../model/gesture";
import { clampHeaderLanes } from "../../model/calendar-view";
import type { TaskCover } from "../../core/pb/todopia/sync/v1/entities_pb";
import { hueOf, type Hue } from "../../model/list";
import { currentOccurrence, isOccurrence, occurrenceTask, seriesOf, type Series } from "../../model/repeat";
import { sameSchedule, scheduleOf, wallOf, type Schedule } from "../../model/schedule";
import type { Preferences } from "../../model/settings";
import { isClosed, isNote, isWontDo } from "../../model/task";
import { isIdentity, NIGHT_HOLD_DELAY_MS, NIGHT_HOLD_MS, pieceOf, yAt, type TimeAxis } from "../../model/time-axis";
import type { SyncEngine, Task } from "../../sync";
import { swallowNextClick, type DropZone, type DropZones } from "../../widgets";
import type { BandEnv, BandHit, BandSession, BandView, Box } from "./band";
import { loadBand, loadedBand } from "./band-chunk";
import { HEADER_PAD, LANE_PX, lookOf, type CalendarHeader, type PriorityTone } from "./calendar-state.svelte";
import { loadedDraft } from "./draft-chunk";
import type RibbonComponent from "./Ribbon.svelte";
import type { RibbonPoint } from "./Ribbon.svelte";

// The calendar's gesture controller (M3b spec §5.2): the DOM half of a calendar gesture. One
// delegated `pointerdown` on the ribbon's scroller decides the `Press` from data attributes (ruling
// R3): a card or bar (`[data-task-item]` holding the `[data-task-id]` button; a zone
// `[data-part="top|bottom|start|end"]`; a bar is inside `[data-header-box]`), an empty header cell
// (the header box), an empty slot (a day column, `[data-date]`, in the grid). `model/gesture`
// decides press / drag / click; at the drag's start the pointer is captured on the scroller
// (windowing may unmount the source), the ribbon is held (no rest, no zoom) and the source is
// dimmed (`sourceId`); then one rAF loop auto-scrolls, converts the pointer (`pointAt`, every frame:
// a jump may move the origin while held), asks `model/calendar-gesture` `propose` and updates the
// ghost when the proposal changed. The drop runs `task.setSchedule` once with a session minted per
// gesture (one undo step each), proposed again at that moment from the current task and the last
// point shown (what was shown is what happens; a task trashed meanwhile gives `none`). It writes
// nothing during a gesture (invariant 12): only the ghost and the source's class change. The
// header's border (§5.6) resizes the header in whole lanes through `Ribbon.previewHeader` and runs
// `calendar.setHeaderLanes` once on the drop.
//
// Touch (§5.3, the two-touch model): a hold never becomes a drag in the same touch. A touch press
// waits for the hold (300 ms; moving past the slop first is the browser's scroll, a tap is the
// native click, and on empty space creates nothing): on empty space the hold opens a draft, on a
// card or bar it LIFTS it (`lifted`; its handles show) and the rest of that touch is ignored. A NEW
// touch on the lifted body or a handle, which are `touch-action: none` (so the browser never scrolls
// it), goes to the core with `hold: false` and moves or resizes like a mouse; the card stays lifted.
// A tap on the lifted body opens the editor (its native click) and lowers it; a press elsewhere, a
// wheel scroll, `Esc` or `lower()` lower it. The controller adds no `touchmove` listener (§8.1).
//
// The drop zone (M3b §6): the sidebar's drag, which `app` hands the same `DropZones` registry, calls
// `zone.over` every frame the pointer is over the ribbon. A sidebar task is a `{kind: "sidebar"}`
// press: the zone holds the ribbon, auto-scrolls it and shares `update`'s proposal and ghost with a
// pointer gesture (a `TaskSession` with no pointer: the drag owns the pointer, the Esc and the
// click swallow). `zone.drop` proposes again at the last point shown and runs `task.setSchedule`
// once with a session minted for it; `leave` (or a drop) releases the hold and the ghost.
//
// Occurrences (M5b spec §6.1, A13, ADR 0017): a card or bar is an item — its root's `data-key` (the
// item key: `sourceId` and `lifted` are keys) and its button's `data-task-id` (the series) and
// `data-occurrence` (a due-mode series' occurrence). A virtual occurrence's gesture starts from
// that occurrence as a task (`occurrenceTask`: the ghost stands on it, `propose` moves it), and the
// drop runs `task.setSchedule` with the occurrence, which detaches it (A14); so does the current
// occurrence's. A completion-mode series' items carry no occurrence and move the series. A sidebar
// task is the series (A37).
//
// The rubber band (multi-selection spec §6.2): a mouse or pen `Shift` press on an empty slot or header
// cell starts no task session: the lazy band chunk (`band.ts`, preloaded by `app` at idle) draws the
// band and hit-tests it; the controller only holds its state (`band`) and hands the hits to `onband`.
// The chunk not loaded yet (the press came before the idle preload): the press waits for it, guarding
// the page's text, and starts the band from where it went down if the button is still down then.
//
// The group drag (multi-selection spec §6.1, D6, D7, D17): a mouse drag of a card's or bar's body that
// is a member of the selected set (`group()`, ≥ 2 items) moves the whole set by one rigid
// offset (`model/calendar-gesture` `groupOffset`: days for all, minutes for timed members, clamped so
// no single-day timed member leaves its day; a timed grab over the header changes the days only). At
// its start the members are dimmed (`groupSources`) and the visible members' rects are measured once
// against the two overlays by the band chunk (`groupBoxes`, at once or when the chunk lands; `group`:
// `cards`, `bars`); each frame only the offset changes (`dx`, `barDx`, `dy`: one wrapper `transform`
// per overlay, the chunk's `GroupGhost`), and at a new step the members' `ghosts`, drawn as a lone drag's. The drop proposes again from the
// members' current schedules (`proposeGroup`) and runs one `task.setSchedule {items, session, skipped}`
// (one undo step; occurrences detach, header keys and follows are the command's), `skipped` counting
// the unscheduled members it leaves out. An offset some member cannot take (a spring-forward gap) is
// refused whole. Resize and stretch zones, a touch, a pen and a non-member press stay single.
//
// Off the calendar (calendar-to-sidebar spec): a card's or bar's body move whose pointer is outside the
// ribbon over another feature's zone of the same registry (`zones`; never the calendar's own) hands the
// task over as `{kind: "task", id, offCalendar: true}`: the calendar neither edge-scrolls nor proposes,
// its ghost hides (the source stays dimmed), the zone's `over` runs every frame and, for a zone that wants
// the source's ghost (`DropZone.ghost: "source"`, the sidebar), `floating` is a copy of the task's row at the
// pointer. Back over the ribbon the zone is left; a drop over it is the zone's `drop` (its one command).
// A group drag hands over only its grabbed card (`task.unscheduleTo` has no set form; one drop = one
// command): over such a zone the group's ghosts hide, only the grabbed member stays dimmed, and the zone
// receives the grabbed task alone (no `group`); back over the ribbon the set's ghosts return.
//
// ⌥-drag (duplicate tasks spec §6.1–6.2, ADR 0025): a mouse drag of a card's or bar's body with ⌥ held
// (pointer events, and window `keydown` / `keyup` of `Alt` in the capture phase, prevented: a press or
// release with a still pointer switches at the next frame) is a copy (`copying`): proposals are made with
// `GestureCtx.copy`, the pointer is the theme's copy arrow, the source is not dimmed (`sourceId` and
// `groupSources` are empty) and the drop runs one `task.duplicate {items, to: {kind: "calendar", header?}}`
// instead of the move. Resize, stretch and draw never copy. The one-minute step is ⌘ (Ctrl off Apple) held
// during the drag (`fine`). Across the two (§6.4): the sidebar's drag passes ⌥ to the zone's `over` / `drop`
// (`copy`: a sidebar task or set is copied at the slot), and the hand-over passes the session's copy state
// to the foreign zone every frame and at the drop (the sidebar then copies without a date).
//
// Across a collapsed night (spec 2026-11-30 §5): proposals are made on the axis the ribbon shows (`GestureCtx.axis`, with
// `nightFrom`, the pointer's last minute off the strips), so nothing lands wholly hidden. A grid gesture's pointer resting
// on a strip for `NIGHT_HOLD_MS` opens the night under it (`Ribbon.showAxis`, anchored at the strip's top, and
// `setNightOpen(true)`): the gesture goes on on the open axis. While it counts, `nightHold` names the strip's piece (the
// strip draws its fill). When it ends (a drop or a cancel) a night it opened collapses again as the ribbon is released,
// anchored at what was dropped (a cancel, or a drop that changes nothing, at the strip's top again). The hold is the only
// way a gesture opens the night (owner 2026-11-30): passing over a strip, or dragging an item drawn across one, never
// does (its ghost's strip part is drawn compressed). A press on a strip is no draw until the pointer leaves it (then it
// draws from the edge it left by), or the night opens under it.

/** What a calendar gesture uses of the ribbon (M3b §5.5): it never reads `scrollLeft`, `colW` or `--px-per-min` itself. */
export type RibbonApi = Pick<RibbonComponent, "hold" | "pointAt" | "autoScroll" | "geometry" | "scroller" | "previewHeader" | "showAxis">;

/** A proposal the ghost can draw. */
export type Shown = Exclude<Proposal, { kind: "none" }>;

export interface GhostState {
  /** The current proposal, or the last allowed one while the current is `none`. */
  proposal: Shown;
  /** False while the current proposal is `none` (drawn as "not allowed"; a drop does nothing). */
  allowed: boolean;
  hue: Hue;
  /** The task's priority tone (the checkbox's border, as the card's), none for a create or no priority. */
  tone?: PriorityTone;
  /** The task's cover and whether it is a series, drawn as its card draws them. */
  cover?: TaskCover;
  repeats?: boolean;
  /** A closed task's mark, drawn as its card draws it: the check (done) or the ✕ (won't do). */
  mark?: "check" | "cross";
  /** The task's title ("" for a create). */
  title: string;
  /** The ribbon's geometry this frame (the same object while nothing in it changed, so the ghost glides only within one): the moving ghost is placed by `transform` in px from it (ruling R4), a minute's y on the axis shown. */
  geo: { origin: number; colW: number; pxPerMin: number; axis: TimeAxis };
  /** A sidebar set's size over the drop zone (≥ 2: the ghost's badge), else undefined. */
  count?: number;
}

/** How a dragged task's ghost looks: its card's look, read when the drag starts. */
type Face = Pick<GhostState, "hue" | "title" | "tone" | "cover" | "repeats" | "mark">;

/**
 * A group drag as drawn: the visible members' boxes measured at its start — `cards` in px of the body
 * overlay, `bars` of the header overlay — and the offset in px that moves each overlay's boxes now
 * (`dx` / `dy` for the cards, `barDx` for the bars; a re-anchoring or a window change is in them).
 */
export interface GroupView {
  cards: readonly Box[];
  bars: readonly Box[];
  dx: number;
  dy: number;
  barDx: number;
  allowed: boolean;
  /**
   * The visible members' ghosts by key, each its card at the schedule it would land on: one map while the offset and the
   * geometry (`geo`) stay as they are.
   */
  ghosts: ReadonlyMap<string, GhostState>;
  geo: GhostState["geo"];
  /**
   * A collapsed night at the measure or now (spec 2026-11-30 §3.2): the cards are placed per member on the axis shown
   * (`axis`, `pxPerMin`, the offset's `minutes`) from their wall minutes (`spans`, by key, with the box's own insets
   * from its minutes' y), and `dy` is not applied; undefined on the identity (one uniform `dy`, today's path).
   */
  night?: { axis: TimeAxis; pxPerMin: number; minutes: number; spans: ReadonlyMap<string, CardSpan> };
}

/** A group member's card as measured: its wall minutes, and its box's top and bottom less their y on the axis it was measured on. */
export interface CardSpan {
  start: number;
  end: number;
  top: number;
  bottom: number;
}

export interface GestureController {
  /** The current ghost while gesturing (undefined otherwise); `Ghost.svelte` renders it. */
  readonly ghost: GhostState | undefined;
  /** The item key of the card or bar that is the gesture's source (dimmed in place; none while copying). */
  readonly sourceId: string | undefined;
  /** The lifted item's key (touch, §5.3): its card or bar is raised with handles, and a new touch on it drags without a hold. */
  readonly lifted: string | undefined;
  /** The rubber band while it draws (multi-selection §6.2): its box in px of the scroller's box and the item keys under it. */
  readonly band: BandView | undefined;
  /** A group drag's ghosts (multi-selection §6.1): the visible members' boxes and the offset that moves them, or undefined. */
  readonly group: GroupView | undefined;
  /** The item keys of a group drag's members (dimmed in place), empty otherwise and while copying. */
  readonly groupSources: ReadonlySet<string>;
  /** A ⌥-drag copies (the scroller's `--cursor-copy`). */
  readonly copying: boolean;
  /**
   * The collapsed night's piece a gesture's pointer rests on while the hold that opens it counts (`NIGHT_HOLD_MS`), else
   * undefined (spec 2026-11-30 §5, owner 2026-11-30): `NightStrip` draws that strip's fill. The open itself is the
   * controller's timer, so it happens whether or not the night chunk has landed.
   */
  readonly nightHold: number | undefined;
  /** Called with a create's schedule on its drop, or on a click on an empty slot or header cell: `Calendar` opens its draft. */
  ondraft?: (schedule: Schedule) => void;
  /** Called with the draft's new schedule when a drag of the draft drops: `Calendar` moves it there, its title kept. */
  ondraftmove?: (schedule: Schedule) => void;
  /** The open draft is being dragged (it dims in place; the calendar shows `cursor: grabbing`). */
  readonly draftMoving: boolean;
  /** The calendar's drop zone for the sidebar's drag (`widgets/drag` `DropZones`): `Calendar` registers it. */
  readonly zone: DropZone<DragItem>;
  /** The task's floating row copy while a body move is over another feature's zone that wants the source's ghost (viewport px, top-left). */
  readonly floating: { x: number; y: number; width: number; id: string } | undefined;
  /** Ends a gesture (or a pending press) without a drop. */
  cancel(): void;
  /** Lowers the lifted card or bar, if any (`Calendar`: a view change, its task leaving the calendar). */
  lower(): void;
  /** `cancel()`, and presses are ignored from now on. */
  dispose(): void;
}

export interface GestureOptions {
  ribbon(): RibbonApi | undefined;
  engine: SyncEngine;
  commands: Commands;
  /** The device zone (the grid's wall clock). */
  zone(): string;
  prefs(): Preferences;
  /** An editor (popover or dialog) is open (ruling R1): a click that began while it was open only closes it. */
  editorOpen(): boolean;
  /** The header's layout as drawn (header order, ADR 0021: a bar's drop places are the bars of its start group). */
  header(): CalendarHeader;
  /** The most lanes the header needs now (its lanes in use and a free one): a border drag stops there. */
  headerMaxLanes(): number;
  /** A rubber band released over items: the items it crossed (`Calendar` adds them to the selection). */
  onband?(hits: readonly BandHit[]): void;
  /** The selected set (≥ 2 items) and its item keys, or undefined: a drag of a member's body moves them all (§6.1). */
  group?(): { items: readonly SelectionItem[]; keys: ReadonlySet<string> } | undefined;
  /** The app's drop-zone registry (the calendar's own zone is in it): a body move hands the task to another feature's zone. */
  zones?: DropZones<DragItem>;
  /** The open draft, if any: a mouse or pen drag of its body moves it (UI state: no command, no undo step). */
  draft?(): { schedule: Schedule; title: string } | undefined;
  /** Opens or collapses the night (`CalendarView.setNightOpen`, transient): a gesture's hold to open, and its collapse at the end. */
  setNightOpen?(open: boolean): void;
}

/**
 * A press that starts in one of these never starts a gesture: their own click wins (the checkbox,
 * the corner's toggle; ruling R3).
 */
const NO_GESTURE_SELECTOR = "input, label, [role=checkbox], button[data-no-gesture]";

const NONE: Proposal = { kind: "none" };
const NO_KEYS: ReadonlySet<string> = new Set();

/** What every gesture session has: the pointer, the scroller, the hold and the teardown. */
interface SessionBase {
  pointerId: number;
  scroller: HTMLElement;
  /** An editor was open at this press's `pointerdown`. */
  editorOpen: boolean;
  /** A touch press. */
  touch: boolean;
  /** A pen press: never a group drag (the app selection holds a pen press and collapses the set on its release). */
  pen?: boolean;
  /** A touch press that waits for the hold (not on the lifted card or the header's border); its timer. */
  hold: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Where the press went down (client px): the drag's first movement is measured from it. */
  downX: number;
  downY: number;
  /** The latest pointer position (client px); ⌥ held (pointer events and `Alt` keys); ⌘ / Ctrl held at the last pointer event (the one-minute step). */
  x: number;
  y: number;
  alt: boolean;
  fine?: boolean;
  frame: number;
  /** The ribbon's hold, released at the end. */
  release: (() => void) | undefined;
  /**
   * A mouse or pen drag lost the scroller's capture: the button may have gone up with no
   * `pointerup` (Chrome does this: the owner's logs) or still be down. Meanwhile the drag is
   * frozen (no auto-scroll, no new point: the drop is at the last point shown), and the next
   * pointer event of any kind decides (`unseenRelease`).
   */
  lost: boolean;
  cleanups: (() => void)[];
}

/** The calendar item a press is on (M5b): its key, and a due-mode series' occurrence, `virtual` for a later one. */
interface PressedItem {
  key: string;
  occ?: string;
  virtual: boolean;
}

/** A press on a card, bar or empty space: a move, resize or create. */
interface TaskSession extends SessionBase {
  kind: "task";
  press: Press;
  /** The card or bar pressed (undefined for empty space and for a sidebar task). */
  item: PressedItem | undefined;
  /** A virtual occurrence's task, made once per state of its series (`seriesOf` is memoized). */
  occTask: { series: Series; task: Task | undefined } | undefined;
  /** `task.setSchedule`'s session for this gesture (its own undo step). */
  session: string;
  /**
   * The press began on a lifted card's or bar's handle (`[data-handle]`): a resize however the
   * finger first moves (`directed` is for the 6 px mouse zones only).
   */
  handle: boolean;
  /** The inputs of the last proposal (it is recomputed only when one changes). */
  point: Point | undefined;
  task: Task | undefined;
  snap: boolean;
  copy?: boolean;
  look: Face;
  /** The last allowed proposal (what the ghost draws). */
  shown: Shown | undefined;
  allowed: boolean;
  /** A group drag (decided at the drag's start), else undefined. */
  group: GroupDrag | undefined;
  /** A selected set dragged from the sidebar over the drop zone (`DragItem.group`): scheduled together at the slot, no header place. */
  set?: readonly DragMember[];
  /** The set's live members at the drag's entry (the ghost's badge when ≥ 2). */
  count?: number;
  /** Where the press grabbed the floating row copy (px from its top-left), for a card or bar. */
  grab: { dx: number; dy: number };
  /** Another feature's zone the pointer is over (calendar-to-sidebar spec), and the item it was handed. */
  away: DropZone<DragItem> | undefined;
  off: DragItem | undefined;
  /** The axis the last proposal was made on (a hold to open changes it under a still pointer). */
  axis?: TimeAxis;
  /** The pointer's last minute off the collapsed strips (`GestureCtx.nightFrom`). */
  nightFrom?: number;
  /** The hold-to-open timer while the pointer rests on a strip. */
  nightTimer?: ReturnType<typeof setTimeout>;
  /** Delays showing `nightHold` until the pointer actually rests on a strip, so passing through to the header never flashes it. */
  nightVisualTimer?: ReturnType<typeof setTimeout>;
  /** This gesture's hold opened the night (it collapses again when the gesture ends), and the minute to anchor that at. */
  autoNight?: boolean;
  nightAnchor?: number;
  /** Space held mid-create (macOS's screenshot rectangle): the press and the point proposed from when it went down. */
  space?: { base: CreatePress; from: Point };
}

/** A group drag's state: the set at its start, the press, the grabbed member, the members' minute bounds, the last allowed offset, the boxes and the geometry they were measured at. */
interface GroupDrag {
  items: readonly SelectionItem[];
  press: Extract<Press, { kind: "card" | "bar" }>;
  grabbed: GroupMember;
  members: GroupMember[];
  /** The members' item keys (the dimmed sources). */
  keys: ReadonlySet<string>;
  bounds: readonly [number, number];
  offset: { days: number; minutes: number };
  /** The last offset checked against every member (`groupMoves`, "days minutes"; "" before the first), and whether all of them take it. */
  tried: string;
  ok: boolean;
  cards: Box[];
  bars: Box[];
  /** The boxes' members as drawn, and what they were drawn for ("" before the measure). */
  faces: Map<string, Face>;
  ghosts: ReadonlyMap<string, GhostState>;
  drawn: string;
  geo: GhostState["geo"] | undefined;
  origin: number;
  from: number;
  /** The cards' wall minutes and insets (`CardSpan`), and the axis they were measured on. */
  spans: Map<string, CardSpan>;
  measured: TimeAxis | undefined;
}

/** The geometry as ghosts keep it: `was` itself while nothing in it changed, so a ghost glides only within one. */
function keptGeo(was: GhostState["geo"] | undefined, g: GhostState["geo"]): GhostState["geo"] {
  if (was && was.origin === g.origin && was.colW === g.colW && was.pxPerMin === g.pxPerMin && was.axis === g.axis) return was;
  return { origin: g.origin, colW: g.colW, pxPerMin: g.pxPerMin, axis: g.axis };
}

/** The floating row copy's width (px): a sidebar row's, about. */
const FLOAT_W = 280;


/**
 * A drag of the header's bottom border (M3b §5.6, ruling P1): controller-local, not a `Press`.
 * The pointer's y, from where it went down, moves the border in whole lanes.
 */
interface BorderSession extends SessionBase {
  kind: "border";
  /** The header's visible height at the press (expanded included), px. */
  startPx: number;
  /** The pointer's y at the press. */
  downY: number;
  /** The lanes shown now, or undefined while the height is the starting one. */
  lanes: number | undefined;
  /** The most lanes it can show (`headerMaxLanes()` at the press): a taller header would only add empty lanes. */
  maxLanes: number;
}

type Session = TaskSession | BorderSession;

const samePoint = (a: Point, b: Point): boolean =>
  a.area === b.area && a.day === b.day && (a.area === "header" ? a.y === (b as typeof a).y : a.minute === (b as GridPoint).minute);

type Place = Extract<Shown, { kind: "change" }>["place"];
const samePlace = (a: Place, b: Place): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.day === b.day &&
    a.after === b.after &&
    a.y === b.y &&
    a.shifts.length === b.shifts.length &&
    a.shifts.every((s, i) => s.key === b.shifts[i]!.key && s.dy === b.shifts[i]!.dy));

const sameShown = (a: Shown, b: Shown): boolean =>
  a.kind === b.kind &&
  (a.kind === "draft" || (a.id === (b as typeof a).id && samePlace(a.place, (b as typeof a).place))) &&
  sameSchedule(a.schedule, b.schedule);

/**
 * The lanes a border drag shows with the pointer at `y`: whole lanes from the starting height
 * (clamped to 1–`maxLanes`), or undefined while that is the starting count (the drop then does nothing).
 */
function lanesAt(b: BorderSession, y: number): number | undefined {
  const start = Math.round((b.startPx - HEADER_PAD) / LANE_PX);
  const lanes = Math.min(Math.max(b.maxLanes, start), clampHeaderLanes(Math.round(start + (y - b.downY) / LANE_PX)));
  return lanes === start ? undefined : lanes;
}

/** A ribbon point as a grid point: the header is minute 0 of its day; `outside` is its nearest grid point (ruling T4-1). */
const gridOf = (p: RibbonPoint): GridPoint =>
  p.area === "header" ? { area: "grid", day: p.day, minute: 0 } : { area: "grid", day: p.day, minute: p.minute };

/**
 * The pointer as `propose` takes it for this press. A slot create and a card's top / bottom
 * resize stay in the grid: over the header the pointer is minute 0 of that day (ruling T2-4,
 * clamped at 00:00). A card or bar body keeps the header (that is how the kind changes).
 */
function pointFor(press: Press, p: RibbonPoint): Point {
  const gridOnly = press.kind === "slot" || (press.kind === "card" && press.part !== "body");
  if (p.area === "header" && !gridOnly) return { area: "header", day: p.day };
  return gridOf(p);
}

/** The calendar item a card or bar press is on: `data-key` on its root, `data-occurrence` on its button. */
function itemAt(target: Element): PressedItem | undefined {
  const root = target.closest<HTMLElement>("[data-task-item]");
  const button = root?.querySelector<HTMLElement>("[data-task-id]");
  const key = root?.dataset.key;
  if (!button || key === undefined) return undefined;
  const occ = button.dataset.occurrence;
  return { key, occ, virtual: key !== button.dataset.taskId };
}

/** Where a press grabbed its card or bar, as the floating row copy keeps it (inside the copy's width, near its top). */
function grabOf(target: Element, e: PointerEvent): { dx: number; dy: number } {
  const r = target.closest("[data-task-item]")?.getBoundingClientRect();
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  return r ? { dx: clamp(e.clientX - r.left, 12, FLOAT_W - 12), dy: clamp(e.clientY - r.top, 8, 20) } : { dx: 12, dy: 12 };
}

/** A press on a collapsed night's strip (an empty slot whose point is on it, `nightPiece`). */
const onStrip = (p: Press): p is Extract<Press, { kind: "slot" }> => p.kind === "slot" && p.at.nightPiece !== undefined;

/** The press under a `pointerdown` target at ribbon point `p`, or undefined when nothing there is a gesture source. */
function pressAt(target: Element, p: RibbonPoint): Press | undefined {
  const item = target.closest("[data-task-item]");
  if (item) {
    // The checkbox's surroundings belong to the card, not to the slot under it.
    const id = target.closest<HTMLElement>("[data-task-id]")?.dataset.taskId;
    if (!id) return undefined;
    const part = target.closest<HTMLElement>("[data-part]")?.dataset.part;
    if (item.closest("[data-header-box]")) {
      return { kind: "bar", id, part: part === "start" || part === "end" ? part : "body", at: { area: "header", day: p.day } };
    }
    return { kind: "card", id, part: part === "top" || part === "bottom" ? part : "body", at: gridOf(p) };
  }
  if (target.closest("[data-header-box]")) return { kind: "headerCell", at: { area: "header", day: p.day } };
  if (p.area === "grid" && target.closest("[data-date]")) return { kind: "slot", at: p };
  return undefined;
}

export function createGestures(o: GestureOptions): GestureController & { attach(scroller: HTMLElement): () => void } {
  const gesture = createGesture();
  const apple = isApplePlatform();
  let session: Session | undefined;
  let disposed = false;
  /** `editorOpen()` at the latest `pointerdown`, read in the capture phase before the editor's own outside press closes it. */
  let openAtDown = false;
  /** Disarms the click swallow an Esc armed, if any (`armRelease`). */
  let disarmRelease = () => {};

  let ghost = $state.raw<GhostState | undefined>(undefined);
  let band = $state.raw<BandView | undefined>(undefined);
  let groupView = $state.raw<GroupView | undefined>(undefined);
  let groupSources = $state.raw<ReadonlySet<string>>(NO_KEYS);
  /** The rubber band's session, from its pointerdown to its release. */
  let banding: BandSession | undefined;
  let floating = $state.raw<{ x: number; y: number; width: number; id: string } | undefined>(undefined);
  let sourceId = $state<string | undefined>(undefined);
  /** The collapsed piece a gesture's pointer rests on while its hold counts (`watchNight` / `stopHold`). */
  let nightHold = $state<number | undefined>(undefined);
  /** Runs a change drop's command. */
  const runChange = (s: TaskSession, out: Extract<Shown, { kind: "change" }>): void => {
    if (out.place !== undefined) o.commands.run("task.headerMove", headerMoveArgs(s, out, out.place));
    else o.commands.run("task.setSchedule", scheduleArgs(s, out));
  };
  let copying = $state(false);
  let draftMoving = $state(false);
  /** The lifted task (touch, §5.3): calendar UI state, never written to the store. */
  let liftedId = $state<string | undefined>(undefined);
  /** The scroller `attach` was given (the lifted card's wheel listener goes there). */
  let attached: HTMLElement | undefined;
  /** Removes the lifted card's listeners (`lift`). */
  let unlift = () => {};
  /** Disarms what `armHeld` armed, if anything. */
  let disarmHeld = () => {};

  /** Lowers the lifted card or bar, if any. */
  const lower = () => {
    unlift();
    unlift = () => {};
    liftedId = undefined;
  };

  /**
   * Lifts the card or bar of the item `itemKey` (one at a time). While lifted, `Esc` and a wheel
   * scroll of the ribbon lower it (a touch scroll starts with a press elsewhere, which lowers it in
   * `attach`'s listener). Not a scroll event: the controller's own auto-scroll during a handle drag, the
   * ribbon's settle and re-anchoring after it, and the browser's scroll in the rest of the touch
   * that lifted it all scroll without lowering it.
   */
  const lift = (itemKey: string) => {
    lower();
    liftedId = itemKey;
    const key = (e: KeyboardEvent) => {
      // Esc during a drag cancels the drag first (its own listener); the card stays lifted. With the
      // editor open the Esc still reaches it; else it is consumed, so the shell's fallback does not
      // also close a side panel (M5a R16).
      if (e.key !== "Escape" || gesture.state === "dragging") return;
      if (!o.editorOpen()) e.preventDefault();
      lower();
    };
    // Ctrl / ⌘ + wheel is the zoom, not a scroll.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) lower();
    };
    const scroller = attached;
    window.addEventListener("keydown", key, true);
    scroller?.addEventListener("wheel", wheel, { passive: true });
    unlift = () => {
      window.removeEventListener("keydown", key, true);
      scroller?.removeEventListener("wheel", wheel);
    };
  };

  /**
   * After a hold lifted a card or opened a draft, the rest of that touch is ignored, but a browser
   * may still send a click for it (a hold under its long-press time is a tap to it) with its
   * compatibility mouse events (Chromium does, the e2e shows): the click would open the editor on the
   * lifted card, the mousedown would take the focus out of a draft's field the finger is not on (a
   * header draft sits in the first lane), and a long press may raise a context menu. So,
   * until the next press (or key), clicks are swallowed and `mousedown` / `contextmenu` prevented
   * (none of them is a pointer event: a later press always starts with a `pointerdown`).
   */
  const armHeld = () => {
    disarmHeld();
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const prevent = (e: Event) => e.preventDefault();
    const next = () => disarmHeld();
    window.addEventListener("click", swallow, true);
    window.addEventListener("mousedown", prevent, true);
    window.addEventListener("contextmenu", prevent, true);
    window.addEventListener("pointerdown", next, true);
    window.addEventListener("keydown", next, true);
    disarmHeld = () => {
      window.removeEventListener("click", swallow, true);
      window.removeEventListener("mousedown", prevent, true);
      window.removeEventListener("contextmenu", prevent, true);
      window.removeEventListener("pointerdown", next, true);
      window.removeEventListener("keydown", next, true);
      disarmHeld = () => {};
    };
  };

  /**
   * The task a session moves: the pressed task, or for a virtual occurrence that occurrence as a
   * task (undefined once it is no occurrence: advanced, skipped or its rule changed meanwhile).
   */
  const taskOf = (s: TaskSession): Task | undefined => {
    const press = s.press;
    if (press.kind !== "card" && press.kind !== "bar" && press.kind !== "sidebar") return undefined;
    const task = o.engine.tasks.get(press.id);
    const item = s.item;
    if (!item?.virtual || item.occ === undefined || task === undefined) return task;
    const series = seriesOf(task);
    if (series === undefined) return undefined;
    if (s.occTask?.series !== series) {
      const occ = item.occ;
      s.occTask = { series, task: isOccurrence(task, occ) ? occurrenceTask(task, epochDayOfIso(occ)!) : undefined };
    }
    return s.occTask.task;
  };

  /**
   * The proposals' context; with the session, its night: the axis its last point was read on (`s.axis`, the ribbon's
   * `geometry().axis` that `update` already read: no second read per proposal) and the side it came from (`nightFrom`).
   */
  const ctx = (snap: boolean, click: boolean, copy?: boolean, s?: TaskSession): GestureCtx => ({
    snap,
    copy,
    zone: o.zone(),
    defaultDurationMin: o.prefs().defaultDurationMin,
    click,
    headerRows,
    headerFloor,
    axis: s?.axis,
    nightFrom: s?.nightFrom,
  });

  /** The header lanes' box (`HeaderLanes`), whose visible top a header point's `y` is measured from. */
  const headerBox = () => attached?.querySelector<HTMLElement>("[data-header-box]") ?? undefined;

  /**
   * The bars of the start group of `startDay` that `column` shows, top to bottom, in px from the lanes'
   * visible top (the box may be scrolled): read from the header's layout, never from bar elements.
   */
  const headerRows = (startDay: number, column: number): HeaderRow[] => {
    const h = o.header();
    const col = column - h.range.from;
    const scrolled = headerBox()?.scrollTop ?? 0;
    const rows: HeaderRow[] = [];
    for (const lane of h.lanes) {
      const item = h.items.get(lane.id);
      // An external event's bar is no drop row (ADR 0045): a header move places a task among tasks.
      if (item === undefined || item.event || item.from !== startDay || col < lane.startCol || col >= lane.startCol + lane.span) continue;
      const top = lane.lane * LANE_PX - scrolled;
      rows.push({ key: item.id, task: item.task, top, bottom: top + LANE_PX });
    }
    return rows.sort((a, b) => a.top - b.top);
  };

  /** The top of the first lane below the bars of start groups before `startDay` in `column` (px from the lanes' visible top). */
  const headerFloor = (startDay: number, column: number): number => {
    const h = o.header();
    const col = column - h.range.from;
    let lanes = 0;
    for (const lane of h.lanes) {
      const item = h.items.get(lane.id);
      if (item !== undefined && item.from < startDay && col >= lane.startCol && col < lane.startCol + lane.span) lanes = Math.max(lanes, lane.lane + 1);
    }
    return lanes * LANE_PX - (headerBox()?.scrollTop ?? 0);
  };

  /** A move into the header (a bar's or card's body, a sidebar task) carries the pointer's `y` from the lanes' visible top: its place (ADR 0021). */
  const withY = (press: Press, point: Point, clientY: number): Point => {
    const moves = press.kind === "sidebar" || ((press.kind === "bar" || press.kind === "card") && press.part === "body");
    if (point.area !== "header" || !moves) return point;
    const box = headerBox();
    return box ? { ...point, y: clientY - box.getBoundingClientRect().top } : point;
  };

  /** A ⌥-drag copies: a mouse move of a card's or bar's body (never a resize, a draw, a touch or a pen), or a zone visit with `copy` (the drag's `alt`). */
  const copies = (s: TaskSession) => s.alt && !s.touch && !s.pen && (s.press.kind === "sidebar" || ((s.press.kind === "card" || s.press.kind === "bar") && s.press.part === "body"));

  /** The hold to open stops: the pointer left the strip, the session was handed over or lost its capture, or it ended. */
  const stopHold = (s: TaskSession) => {
    clearTimeout(s.nightTimer);
    s.nightTimer = undefined;
    clearTimeout(s.nightVisualTimer);
    s.nightVisualTimer = undefined;
    nightHold = undefined;
  };

  /**
   * The night under a task gesture's pointer (spec 2026-11-30 §5): its last minute off the strips (`nightFrom`), the
   * hold that opens the night while it rests on a strip in the grid (`nightHold` names that strip's piece after
   * `NIGHT_HOLD_DELAY_MS`, so passing through a strip on the way to the all-day header never flashes it), and a press
   * on a strip, which proposes nothing (false) until the pointer leaves the strip — then it draws from the edge it
   * left by — or the night opens under it (then from where the pointer is).
   */
  const watchNight = (s: TaskSession, r: RibbonApi, at: RibbonPoint): boolean => {
    const resting = at.area !== "header" && at.nightPiece !== undefined;
    if (at.area !== "header" && !resting) s.nightFrom = at.minute;
    if (resting && at.area === "grid" && o.setNightOpen) {
      if (s.nightTimer === undefined) {
        const piece = at.nightPiece!;
        s.nightTimer = setTimeout(() => holdOpen(s), NIGHT_HOLD_MS);
        s.nightVisualTimer = setTimeout(() => {
          s.nightVisualTimer = undefined;
          if ((session !== s && zoned !== s) || s.lost || s.away) return;
          nightHold = piece;
        }, NIGHT_HOLD_DELAY_MS);
      } else if (nightHold !== undefined && nightHold !== at.nightPiece) {
        nightHold = at.nightPiece;
      }
    } else if (s.nightTimer !== undefined || s.nightVisualTimer !== undefined) {
      stopHold(s);
    }
    const p = s.press;
    if (!onStrip(p)) return true;
    if (resting) return false;
    const axis = r.geometry().axis;
    const piece = axis.pieces[p.at.nightPiece!];
    const minute = at.area === "header" ? 0 : at.minute;
    const from = !axis.collapsed || !piece ? minute : minute < piece.from ? piece.from : piece.to;
    s.press = { kind: "slot", at: { area: "grid", day: p.at.day, minute: from } };
    return true;
  };

  /**
   * The pointer rested on a strip for the hold: the night opens under it, the strip's top kept on screen, and the gesture
   * goes on on the open axis. The strip's top is also where a cancel (or a drop that changes nothing) collapses it again,
   * so the view returns to where it was; only a drop's `anchorAt` replaces it.
   */
  const holdOpen = (s: TaskSession) => {
    s.nightTimer = undefined;
    clearTimeout(s.nightVisualTimer);
    s.nightVisualTimer = undefined;
    nightHold = undefined;
    const r = o.ribbon();
    if (!r || (session !== s && zoned !== s) || s.lost || s.away) return;
    const at = r.pointAt(s.x, s.y);
    const axis = r.geometry().axis;
    if (at.area !== "grid" || at.nightPiece === undefined || !axis.collapsed) return;
    const top = axis.pieces[at.nightPiece]!.from;
    s.autoNight = true;
    s.nightAnchor = top;
    r.showAxis({ pieces: axis.pieces, collapsed: false }, top);
    o.setNightOpen?.(true);
    update(s, r);
  };

  /**
   * Where a night this gesture opened is anchored when it collapses (`nightAnchor`): a minute of the dropped card that
   * stays visible (its start, else the night's end inside it), else its start (on the strip, whose chip counts it). A
   * draft wholly inside the night keeps it open: its field is being typed in.
   */
  const anchorAt = (s: TaskSession, schedule: Schedule | undefined, draft: boolean) => {
    const axis = o.ribbon()?.geometry().axis;
    if (!s.autoNight || !axis || schedule?.kind !== "timed") return;
    const w = wallOf(schedule, o.zone());
    if (!w.startDay.equals(w.endDay)) return;
    const shut: TimeAxis = { pieces: axis.pieces, collapsed: true };
    const i = pieceOf(shut, w.startMinute);
    const p = i === null ? undefined : shut.pieces[i]!;
    if (p && w.endMinute <= p.to && draft) s.autoNight = false;
    else s.nightAnchor = p && w.endMinute > p.to ? p.to : w.startMinute;
  };

  /**
   * A night this gesture opened collapses again, after the ribbon's release (its open state, waiting there, changes
   * nothing), at `nightAnchor`; the open state follows. Nothing to do once the night is gone (turned off meanwhile).
   */
  const closeNight = (s: TaskSession) => {
    stopHold(s);
    if (!s.autoNight) return;
    s.autoNight = false;
    const r = o.ribbon();
    const axis = r?.geometry().axis;
    if (!r || !axis || axis.collapsed || axis.pieces.length === 0) return;
    r.showAxis({ pieces: axis.pieces, collapsed: true }, s.nightAnchor);
    o.setNightOpen?.(false);
  };

  /** Converts the pointer, proposes again when an input changed, and moves the ghost when what it draws changed. */
  const update = (s: Session, r: RibbonApi): void => {
    if (s.kind === "border") return updateBorder(s, r);
    const at = r.pointAt(s.x, s.y);
    if (!watchNight(s, r, at)) return;
    let p = s.press;
    const copy = (copying = copies(s));
    if (s.group) return updateGroup(s, s.group, r, copy, at);
    let point = s.set ? pointFor(p, at) : withY(p, pointFor(p, at), s.y);
    // Space held mid-create: the drawn task follows the pointer, its size kept (`space-keys`, in the draft chunk).
    if (s.space) {
      point = loadedDraft()?.spaced(s, point) ?? point;
      p = s.press;
    }
    const task = taskOf(s);
    const snap = !s.fine;
    const g = r.geometry();
    let changed = false;
    if (!s.point || !samePoint(point, s.point) || task !== s.task || snap !== s.snap || copy !== s.copy || g.axis !== s.axis) {
      changed = copy !== s.copy || g.axis !== s.axis;
      s.point = point;
      s.task = task;
      s.snap = snap;
      s.copy = copy;
      s.axis = g.axis;
      const next = propose(p, task, point, ctx(snap, false, copy, s));
      // A set is allowed while any member would change (the grabbed one may already be there): the drop's own rule.
      const allowed = next.kind !== "none" || (s.set !== undefined && setItems(s, s.set, point).items.length > 0);
      if (next.kind !== "none" && (!s.shown || !sameShown(next, s.shown))) {
        s.shown = next;
        changed = true;
      } else if (next.kind === "none" && !copy && (p.kind === "card" || p.kind === "bar")) {
        // Returning the pointer to the task's own starting slot yields `none` from `propose` so dropping writes
        // nothing; snap the ghost back to `standing(s)` instead of leaving it stranded one step away (which made
        // dragging through the origin skip over it). `copy: true` still rejects genuinely invalid spots.
        const back = propose(p, task, point, ctx(snap, false, true, s));
        const home = back.kind === "change" ? standing(s) : undefined;
        if (home && (!s.shown || !sameShown(home, s.shown))) {
          s.shown = home;
          changed = true;
        }
      }
      if (allowed !== s.allowed) {
        s.allowed = allowed;
        changed = true;
      }
    }
    if (!s.shown) return;
    const geo = keptGeo(ghost?.geo, g);
    if (!changed && geo === ghost?.geo) return;
    ghost = {
      proposal: s.shown,
      allowed: s.allowed,
      ...s.look,
      geo,
      count: s.count !== undefined && s.count > 1 ? s.count : undefined,
    };
  };

  /** A task's look as its ghost keeps it for the whole drag. */
  const faceOf = (id: string): Face => {
    const t = o.engine.tasks.get(id);
    return { ...lookOf(o.engine, id), mark: t && isClosed(t) ? (isWontDo(t) ? "cross" : "check") : undefined };
  };

  /**
   * A group drag's frame: the offset again when the point (or the snap) changed — the last allowed one
   * stays drawn while there is none — and the overlays' offsets in px (`GroupGhost` writes a transform
   * only when its value changed).
   */
  const updateGroup = (s: TaskSession, g: GroupDrag, r: RibbonApi, copy: boolean, at: RibbonPoint): void => {
    const point = pointFor(g.press, at);
    const snap = !s.fine;
    const geo = r.geometry();
    if (!s.point || !samePoint(point, s.point) || snap !== s.snap || copy !== s.copy || geo.axis !== s.axis) {
      s.point = point;
      s.snap = snap;
      s.copy = copy;
      s.axis = geo.axis;
      // `null`: no offset keeps every member out of a collapsed night.
      const by = groupOffset(g.press, g.grabbed, g.bounds, point, ctx(snap, false, undefined, s), g.members);
      // An offset some member cannot take (a spring-forward gap) is refused whole, and 0 changes nothing
      // (a copy's 0 copies in place): checked once per new offset and mode.
      const tried = by ? `${by.days} ${by.minutes} ${copy}` : "none";
      if (tried !== g.tried) {
        g.tried = tried;
        g.ok = by !== null && groupMoves(g.members, by, o.zone(), copy) !== undefined;
      }
      s.allowed = g.ok;
      if ((s.allowed || (by !== null && by.days === 0 && by.minutes === 0)) && by) g.offset = by;
    }
    // A collapsed night at the measure or now: the cards are placed per member (a uniform `dy` is wrong across a strip).
    const night = g.measured !== undefined && !(isIdentity(geo.axis) && isIdentity(g.measured)) ? { axis: geo.axis, pxPerMin: geo.pxPerMin, minutes: g.offset.minutes, spans: g.spans } : undefined;
    // The ghosts are made again only when what they show changed: a step of the offset, the geometry.
    const kept = keptGeo(g.geo, geo);
    const drawn = `${g.offset.days} ${g.offset.minutes} ${s.allowed} ${g.faces.size}`;
    if (drawn !== g.drawn || kept !== g.geo) {
      g.drawn = drawn;
      g.geo = kept;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built here, then only read (the view gets it whole)
      const ghosts = new Map<string, GhostState>();
      for (const m of groupMoves(g.members, g.offset, o.zone(), true) ?? []) {
        const face = g.faces.get(m.key);
        if (!face) continue;
        ghosts.set(m.key, { ...face, proposal: { kind: "change", id: m.id, schedule: m.schedule }, allowed: s.allowed, geo: kept });
      }
      g.ghosts = ghosts;
    }
    groupView = {
      cards: g.cards,
      bars: g.bars,
      ghosts: g.ghosts,
      geo: kept,
      dx: (g.offset.days + g.origin - geo.origin) * geo.colW,
      dy: g.offset.minutes * geo.pxPerMin,
      barDx: (g.offset.days + g.from - o.header().range.from) * geo.colW,
      allowed: s.allowed,
      night,
    };
  };

  /** A border drag: the header shows the lanes at the pointer, through the ribbon's variable alone. */
  const updateBorder = (b: BorderSession, r: RibbonApi) => {
    const lanes = lanesAt(b, b.y);
    if (lanes === b.lanes) return;
    b.lanes = lanes;
    r.previewHeader(lanes === undefined ? b.startPx : lanes * LANE_PX + HEADER_PAD);
  };

  /** The item a body move hands to another feature's zone (made once per session). */
  const offItem = (s: TaskSession): DragItem | undefined => {
    const p = s.press;
    if ((p.kind !== "card" && p.kind !== "bar") || p.part !== "body") return undefined;
    s.off ??= { kind: "task", id: p.id, offCalendar: true };
    return s.off;
  };

  /** Another feature's zone under a body move's pointer while it is outside the ribbon (never the calendar's own), or undefined. */
  const awayZone = (s: TaskSession, r: RibbonApi): DropZone<DragItem> | undefined => {
    const item = offItem(s);
    if (!o.zones || !item || r.pointAt(s.x, s.y).area !== "outside") return undefined;
    const z = o.zones.at(item, s.x, s.y);
    return z === zone ? undefined : z;
  };

  /**
   * Hands the task to the zone under the pointer, if any: true while it is over one (the calendar then
   * neither scrolls nor proposes). Entering hides the ghost; leaving calls the zone's `leave` and lets
   * `update` draw the ghost again.
   */
  const handOver = (s: TaskSession, r: RibbonApi): boolean => {
    const z = awayZone(s, r);
    if (z !== s.away) {
      s.away?.leave();
      s.away = z;
      ghost = undefined;
      floating = undefined;
      if (s.group) {
        // A group drag hands over its grabbed card alone: the set's ghosts hide and only it stays dimmed;
        // back over the ribbon `updateGroup` draws them again.
        groupView = undefined;
        groupSources = z ? new Set([s.group.grabbed.key]) : s.group.keys; // eslint-disable-line svelte/prefer-svelte-reactivity -- replaced whole, never mutated
      }
    }
    if (!z) return false;
    // Over another zone the pointer is on no strip: back on one, the hold counts afresh.
    stopHold(s);
    z.over(s.off!, s.x, s.y, (copying = copies(s)));
    if ((z.ghost ?? "zone") === "source") {
      const x = s.x - s.grab.dx;
      const y = s.y - s.grab.dy;
      if (floating?.x !== x || floating.y !== y) floating = { x, y, width: FLOAT_W, id: s.off!.id };
    }
    return true;
  };

  /** One animation frame while dragging: the hand-over or the edge scroll, then the point and the ghost. */
  const frame = () => {
    const s = session;
    if (!s) return;
    s.frame = requestAnimationFrame(frame);
    // A lost capture's button may be up already: nothing scrolls on, and the ghost and the drop
    // point stay where they were last shown (a scroll or a jump meanwhile moves neither).
    if (s.lost) return;
    const r = o.ribbon();
    if (!r) return;
    if (s.kind === "task") {
      if (handOver(s, r)) return;
      r.autoScroll(s.x, s.y); // resizing the header never scrolls
    }
    update(s, r);
  };

  /**
   * The release's own point, before the drop. Chrome aligns `pointermove` to frames but dispatches
   * `pointerup` at once, so a fast hand releases up to a frame (tens of px) ahead of the last point
   * shown, or before any frame showed the drag at all (owner report: the card snapped back). Inside
   * the calendar the drop is where the button went up; released outside it (over the toolbar, the
   * sidebar, beyond the window) it stays what the ghost last showed (Review Focus 1), and the pointer
   * is where it went up only for another feature's zone (`finish`).
   */
  const settle = (s: Session, ev: PointerEvent) => {
    if (gesture.state !== "dragging") return;
    const r = o.ribbon();
    if (!r) return;
    // ⌘ keeps the last move's state (a hand often lets go of it a moment before the button); ⌥ is the state last
    // seen, an `Alt` keyup included, so releasing ⌥ before the button drops a move (D15: the switch is live).
    s.x = ev.clientX;
    s.y = ev.clientY;
    if (s.kind === "task" && r.pointAt(ev.clientX, ev.clientY).area === "outside") return;
    update(s, r);
  };

  /** Tears the session down: frame loop, listeners, capture, the hold, reactive state. */
  const end = (s: Session) => {
    if (session !== s) return;
    session = undefined;
    cancelAnimationFrame(s.frame);
    clearTimeout(s.timer);
    for (const fn of s.cleanups) fn();
    if (s.scroller.hasPointerCapture(s.pointerId)) s.scroller.releasePointerCapture(s.pointerId);
    if (s.kind === "border") o.ribbon()?.previewHeader(undefined);
    if (s.kind === "task") {
      s.away?.leave();
      s.away = undefined;
    }
    s.release?.();
    if (s.kind === "task") closeNight(s);
    ghost = undefined;
    floating = undefined;
    sourceId = undefined;
    copying = false;
    draftMoving = false;
    groupView = undefined;
    groupSources = NO_KEYS;
  };

  /**
   * A gesture ends. With `drop`, the proposal is made again from the current task at the last
   * point shown, and a change runs its one command. `released`: the pointer went up (or will
   * never click), so only the click right after is swallowed; otherwise (Esc) the release to come
   * must not click what is under it.
   */
  const finish = (s: Session, drop: boolean, released: boolean) => {
    let out: Proposal = NONE;
    let moved: ReturnType<typeof groupDrop>;
    let away: DropZone<DragItem> | undefined;
    try {
      const r = o.ribbon();
      if (drop && s.kind === "task" && r) away = awayZone(s, r);
      if (away && s.kind === "task") {
        // The zone under the release takes the drop (its own state ends there: no `leave`).
        if (s.away !== away) s.away?.leave();
        s.away = undefined;
      } else if (drop && s.kind === "task" && s.point) {
        // A press still on a strip never drew (spec 2026-11-30 §5).
        if (s.group) moved = groupDrop(s, s.group, s.point);
        else if (!onStrip(s.press)) out = propose(s.press, taskOf(s), s.point, ctx(s.snap, false, s.copy, s));
        const grabbed = s.group?.grabbed.key;
        anchorAt(s, moved ? moved.items.find((m) => m.key === grabbed)?.schedule : out.kind === "none" ? undefined : out.schedule, out.kind === "draft");
      }
    } finally {
      end(s);
    }
    if (released) {
      swallowNextClick();
    } else {
      armRelease(s.pointerId);
    }
    if (away && s.kind === "task") {
      away.drop(s.off!, s.x, s.y, copies(s));
      return;
    }
    if (s.kind === "border") {
      // `lanes` was last shown (end() cleared the preview): the view changes in the same flush.
      if (drop && s.lanes !== undefined) o.commands.run("calendar.setHeaderLanes", { n: s.lanes });
      return;
    }
    // A ⌥-drop: one `task.duplicate` at what the move would write (a header place: its `day` and `after`).
    if (s.copy && moved) o.commands.run("task.duplicate", { items: [...moved.items, ...moved.rest], to: { kind: "calendar" } });
    else if (s.copy && out.kind === "change") o.commands.run("task.duplicate", { items: [scheduleArgs(s, out)], to: { kind: "calendar", header: out.place } });
    else if (moved) o.commands.run("task.setSchedule", { items: moved.items, session: moved.session, skipped: moved.skipped });
    else if (out.kind === "change") runChange(s, out);
    else if (out.kind === "draft" && s.kind === "task" && s.press.kind === "draft") api.ondraftmove?.(out.schedule);
    else if (out.kind === "draft") api.ondraft?.(out.schedule);
  };

  /**
   * After an Esc the button is still down: its release must not click what is under it, so the
   * click right after that pointer's `pointerup` is swallowed. Disarmed when that release will
   * never come, or never matter: the window loses focus (it may happen elsewhere), or the
   * calendar goes away (it would swallow an unrelated click later).
   */
  const armRelease = (pointerId: number) => {
    disarmRelease();
    const release = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      disarmRelease();
      if (e.type === "pointerup") swallowNextClick();
    };
    const blur = (e: Event) => {
      if (e.target === window) disarmRelease();
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", blur);
    disarmRelease = () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", blur);
      disarmRelease = () => {};
    };
  };

  const begin = (s: Session) => {
    const r = o.ribbon();
    if (!r) {
      gesture.send({ type: "cancel" });
      end(s);
      return;
    }
    try {
      s.scroller.setPointerCapture(s.pointerId);
    } catch {
      // The pointer is already gone; its pointerup / pointercancel ends the session.
    }
    const lost = (e: PointerEvent) => {
      // Only the scroller's own capture: a touch's implicit capture on the pressed element ends when ours begins, and that event bubbles here.
      if (e.target !== s.scroller || e.pointerId !== s.pointerId || session !== s) return;
      // A mouse or pen: the next pointer event tells a release with no `pointerup` from a button
      // still down (a window blur still cancels). A touch's lost capture means the browser took it.
      if (!s.touch && gesture.state === "dragging") {
        s.lost = true;
        // Frozen meanwhile: a recaptured drag counts a hold afresh.
        if (s.kind === "task") stopHold(s);
      } else handle(s, gesture.send({ type: "cancel" }), false);
    };
    s.scroller.addEventListener("lostpointercapture", lost);
    s.cleanups.push(() => s.scroller.removeEventListener("lostpointercapture", lost));
    s.release = r.hold();
    getSelection()?.removeAllRanges();
    if (s.kind === "task") beginTask(s);
    else r.previewHeader(s.startPx);
    update(s, r);
    s.frame = requestAnimationFrame(frame);
  };

  /** A task gesture's own start: its undo session id, and the source's look and dimming. */
  const beginTask = (s: TaskSession) => {
    s.session = uuidv7();
    // A resize zone dragged across its own axis is a move (`directed`): decided once, at the start.
    // Not a touch handle: it is the only touch way to resize, and a finger's first px are noisy.
    if (!s.handle) s.press = directed(s.press, s.x - s.downX, s.y - s.downY);
    s.group = startGroup(s);
    if (s.group) {
      groupSources = s.group.keys;
      return;
    }
    if (s.press.kind === "draft") {
      // The draft's look (the session's default neutral hue, as `Draft.svelte`); until the pointer moves it, the ghost stands on it.
      s.look.title = o.draft?.()?.title ?? "";
      s.shown = { kind: "draft", schedule: s.press.schedule };
      draftMoving = true;
    } else if (s.press.kind === "card" || s.press.kind === "bar") {
      s.look = faceOf(s.press.id);
      // Until the pointer proposes a change, the ghost stands on the task (the occurrence) itself, "not allowed".
      s.shown = standing(s);
      sourceId = s.item?.key ?? s.press.id;
    }
  };

  /**
   * A set's live members read from the store now (the group drag's `membersOf`, the drop zone's `setItems`): one per item key (a
   * series' row and its current card are one; a trashed or stale item is none; a note is none: the calendar never takes
   * one, notes spec §5.2), each with its key and the task a proposal reads — an occurrence by its own schedule.
   */
  const liveSet = (group: readonly DragMember[]) => {
    const seen = new Set<string>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- built here, then only read (never rendered)
    const live: { member: DragMember; task: Task; key: string }[] = [];
    for (const member of group) {
      const t = o.engine.tasks.get(member.id);
      if (!t || t.deletedAt || isNote(t)) continue;
      const { occurrence } = member;
      const virtual = occurrence !== undefined && occurrence !== currentOccurrence(t);
      if (virtual && !isOccurrence(t, occurrence)) continue;
      const key = itemKey(member.id, occurrence, virtual);
      if (seen.has(key)) continue;
      seen.add(key);
      live.push({ member, task: virtual ? occurrenceTask(t, epochDayOfIso(occurrence)!) : t, key });
    }
    return live;
  };

  /**
   * The set's members a group drag moves, read from the store now: one per item key (a series' row and
   * its current card are one), an occurrence by its own schedule, and their keys; `rest` the unscheduled
   * ones (a backlog task has no date) it leaves out (D17). A trashed or stale item is no member.
   */
  const membersOf = (items: readonly SelectionItem[]) => {
    const members: GroupMember[] = [];
    const keys = new Set<string>(); // eslint-disable-line svelte/prefer-svelte-reactivity -- built here, then only read (never rendered)
    const rest: DragMember[] = [];
    for (const { member, task, key } of liveSet(items)) {
      const schedule = scheduleOf(task);
      if (schedule.kind === "none") rest.push(member);
      else {
        keys.add(key);
        members.push({ key, id: member.id, occurrence: member.occurrence, schedule });
      }
    }
    return { members, keys: keys as ReadonlySet<string>, rest };
  };

  /**
   * A group drag, when the drag that starts is a mouse drag of a member's body with a set of ≥ 2 (resize
   * and stretch stay single, D7; group drags are mouse-only in both surfaces, ADR 0023: touch multi-drag is
   * deferred, D12, and a plain pen press collapses the set on its release, so a pen drags one item, as a touch): its members, and the
   * visible members' rects measured once against the two overlays (`band.ts` `groupBoxes`).
   */
  const startGroup = (s: TaskSession): GroupDrag | undefined => {
    const press = s.press;
    const key = s.item?.key;
    if ((press.kind !== "card" && press.kind !== "bar") || press.part !== "body" || s.touch || s.pen || key === undefined) return undefined;
    // `group()` is a multi-set (≥ 2 items) or nothing; the ribbon is there (`begin` checked it).
    const set = o.group?.();
    const r = o.ribbon()!;
    if (!set?.keys.has(key)) return undefined;
    const { members, keys } = membersOf(set.items);
    const grabbed = members.find((m) => m.key === key);
    if (!grabbed) return undefined;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- filled once at the measure, then only read (the ghost gets it whole)
    const g: GroupDrag = { items: set.items, press, grabbed, members, keys, bounds: groupBounds(members, o.zone()), offset: { days: 0, minutes: 0 }, tried: "", ok: false, cards: [], bars: [], faces: new Map(), ghosts: new Map(), drawn: "", geo: undefined, origin: 0, from: 0, spans: new Map(), measured: undefined };
    // The boxes are the band chunk's (preloaded at idle): measured now, or once it lands while this drag lasts.
    const measure = (m: typeof import("./band")) => {
      const geo = r.geometry();
      Object.assign(g, m.groupBoxes(s.scroller, keys), { origin: geo.origin, from: o.header().range.from, measured: geo.axis });
      for (const b of [...g.cards, ...g.bars]) g.faces.set(b.key, faceOf(members.find((x) => x.key === b.key)!.id));
      // On a collapsed night each card is placed by its own minutes (`GroupView.night`): its wall minutes and insets.
      if (isIdentity(geo.axis)) return;
      for (const b of g.cards) {
        const sch = members.find((x) => x.key === b.key)?.schedule;
        if (sch?.kind !== "timed") continue;
        const w = wallOf(sch, o.zone());
        if (!w.startDay.equals(w.endDay)) continue;
        g.spans.set(b.key, { start: w.startMinute, end: w.endMinute, top: b.top - yAt(geo.axis, w.startMinute, geo.pxPerMin), bottom: b.bottom - yAt(geo.axis, w.endMinute, geo.pxPerMin) });
      }
    };
    const m = loadedBand();
    if (m) measure(m);
    else loadBand().then((m) => session === s && measure(m), () => {});
    return g;
  };

  /**
   * A group drag's drop: proposed again from the members' current schedules at the last point shown; the one
   * `task.setSchedule {items}`'s arguments (`skipped`: the unscheduled members, `rest`), or undefined. A copy
   * passes `rest` as items with no schedule instead (`finish`): `task.duplicate` copies one under a copied parent
   * with it and counts only the others as left out (T3 ruling I1).
   */
  const groupDrop = (s: TaskSession, g: GroupDrag, point: Point) => {
    const { members, rest } = membersOf(g.items);
    const grabbed = members.find((m) => m.key === g.grabbed.key);
    const move = grabbed && proposeGroup(g.press, grabbed, members, point, ctx(s.snap, false, s.copy, s));
    return move && { items: move.moves, session: s.session, skipped: rest.length, rest };
  };

  /** A default-duration draft at the press (a click, or a touch hold, on an empty slot or header cell; never on a night strip). */
  const draftAt = (s: TaskSession) => {
    const p = s.press;
    if ((p.kind !== "slot" && p.kind !== "headerCell") || !api.ondraft || onStrip(p)) return;
    const out = propose(p, undefined, p.at, ctx(!s.fine, true, undefined, s));
    if (out.kind === "draft") api.ondraft(out.schedule);
  };

  /**
   * A press that stayed a click. On the lifted card or bar: its native click opens the editor, and
   * it lowers. On an empty slot or header cell: a draft, unless the press began while an editor
   * was open (§5.7: it only closes it) or was a touch (a tap on empty space creates nothing). On a
   * collapsed night's strip: the night opens (a tap too), unless an editor was open.
   */
  const click = (s: Session) => {
    if (s.kind !== "task") return;
    const p = s.press;
    // A collapsed night's strip is not a slot: its click (a tap too) opens the night (night spec 2026-11-30 §2, §5).
    if (onStrip(p)) {
      if (!s.editorOpen) o.commands.run("calendar.toggleNightOpen");
      return;
    }
    if ((p.kind === "card" || p.kind === "bar") && s.item?.key === liftedId) return lower();
    if (!s.editorOpen && !s.touch) draftAt(s);
  };

  /**
   * A touch held still for the hold (§5.3): a card or bar lifts, empty space opens a draft (even
   * with an editor open). Nothing follows in this touch: the session ends here, and what the browser
   * may still send for it is disarmed (`armHeld`).
   */
  const held = (s: TaskSession) => {
    gesture.send({ type: "cancel" });
    end(s);
    armHeld();
    const p = s.press;
    if (p.kind === "card" || p.kind === "bar") lift(s.item?.key ?? p.id);
    else draftAt(s);
  };

  const handle = (s: Session, out: GestureOutput, released: boolean) => {
    switch (out.kind) {
      case "start":
        if (s.kind === "task" && s.hold) held(s);
        else if (s.kind === "task" && !o.commands.canEdit) {
          // Billing spec §5.4: a drag on empty space without access draws no create ghost; the press is over.
          gesture.send({ type: "cancel" });
          end(s);
        } else begin(s);
        return;
      case "drag":
        return; // the frame loop reads the latest position
      case "drop":
        finish(s, true, released);
        return;
      case "cancel":
        finish(s, false, released);
        return;
      case "click": // a card's or bar's own click follows (task.open); empty space is ours
        end(s);
        click(s);
        return;
      case "scroll":
        end(s);
        return;
      case "none":
        return;
    }
  };

  /** A lost capture's button went up unseen: the drop is where the ghost last was. */
  const unseenRelease = (s: Session) => {
    handle(s, gesture.send({ type: "up", x: s.x, y: s.y, t: performance.now() }), true);
    end(s);
  };

  /**
   * A mouse or pen `Shift` press on empty space: the band's session. Before its chunk has landed the
   * press waits for it (guarding the page's text as the session does); landed with the button still
   * down, the session starts from the press, else nothing happens.
   */
  const startBand = (scroller: HTMLElement, r: RibbonApi, e: PointerEvent, header: boolean) => {
    const env: BandEnv = {
      ribbon: r,
      scroller,
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      header,
      show: (b) => (band = b),
      done: (hits) => o.onband?.(hits),
      end: () => (banding = undefined),
    };
    const m = loadedBand();
    if (m) return void (banding = m.startBand(env));
    const guard = (ev: Event) => ev.preventDefault();
    // Its release (a move with no button: a missed `pointerup`), or the window's blur, ends the wait.
    const up = (ev: Event) => {
      const p = ev as PointerEvent;
      if (p.pointerId === e.pointerId && (p.type !== "pointermove" || p.buttons === 0)) stop();
    };
    const blur = (ev: Event) => ev.target === window && stop();
    const on: [string, (ev: Event) => void][] = [["mousedown", guard], ["selectstart", guard], ["pointerup", up], ["pointercancel", up], ["pointermove", up], ["blur", blur]];
    const waiting: BandSession = { cancel: () => stop() };
    const stop = () => {
      for (const [type, fn] of on) window.removeEventListener(type, fn, true);
      if (banding === waiting) banding = undefined;
    };
    for (const [type, fn] of on) window.addEventListener(type, fn, true);
    banding = waiting;
    loadBand().then(
      (mod) => {
        if (banding !== waiting || disposed) return;
        stop();
        banding = mod.startBand(env);
      },
      () => stop(),
    );
  };

  const press = (scroller: HTMLElement, e: PointerEvent) => {
    if (disposed || session || banding || !e.isPrimary || e.button !== 0) return;
    const r = o.ribbon();
    const target = e.target instanceof Element ? e.target : null;
    if (!r || !target) return;
    // The header's border takes any pointer (its grip is `touch-action: none` on a coarse one).
    const onBorder = target.closest("[data-header-border]") !== null;
    const touch = e.pointerType === "touch";
    let p: Press | undefined;
    let item: PressedItem | undefined;
    const open = target.closest("[data-draft]") ? o.draft?.() : undefined;
    if (open) {
      // The draft's body, its field included (a press that stays a click puts the caret there): a
      // move of the draft. Not on touch: a tap types in it and a hold has nothing to lift (M3b §5.3).
      if (touch) return;
      const at = r.pointAt(e.clientX, e.clientY);
      p = { kind: "draft", schedule: open.schedule, at: at.area === "header" ? { area: "header", day: at.day } : gridOf(at) };
    } else if (!onBorder) {
      // An external event (ADR 0045) is read-only: its press starts nothing (its click opens the event).
      if (target.closest(NO_GESTURE_SELECTOR) || target.closest("[data-event-id]")) return;
      p = pressAt(target, r.pointAt(e.clientX, e.clientY));
      if (!p) return;
      // ⌘ / Ctrl / Shift on a card or bar selects (the app's selection, `pointerdown` capture): no gesture.
      if ((p.kind === "card" || p.kind === "bar") && selecting(e)) return;
      // Shift or ⌥ on empty space is the rubber band (⌥ copies only from a card or bar: ADR 0025); a touch keeps its M3b meaning.
      if ((p.kind === "slot" || p.kind === "headerCell") && (e.shiftKey || e.altKey) && !touch) return startBand(scroller, r, e, p.kind === "headerCell");
      // Without access (billing spec §5.4) a card or a bar starts nothing (no move, resize or lift; its own click still
      // opens it). Empty space keeps its press: a click opens a night or asks for a draft (the paywall), a drag draws nothing (`handle`).
      if ((p.kind === "card" || p.kind === "bar") && !o.commands.canEdit) return;
      if (p.kind === "card" || p.kind === "bar") item = itemAt(target);
    }
    // A touch waits for the hold, except on the border's grip or the lifted card or bar: those are
    // `touch-action: none`, so the browser never scrolls them, and they drag at once (§5.3).
    const hold = touch && !onBorder && !(item !== undefined && item.key === liftedId);
    const base: SessionBase = {
      pointerId: e.pointerId,
      scroller,
      editorOpen: openAtDown,
      touch,
      hold,
      timer: undefined,
      lost: false,
      downX: e.clientX,
      downY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      alt: e.altKey,
      frame: 0,
      release: undefined,
      cleanups: [],
    };
    const s: Session = p
      ? { ...base, kind: "task", press: p, item, occTask: undefined, session: "", handle: target.closest("[data-handle]") !== null, point: undefined, task: undefined, snap: true, look: { hue: hueOf(""), title: "" }, shown: undefined, allowed: false, group: undefined, pen: e.pointerType === "pen", grab: grabOf(target, e), away: undefined, off: undefined }
      : { ...base, kind: "border", startPx: r.geometry().headerPx, downY: e.clientY, lanes: undefined, maxLanes: o.headerMaxLanes() };
    session = s;
    gesture.send({ type: "down", x: e.clientX, y: e.clientY, t: performance.now(), pointer: touch ? "touch" : e.pointerType === "pen" ? "pen" : "mouse", hold });
    if (hold) {
      // The core decides the hold; the DOM owns its timer (as `widgets/drag`).
      s.timer = setTimeout(() => {
        if (session === s) handle(s, gesture.send({ type: "tick", t: performance.now() }), false);
      }, TOUCH_HOLD_MS);
    }

    const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, capture = true): void => {
      window.addEventListener(type, fn, capture);
      s.cleanups.push(() => window.removeEventListener(type, fn, capture));
    };
    const mine = (ev: PointerEvent) => ev.pointerId === s.pointerId && session === s;
    // A press anywhere since a lost capture (outside the scroller too, or a pen back with a new
    // pointer id): that button went up unseen. Before the press's own listeners (capture).
    listen("pointerdown", () => {
      if (session === s && s.lost) unseenRelease(s);
    });
    listen("pointermove", (ev) => {
      if (!mine(ev)) return;
      if (s.lost) {
        if (ev.buttons === 0) return unseenRelease(s);
        s.lost = false;
        try {
          s.scroller.setPointerCapture(s.pointerId);
        } catch {
          // Not capturable now: the window listeners still follow the pointer.
        }
      }
      s.x = ev.clientX;
      s.y = ev.clientY;
      s.alt = ev.altKey;
      s.fine = apple ? ev.metaKey : ev.ctrlKey;
      handle(s, gesture.send({ type: "move", x: ev.clientX, y: ev.clientY, t: performance.now() }), false);
    });
    listen("pointerup", (ev) => {
      if (!mine(ev)) return;
      settle(s, ev);
      handle(s, gesture.send({ type: "up", x: ev.clientX, y: ev.clientY, t: performance.now() }), true);
      end(s); // whatever the gesture said, this press is over
    });
    listen("pointercancel", (ev) => {
      if (!mine(ev)) return;
      handle(s, gesture.send({ type: "cancel" }), true); // no click follows a pointercancel
      end(s);
    });
    const key = (ev: KeyboardEvent) => {
      if (gesture.state !== "dragging" || session !== s) return;
      // ⌥ pressed or released mid-drag switches copy and move (the next frame re-proposes); prevented, as a
      // lone Alt release would focus the browser's menu on Windows.
      if (ev.key === "Alt") {
        ev.preventDefault();
        s.alt = ev.type === "keydown";
        return;
      }
      // Space while drawing a task moves it (`space-keys`, in the draft chunk).
      if (s.kind === "task" && loadedDraft()?.spaceKey(s, ev)) return;
      // In the capture phase and stopped: Esc never reaches the editor or the keymap (M2b's rule).
      if (ev.key !== "Escape" || ev.type !== "keydown") return;
      ev.preventDefault();
      ev.stopPropagation();
      // A lost capture's button may be up already: no release is waited for (`armRelease` would
      // swallow the next, unrelated click).
      handle(s, gesture.send({ type: "cancel" }), s.lost);
    };
    listen("keydown", key);
    listen("keyup", key);
    listen("contextmenu", (ev) => {
      if (session !== s) return;
      if (gesture.state === "dragging") {
        ev.preventDefault();
        ev.stopPropagation();
      } else {
        gesture.send({ type: "cancel" }); // the menu wins over a pending press
        end(s);
      }
    });
    listen("selectstart", (ev) => {
      if (session === s) ev.preventDefault();
    });
    // The window loses focus (⌘-Tab, a system dialog): the release may happen elsewhere, so the
    // gesture cancels, and no click is waited for (it would swallow an unrelated one later).
    // Bubble phase on the window: an element's own blur does not reach it.
    listen(
      "blur",
      (ev) => {
        if (ev.target !== window || session !== s) return;
        if (gesture.state === "dragging") handle(s, gesture.send({ type: "cancel" }), true);
        else {
          gesture.send({ type: "cancel" });
          end(s);
        }
      },
      false,
    );
  };

  /** The task's (the occurrence's) own schedule as the ghost's starting place, "not allowed", until the pointer proposes a change. */
  const standing = (s: TaskSession): Shown | undefined => {
    const task = taskOf(s);
    const current = task && !task.deletedAt ? scheduleOf(task) : undefined;
    return task && current && current.kind !== "none" ? { kind: "change", id: task.id, schedule: current } : undefined;
  };

  /** `task.setSchedule`'s arguments for a change: with the occurrence of a due-mode series' item (A13, A14). */
  const scheduleArgs = (s: TaskSession, out: Extract<Proposal, { kind: "change" }>) => {
    const occ = s.item?.occ;
    return occ === undefined ? { id: out.id, schedule: out.schedule, session: s.session } : { id: out.id, schedule: out.schedule, session: s.session, occurrence: occ };
  };

  /** `task.headerMove`'s arguments for a bar dropped at a place (ADR 0021): the schedule (maybe the current one) and the occurrence, as `scheduleArgs`. */
  const headerMoveArgs = (s: TaskSession, out: Extract<Proposal, { kind: "change" }>, place: NonNullable<Place>) => ({
    ...scheduleArgs(s, out),
    day: place.day,
    after: place.after,
  });

  /** The zone's state while a sidebar task is over the calendar (`over` makes it, `leave` or `drop` ends it). */
  let zoned: TaskSession | undefined;

  const leaveZone = () => {
    const z = zoned;
    if (!z) return;
    zoned = undefined;
    z.release?.();
    closeNight(z);
    ghost = undefined;
    copying = false;
  };

  /**
   * A set's proposals (multi-selection §7, D8): each live member proposed at the pointer as a lone sidebar task is
   * (timed: the same start, the default duration; header: the same day; no header place, R8) and one
   * `task.setSchedule`'s arguments (the drop runs it unless `items` is empty; the ghost is allowed when it is not); a member whose proposal changes nothing is left out and counted by `skipped`,
   * and an occurrence member carries its date, so it detaches at the slot (spec §5.2, F5).
   */
  const setItems = (s: TaskSession, group: readonly DragMember[], point: Point) => {
    const items: { id: string; occurrence?: string; schedule: Schedule }[] = [];
    let skipped = 0;
    for (const { member, task } of liveSet(group)) {
      const out = propose({ kind: "sidebar", id: member.id }, task, point, ctx(s.snap, false, s.copy, s));
      if (out.kind !== "change") skipped++;
      else items.push(member.occurrence === undefined ? { id: member.id, schedule: out.schedule } : { id: member.id, occurrence: member.occurrence, schedule: out.schedule });
    }
    return { items, session: s.session, skipped };
  };

  /** The zone's session for the item over the ribbon, held and with its ghost's look, or undefined when the calendar cannot take it now. */
  const enterZone = (item: DragItem, r: RibbonApi): TaskSession | undefined => {
    if (session || disposed || item.kind !== "task") return undefined;
    const scroller = r.scroller();
    if (!scroller) return undefined;
    zoned = {
      pointerId: -1,
      scroller,
      editorOpen: false,
      touch: false,
      hold: false,
      timer: undefined,
      lost: false,
      downX: 0,
      downY: 0,
      x: 0,
      y: 0,
      alt: false,
      frame: 0,
      release: r.hold(),
      cleanups: [],
      kind: "task",
      press: { kind: "sidebar", id: item.id },
      item: undefined,
      occTask: undefined,
      session: uuidv7(),
      handle: false,
      point: undefined,
      task: undefined,
      snap: true,
      look: faceOf(item.id),
      shown: undefined,
      allowed: false,
      group: undefined,
      set: item.group,
      count: item.group && liveSet(item.group).length,
      grab: { dx: 0, dy: 0 },
      away: undefined,
      off: undefined,
    };
    zoned.shown = standing(zoned);
    return zoned;
  };

  const zone: DropZone<DragItem> = {
    element: () => o.ribbon()?.scroller(),
    // Tasks only (a list is no calendar item), and live ones: a trashed task has nothing to schedule.
    // Without access (billing spec §5.4) nothing drops here: no ghost of a drag from the sidebar or the editor.
    accepts: (item) => item.kind === "task" && o.commands.canEdit && liveSet(item.group ?? [item]).length > 0,
    over(item, x, y, copy) {
      const r = o.ribbon();
      const s = r && (zoned ?? enterZone(item, r));
      if (!r || !s) return { allowed: false };
      s.x = x;
      s.y = y;
      s.alt = copy;
      r.autoScroll(x, y);
      update(s, r);
      return { allowed: s.allowed };
    },
    leave: leaveZone,
    drop(item, x, y, copy) {
      const r = o.ribbon();
      const s = r && (zoned ?? enterZone(item, r));
      if (!r || !s) return;
      s.alt = copy;
      // Where it lands (a fast hand releases ahead of the last frame shown, as `settle`); over the
      // gutter or the corner, what was last shown; a drop never shown is proposed where it lands.
      if (!s.point || r.pointAt(x, y).area !== "outside") {
        s.x = x;
        s.y = y;
        update(s, r);
      }
      s.copy = copy;
      const out = s.point && !s.set ? propose(s.press, taskOf(s), s.point, ctx(s.snap, false, copy, s)) : NONE;
      const moved = s.point && s.set ? setItems(s, s.set, s.point) : undefined;
      anchorAt(s, moved ? moved.items[0]?.schedule : out.kind === "none" ? undefined : out.schedule, false);
      leaveZone();
      // A ⌥-drop copies at what the move would write (each member as the set drop proposes it, one at its own schedule
      // too; the move's arguments reused, their `session` ignored), with the copy state given here.
      if (copy && moved?.items.length) o.commands.run("task.duplicate", { ...moved, to: { kind: "calendar" } });
      else if (copy && out.kind === "change") o.commands.run("task.duplicate", { items: [scheduleArgs(s, out)], to: { kind: "calendar", header: out.place } });
      else if (moved?.items.length) o.commands.run("task.setSchedule", moved);
      else if (out.kind === "change") runChange(s, out);
    },
  };

  const cancel = () => {
    banding?.cancel();
    const s = session;
    if (!s) return;
    if (gesture.state === "dragging") handle(s, gesture.send({ type: "cancel" }), s.lost);
    else {
      gesture.send({ type: "cancel" });
      end(s);
    }
  };

  const api: GestureController & { attach(scroller: HTMLElement): () => void } = {
    get ghost() {
      return ghost;
    },
    get sourceId() {
      return copying ? undefined : sourceId;
    },
    get lifted() {
      return liftedId;
    },
    get band() {
      return band;
    },
    get group() {
      return groupView;
    },
    get groupSources() {
      return copying ? NO_KEYS : groupSources;
    },
    get copying() {
      return copying;
    },
    get draftMoving() {
      return draftMoving;
    },
    get floating() {
      return floating;
    },
    get nightHold() {
      return nightHold;
    },
    ondraft: undefined,
    ondraftmove: undefined,
    zone,
    cancel,
    lower,
    dispose() {
      cancel();
      leaveZone();
      disarmRelease();
      disarmHeld();
      lower();
      disposed = true;
    },
    attach(scroller) {
      attached = scroller;
      // Registered when the calendar mounts, before any editor popover: window capture listeners
      // run in registration order, so this reads the editor's state before its outside press
      // closes it. A press anywhere but on the lifted card's body or handles (its button) lowers
      // it: a tap elsewhere, or a touch that may be the start of a scroll (§5.3).
      const snapshot = (e: PointerEvent) => {
        openAtDown = o.editorOpen();
        if (liftedId === undefined || !e.isPrimary) return;
        const on = e.target instanceof Element && scroller.contains(e.target) ? e.target.closest<HTMLElement>("[data-task-id]") : null;
        if (on?.closest<HTMLElement>("[data-task-item]")?.dataset.key !== liftedId) lower();
      };
      const down = (e: PointerEvent) => press(scroller, e);
      window.addEventListener("pointerdown", snapshot, true);
      scroller.addEventListener("pointerdown", down);
      return () => {
        window.removeEventListener("pointerdown", snapshot, true);
        scroller.removeEventListener("pointerdown", down);
        cancel();
        leaveZone();
        disarmRelease();
        disarmHeld();
        lower();
        attached = undefined;
      };
    },
  };
  return api;
}
