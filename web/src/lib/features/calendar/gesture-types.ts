import type { Commands, SelectionItem } from "../../commands";
import type { CreatePress, GroupMember, Point, Press, Proposal } from "../../model/calendar-gesture";
import type { DragItem, DragMember } from "../../model/drop";
import type { TaskCover } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { Hue } from "../../model/list";
import type { Series } from "../../model/repeat";
import type { Schedule } from "../../model/schedule";
import type { Preferences } from "../../model/settings";
import type { TimeAxis } from "../../model/time-axis";
import type { SyncEngine, Task } from "../../sync";
import type { DropZone, DropZones } from "../../widgets";
import type { BandHit, BandView, Box } from "./band";
import type { CalendarHeader, PriorityTone } from "./calendar-state.svelte";
import type RibbonComponent from "./Ribbon.svelte";

// The calendar's gestures: what `createGestures` (`gestures.svelte.ts`) takes, gives and keeps while one is on.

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
export type Face = Pick<GhostState, "hue" | "title" | "tone" | "cover" | "repeats" | "mark">;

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

/** What every gesture session has: the pointer, the scroller, the hold and the teardown. */
export interface SessionBase {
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
export interface PressedItem {
  key: string;
  occ?: string;
  virtual: boolean;
}

/** A press on a card, bar or empty space: a move, resize or create. */
export interface TaskSession extends SessionBase {
  kind: "task";
  press: Press;
  /** The card or bar pressed (undefined for empty space and for a sidebar task). */
  item: PressedItem | undefined;
  /** Lifted by this very touch, which carries it on (`held`): let go in place it stays lifted, dropped it is put down. */
  raised: boolean;
  /** A virtual occurrence's task, made once per state of its series (`seriesOf` is memoized). */
  occTask: { series: Series; task: Task | undefined } | undefined;
  /** `task.setSchedule`'s session for this gesture (its own undo step). */
  session: string;
  /**
   * The press began on a lifted card's or bar's handle (`[data-handle]`): a resize however the
   * finger first moves (`directed` is for the 6 px mouse zones only).
   */
  handle: boolean;
  /** A card's top or bottom handle: how far below its edge the finger took it (px, above is negative); the edge keeps that distance. */
  nudge: number;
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
export interface GroupDrag {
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

/**
 * A drag of the header's bottom border (M3b §5.6, ruling P1): controller-local, not a `Press`.
 * The pointer's y, from where it went down, moves the border in whole lanes.
 */
export interface BorderSession extends SessionBase {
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

export type Session = TaskSession | BorderSession;
