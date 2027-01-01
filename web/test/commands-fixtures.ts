import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { vi, type Mock } from "vitest";
import { compareOrder } from "../src/lib/core/order";
import type { Attachment, CalendarAccount, Entitlement, ExternalCalendar, ExternalEvent, Goal, GoalCheckin, LifeRecord, RejectCode } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { EntityKind, Op, ScheduleKind } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import type {
  CalendarScrollTarget,
  CalendarView,
  CommandContext,
  Overlay,
  Selection,
  SelectionItem,
  SelectionSurface,
  SidePanel,
  SidebarView,
  UiPorts,
} from "../src/lib/commands";
import { sameSubject } from "../src/app/selection.svelte";
import type { Account } from "../src/lib/model/account.svelte";
import { foldGroups } from "../src/lib/model/collapse-all";
import { clampSidebarWidth } from "../src/lib/model/sidebar-view";
import { clampHeaderLanes, clampPxPerMin, DEFAULT_DAYS, DEFAULT_HEADER_LANES, DEFAULT_PX_PER_MIN, MAX_DAYS, MIN_DAYS } from "../src/lib/model/calendar-view";
import type { AuthClient } from "../src/lib/auth";
import { createAttachment } from "../src/lib/model/attachment-create";
import type { Attachments } from "../src/lib/model/attachments.svelte";
import type { Notifications, PushOutcome, PushState } from "../src/lib/model/notifications.svelte";
import type { GroupBy } from "../src/lib/model/sidebar";
import type { Priority } from "../src/lib/model/task";
import {
  accessOf,
  rebase,
  type Access,
  type ArchiveEvent,
  type Entity,
  type List,
  type ChangeBatch,
  type Mutation,
  type RejectInfo,
  type SyncEngine,
  type Tag,
  type Task,
  type TaskTag,
  type UserSettings,
} from "../src/lib/sync";
import { dayBuckets, LONG_BUCKET } from "../src/lib/sync/day-index";
import { LiveRows } from "../src/lib/sync/store.svelte";

// Test doubles for the command layer: an in-memory engine and recording UI ports.

/**
 * A `SyncEngine` without a server: `tasks` / `lists` / `tags` / `taskTags` / `goalRows` / `checkins` are plain Maps the test may edit (a remote
 * change; `goals` is the live view of `goalRows`); `mutate` records each call and applies it with the sync layer's `rebase`; `reject`
 * calls the `onReject` subscribers (it does not roll anything back); `hide` calls the `onHide` hooks
 * like the real engine's `pagehide` (each in try/catch, no flush); `archive` is a device archive
 * that `archived` / `admit` read and `archiveEvent` reports nothing of by itself. `reactive: true` makes them
 * SvelteMaps, so a mounted component (browser tests) re-renders on a change like with the real store.
 */
export interface FakeEngine extends SyncEngine {
  readonly tasks: Map<string, Task>;
  readonly lists: Map<string, List>;
  readonly tags: Map<string, Tag>;
  readonly taskTags: Map<string, TaskTag>;
  /** Every goal, trashed ones included (`goals` and `goalRow` read it); the test may edit it. */
  readonly goalRows: Map<string, Goal>;
  readonly checkins: Map<string, GoalCheckin>;
  /** The life pages' records (ADR 0096); the test may edit it. */
  readonly lifeRecords: Map<string, LifeRecord>;
  readonly settings: Map<string, UserSettings>;
  readonly attachmentRows: Map<string, Attachment>;
  readonly calendarAccountRows: Map<string, CalendarAccount>;
  readonly externalCalendarRows: Map<string, ExternalCalendar>;
  readonly externalEventRows: Map<string, ExternalEvent>;
  /** The account's entitlement rows (ADR 0064) `entitlements()` reads; the test may edit it. */
  readonly entitlementRows: Map<string, Entitlement>;
  /** Makes `isConfirmed(kind, id)` true (the fake never acknowledges a CREATE by itself). */
  confirm(kind: EntityKind, id: string): void;
  /** Every `mutate` call, in order. */
  readonly calls: Mutation[][];
  pending: number;
  /** Settable: the PAYMENT_REQUIRED entries the real engine would hold (ADR 0064). */
  held: number;
  reject(mutation: Mutation, code: RejectCode, message?: string): void;
  /** Live `onReject` subscriptions. */
  subscribers(): number;
  /** Calls the `onChange` subscribers with a batch; missing kinds are empty. It edits nothing. */
  change(batch?: Partial<Record<keyof ChangeBatch, readonly string[]>>): void;
  /** Live `onChange` subscriptions. */
  changeSubscribers(): number;
  /** Runs every `onHide` hook, as the real engine does on `pagehide` before its flush. */
  hide(): void;
  /** Live `onHide` hooks. */
  hideHooks(): number;
  /** Settable; `true` unless the options say otherwise. */
  archiveComplete: boolean;
  /**
   * The device archive `archived()` pages through (key order: tasks, then links, by id) and
   * `admit` takes from; the test may edit it. `admit` moves the asked tasks found here, and their
   * links, into `tasks` / `taskTags` (no ancestors or subtree) and records the call.
   */
  readonly archive: { tasks: Map<string, Task>; links: Map<string, TaskTag> };
  /** Every `admit` call's ids, in order. */
  readonly admits: (readonly string[])[];
  /** Calls the `onArchive` subscribers. It edits nothing. */
  archiveEvent(e: ArchiveEvent): void;
  /** Live `onArchive` subscriptions. */
  archiveSubscribers(): number;
}

export function fakeEngine(
  o: {
    tasks?: Task[];
    lists?: List[];
    tags?: Tag[];
    taskTags?: TaskTag[];
    goals?: Goal[];
    goalCheckins?: GoalCheckin[];
    lifeRecords?: LifeRecord[];
    settings?: UserSettings[];
    attachments?: Attachment[];
    calendarAccounts?: CalendarAccount[];
    externalCalendars?: ExternalCalendar[];
    externalEvents?: ExternalEvent[];
    entitlements?: Entitlement[];
    reactive?: boolean;
    archive?: { tasks?: Task[]; links?: TaskTag[] };
    archiveComplete?: boolean;
  } = {},
): FakeEngine {
  const MapOf = o.reactive ? SvelteMap : Map;
  const tasks: Map<string, Task> = new MapOf((o.tasks ?? []).map((t) => [t.id, t]));
  const lists: Map<string, List> = new MapOf((o.lists ?? []).map((l) => [l.id, l]));
  const tags: Map<string, Tag> = new MapOf((o.tags ?? []).map((g) => [g.id, g]));
  const taskTags: Map<string, TaskTag> = new MapOf((o.taskTags ?? []).map((l) => [l.id, l]));
  const goalRows: Map<string, Goal> = new MapOf((o.goals ?? []).map((g) => [g.id, g]));
  const checkins: Map<string, GoalCheckin> = new MapOf((o.goalCheckins ?? []).map((c) => [c.id, c]));
  const lifeRecords: Map<string, LifeRecord> = new MapOf((o.lifeRecords ?? []).map((r) => [r.id, r]));
  const settings: Map<string, UserSettings> = new MapOf((o.settings ?? []).map((u) => [u.id, u]));
  const attachmentRows: Map<string, Attachment> = new MapOf((o.attachments ?? []).map((a) => [a.id, a]));
  const calendarAccountRows: Map<string, CalendarAccount> = new MapOf((o.calendarAccounts ?? []).map((a) => [a.id, a]));
  const externalCalendarRows: Map<string, ExternalCalendar> = new MapOf((o.externalCalendars ?? []).map((c) => [c.id, c]));
  const externalEventRows: Map<string, ExternalEvent> = new MapOf((o.externalEvents ?? []).map((e) => [e.id, e]));
  const entitlementRows: Map<string, Entitlement> = new MapOf((o.entitlements ?? []).map((e) => [e.id, e]));
  const confirmed = new Set<string>();
  const maps: Record<number, Map<string, Entity>> = {
    [EntityKind.LIST]: lists,
    [EntityKind.TASK]: tasks,
    [EntityKind.TAG]: tags,
    [EntityKind.TASK_TAG]: taskTags,
    [EntityKind.GOAL]: goalRows,
    [EntityKind.GOAL_CHECKIN]: checkins,
    [EntityKind.LIFE_RECORD]: lifeRecords,
    [EntityKind.USER_SETTINGS]: settings,
    [EntityKind.ATTACHMENT]: attachmentRows,
    [EntityKind.CALENDAR_ACCOUNT]: calendarAccountRows,
    [EntityKind.EXTERNAL_CALENDAR]: externalCalendarRows,
    [EntityKind.EXTERNAL_EVENT]: externalEventRows,
    [EntityKind.ENTITLEMENT]: entitlementRows,
  } as Record<number, Map<string, Entity>>;
  const calls: Mutation[][] = [];
  const seen = new Set<string>();
  const cbs = new Set<(r: RejectInfo) => void>();
  const changeCbs = new Set<(b: ChangeBatch) => void>();
  const hideCbs = new Set<() => void>();
  const archiveCbs = new Set<(e: ArchiveEvent) => void>();
  const archive = {
    tasks: new Map((o.archive?.tasks ?? []).map((t) => [t.id, t])),
    links: new Map((o.archive?.links ?? []).map((l) => [l.id, l])),
  };
  const admits: (readonly string[])[] = [];
  const byId = <T extends { id: string }>(xs: Iterable<T>) => [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const sorted = <T extends Task | List>(xs: Iterable<T>, keep: (x: T) => boolean) =>
    [...xs].filter(keep).sort(compareOrder);
  const links = (keep: (l: TaskTag) => boolean) =>
    [...taskTags.values()].filter(keep).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    tasks,
    lists,
    tags,
    taskTags,
    goalRows,
    goals: new LiveRows(goalRows),
    goalRow: (id) => goalRows.get(id),
    checkins,
    lifeRecords,
    checkinsOf: (goalId) => byId([...checkins.values()].filter((c) => c.goalId === goalId && !c.deletedAt)),
    stepsOf: (goalId) => sorted(tasks.values(), (t) => t.goalId === goalId && !t.deletedAt),
    settings,
    attachmentRows,
    calendarAccountRows,
    externalCalendarRows,
    externalEventRows,
    entitlementRows,
    confirm: (kind, id) => void confirmed.add(`${kind}:${id}`),
    calls,
    pending: 0,
    held: 0,
    status: "synced",
    durable: true,
    start: async () => {},
    stop: async () => {},
    mutate(muts) {
      // The real engine's programmer-error checks that the runner must never trip.
      for (const m of muts) {
        if (!m.clientMutId || !m.id) throw new Error("fake engine: missing clientMutId or id");
        if (seen.has(m.clientMutId)) throw new Error(`fake engine: duplicate clientMutId ${m.clientMutId}`);
        seen.add(m.clientMutId);
      }
      calls.push(muts);
      for (const m of muts) {
        // A batch RESTORE / PURGE acts on every row of its batch, like the real engine's overlay (ADR 0016).
        const batchOp = (m.op === Op.RESTORE || m.op === Op.PURGE) && m.trashBatchId !== "";
        const targets: [Map<string, Entity>, string][] = [[maps[m.entity]!, m.id]];
        if (batchOp) {
          for (const map of [lists, tasks, tags, goalRows, checkins] as Map<string, Entity>[]) {
            for (const [id, r] of map) if ((r as Task).deletedAt && (r as Task).trashBatchId === m.trashBatchId && id !== m.id) targets.push([map, id]);
          }
        }
        for (const [map, id] of targets) {
          const next = rebase(map.get(id), [m]);
          if (next) map.set(id, next);
          else map.delete(id);
        }
      }
    },
    tasksIn: (listId) => sorted(tasks.values(), (t) => t.listId === listId),
    childrenOf: (taskId) => sorted(tasks.values(), (t) => t.parentTaskId === taskId),
    listsIn: (parentId) => sorted(lists.values(), (l) => l.parentId === (parentId ?? "")),
    trashBatches: () => {
      const all = new Set<string>();
      for (const r of [...lists.values(), ...tasks.values(), ...tags.values(), ...goalRows.values()]) if (r.deletedAt && r.trashBatchId) all.add(r.trashBatchId);
      return [...all].sort();
    },
    inBatch: (batch) => {
      const inIt = (r: List | Task | Tag | Goal | GoalCheckin) => r.deletedAt !== undefined && r.trashBatchId === batch;
      return {
        lists: sorted(lists.values(), inIt),
        tasks: sorted(tasks.values(), inIt),
        tags: [...tags.values()].filter(inIt).sort(compareOrder),
        goals: [...goalRows.values()].filter(inIt).sort(compareOrder),
        goalCheckins: byId([...checkins.values()].filter(inIt)),
      };
    },
    taskTagLink: (id) => taskTags.get(id),
    tagsOf: (taskId) => links((l) => l.taskId === taskId),
    taggedWith: (tagId) => links((l) => l.tagId === tagId),
    attachment: (id) => attachmentRows.get(id),
    attachmentsOf: (taskId) => byId([...attachmentRows.values()].filter((a) => a.taskId === taskId)),
    attachments: () => attachmentRows.values(),
    isConfirmed: (kind, id) => confirmed.has(`${kind}:${id}`),
    settingsOf: (userId) => [...settings.values()].find((u) => u.userId === userId),
    repeatingTasks: () => sorted(tasks.values(), (t) => t.rrule !== ""),
    scheduledIn: (listId) => sorted(tasks.values(), (t) => t.listId === listId && (t.scheduleKind === ScheduleKind.ALL_DAY || t.scheduleKind === ScheduleKind.TIMED)),
    tasksInDays(from, to) {
      const want = new Set([LONG_BUCKET, ...Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => String(from + i))]);
      return sorted(tasks.values(), (t) => dayBuckets(t).some((k) => want.has(k)));
    },
    calendarAccounts: () =>
      [...calendarAccountRows.values()].sort((a, b) => Number(a.createdAt?.seconds ?? 0n) - Number(b.createdAt?.seconds ?? 0n) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    externalCalendars: (accountId) => [...externalCalendarRows.values()].filter((c) => accountId === undefined || c.accountId === accountId).sort(compareOrder),
    externalCalendar: (id) => externalCalendarRows.get(id),
    eventsInDays(from, to) {
      const want = new Set([LONG_BUCKET, ...Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => String(from + i))]);
      return byId([...externalEventRows.values()].filter((e) => dayBuckets(e).some((k) => want.has(k))));
    },
    externalEvent: (id) => externalEventRows.get(id),
    entitlements: () => byId(entitlementRows.values()),
    onReject(cb) {
      cbs.add(cb);
      return () => cbs.delete(cb);
    },
    reject(mutation, code, message = "rejected") {
      for (const cb of cbs) cb({ mutation, code, message });
    },
    subscribers: () => cbs.size,
    onChange(cb) {
      changeCbs.add(cb);
      return () => void changeCbs.delete(cb);
    },
    change(batch = {}) {
      const full: ChangeBatch = {
        task: [],
        list: [],
        tag: [],
        goal: [],
        goal_checkin: [],
        life_record: [],
        task_tag: [],
        user_settings: [],
        attachment: [],
        calendar_account: [],
        external_calendar: [],
        external_event: [],
        entitlement: [],
        ...batch,
      };
      for (const cb of changeCbs) {
        try {
          cb(full);
        } catch {
          // like the real engine: a faulty callback does not stop the others
        }
      }
    },
    changeSubscribers: () => changeCbs.size,
    onHide(cb) {
      hideCbs.add(cb);
      return () => void hideCbs.delete(cb);
    },
    hide() {
      for (const cb of hideCbs) {
        try {
          cb();
        } catch {
          // like the real engine: a faulty hook does not stop the others
        }
      }
    },
    hideHooks: () => hideCbs.size,
    archiveComplete: o.archiveComplete ?? true,
    archive,
    admits,
    async archived(after, limit) {
      const keys = [
        ...byId(archive.tasks.values()).map((row) => ({ kind: "task" as const, row })),
        ...byId(archive.links.values()).map((row) => ({ kind: "task_tag" as const, row })),
      ];
      const from = after ? keys.findIndex((k) => k.kind === after.kind && k.row.id === after.id) + 1 : 0;
      const page = keys.slice(from, from + Math.max(1, limit));
      const last = page.at(-1);
      const out = {
        tasks: page.flatMap((k) => (k.kind === "task" ? [k.row as Task] : [])),
        links: page.flatMap((k) => (k.kind === "task_tag" ? [k.row as TaskTag] : [])),
      };
      return from + page.length < keys.length && last ? { ...out, next: { kind: last.kind, id: last.row.id } } : out;
    },
    async admit(taskIds) {
      admits.push([...taskIds]);
      for (const id of taskIds) {
        const t = archive.tasks.get(id);
        if (!t || tasks.has(id)) continue;
        tasks.set(id, t);
        for (const l of archive.links.values()) if (l.taskId === id && !taskTags.has(l.id)) taskTags.set(l.id, l);
      }
    },
    onArchive(cb) {
      archiveCbs.add(cb);
      return () => void archiveCbs.delete(cb);
    },
    archiveEvent(e) {
      for (const cb of archiveCbs) {
        try {
          cb(e);
        } catch {
          // like the real engine: a faulty callback does not stop the others
        }
      }
    },
    archiveSubscribers: () => archiveCbs.size,
  };
}

export type FakeUi = { [K in keyof UiPorts]: Mock<UiPorts[K]> } & {
  /**
   * Sets what `selection()` answers (the app's selection, ADR 0015) without recording a `select`
   * port call. A selection without `items` is a single one (`items: [s]`); a multi-set (ADR 0023)
   * passes its `items`, the primary among them; a lone item a selection gesture picked passes `marked`.
   */
  setSelection(s: (SelectionItem & { items?: readonly SelectionItem[]; anchor?: string; marked?: true }) | null): void;
  /** Sets what `listSelection()` answers (the selected list ids, ADR 0039), `null` = none; no port call is recorded. `clearSelection` clears it too. */
  selectLists(ids: readonly string[] | null): void;
  /** The side panel `panel()` answers (M5a R18); `showPanel` sets it. Settable; `lists` by default. */
  shown: SidePanel;
  /** What `ask` answers (M5b A20): a choice's `value`, `undefined` = cancelled (the default). */
  answer: string | undefined;
};

/**
 * UI ports whose calls are recorded; `route()` is home, `confirm` resolves true, no editor is open,
 * nothing is selected, `stepSelection` moves nothing, `pickDate` is cancelled (a test answers
 * with `mockReturnValue` / `mockResolvedValue`), `ask` answers `answer` (cancelled by default),
 * `select` moves the selection like the app's (a single item, the calendar's unless the selection is
 * the sidebar's), `follow` moves its items like the app's (ADR 0023), `clearSelection` clears it and
 * the lists panel shows.
 */
/** An item's own fields (a selection passed as one sheds `items` and `anchor`). */
const itemOf = (s: SelectionItem): SelectionItem => ({
  id: s.id,
  surface: s.surface,
  ...(s.key !== undefined ? { key: s.key } : {}),
  ...(s.occurrence !== undefined ? { occurrence: s.occurrence } : {}),
});

/** Where `select` / `follow` put a moved item: the sidebar's stays the sidebar's, any other is the calendar's. */
const followSurface = (s: { surface: SelectionSurface | null } | null): SelectionSurface => (s?.surface === "sidebar" ? "sidebar" : "calendar");

export function fakeUi(): FakeUi {
  let open: { id: string; mode: "compact" | "full"; occurrence?: string } | null = null;
  let overlay: Overlay | null = null;
  let selected: Selection | null = null;
  let selectedLists: readonly string[] | null = null;
  let openedGoal: string | undefined;
  const ui: FakeUi = {
    route: vi.fn<UiPorts["route"]>(() => ({ name: "home" })),
    navigate: vi.fn<UiPorts["navigate"]>(),
    back: vi.fn<UiPorts["back"]>(),
    confirm: vi.fn<UiPorts["confirm"]>(async () => true),
    focus: vi.fn<UiPorts["focus"]>(),
    notify: vi.fn<UiPorts["notify"]>(),
    // Cancelled by default; a test answers with `mockResolvedValue`.
    pickList: vi.fn<UiPorts["pickList"]>(async () => undefined),
    layout: vi.fn<UiPorts["layout"]>(() => ({ narrow: false, pane: "lists" })),
    showPane: vi.fn<UiPorts["showPane"]>(),
    showSheet: vi.fn<UiPorts["showSheet"]>(),
    // The editor port keeps its state, like the app's: `editor()` answers what was opened last.
    openEditor: vi.fn<UiPorts["openEditor"]>((o) => void (open = { id: o.id, mode: o.mode, ...(o.occurrence !== undefined ? { occurrence: o.occurrence } : {}) })),
    closeEditor: vi.fn<UiPorts["closeEditor"]>(() => void (open = null)),
    editor: vi.fn<UiPorts["editor"]>(() => open),
    // Like the editor port: `overlay()` answers what `showOverlay` set last.
    overlay: vi.fn<UiPorts["overlay"]>(() => overlay),
    showOverlay: vi.fn<UiPorts["showOverlay"]>((o) => void (overlay = o)),
    openPaywall: vi.fn<UiPorts["openPaywall"]>(() => void (overlay = "paywall")),
    offerLifetime: vi.fn<UiPorts["offerLifetime"]>(),
    selection: vi.fn<UiPorts["selection"]>(() => selected),
    listSelection: vi.fn<UiPorts["listSelection"]>(() => selectedLists),
    selectLists: (ids) => void (selectedLists = ids === null || ids.length === 0 ? null : ids),
    setSelection: (s) => void (selected = s === null ? null : { ...s, items: s.items ?? [itemOf(s)] }),
    select: vi.fn<UiPorts["select"]>((s) => {
      const item = { id: s.id, surface: followSurface(selected), ...(s.occurrence !== undefined ? { occurrence: s.occurrence } : {}) };
      selected = { ...item, items: [item] };
    }),
    // As the app's: each item a move names becomes its `to`, duplicates merge, the primary follows.
    follow: vi.fn<UiPorts["follow"]>((moves) => {
      const c = selected;
      if (c === null) return;
      const same = sameSubject;
      const mapped = c.items.map((x) => {
        const m = moves.find((mv) => same(mv.from, x));
        return m === undefined ? x : { id: m.to.id, surface: followSurface(x), ...(m.to.occurrence !== undefined ? { occurrence: m.to.occurrence } : {}) };
      });
      const primary = mapped[c.items.findIndex((x) => same(x, c))]!;
      const items = mapped.filter((x, i) => mapped.findIndex((y) => same(x, y)) === i);
      selected = { ...items.find((x) => same(x, primary))!, items, ...(c.anchor !== undefined ? { anchor: c.anchor } : {}) };
    }),
    clearSelection: vi.fn<UiPorts["clearSelection"]>(() => void ((selected = null), (selectedLists = null))),
    answer: undefined,
    ask: vi.fn<UiPorts["ask"]>(async () => ui.answer),
    stepSelection: vi.fn<UiPorts["stepSelection"]>(() => undefined),
    pickDate: vi.fn<UiPorts["pickDate"]>(async () => undefined),
    shown: "lists",
    panel: vi.fn<UiPorts["panel"]>(() => ui.shown),
    showPanel: vi.fn<UiPorts["showPanel"]>((p) => void (ui.shown = p)),
    pickListCover: vi.fn<UiPorts["pickListCover"]>(),
    openEvent: vi.fn<UiPorts["openEvent"]>(),
    previewSound: vi.fn<UiPorts["previewSound"]>(),
    completed: vi.fn<UiPorts["completed"]>(),
    // No image block is selected; a test answers with `mockReturnValue`.
    selectedImage: vi.fn<UiPorts["selectedImage"]>(() => null),
    // No attachment block is selected; a test answers with `mockReturnValue`.
    selectedAttachment: vi.fn<UiPorts["selectedAttachment"]>(() => null),
    attach: vi.fn<UiPorts["attach"]>(),
    // The goal page port keeps its state, like the app's: `goal()` answers what `openGoal` set last.
    openGoal: vi.fn<UiPorts["openGoal"]>((id) => void (openedGoal = id)),
    closeGoal: vi.fn<UiPorts["closeGoal"]>(() => void (openedGoal = undefined)),
    goal: vi.fn<UiPorts["goal"]>(() => openedGoal),
    goalDialog: vi.fn<UiPorts["goalDialog"]>(),
    logProgress: vi.fn<UiPorts["logProgress"]>(),
  };
  return ui;
}

/** A `SidebarView` whose state a test sets directly (`groupBy`, `targetListId`, `targetPriority`, `targetTagId`; `setTarget` keeps the priority and the tag unless given). */
export interface FakeView extends SidebarView {
  groupBy: GroupBy;
  hideScheduled: boolean;
  targetListId: string | undefined;
  targetPriority: Priority;
  targetTagId: string | null;
  width: number;
  hidden: boolean;
  readonly collapsed: Set<string>;
  readonly doneOpen: Set<string>;
}

export function fakeView(
  over: Partial<Pick<FakeView, "groupBy" | "targetListId" | "targetPriority" | "targetTagId" | "hideScheduled" | "width" | "hidden">> & { reactive?: true } = {},
): FakeView {
  const { reactive, ...rest } = over;
  const collapsed = reactive ? new SvelteSet<string>() : new Set<string>();
  const doneOpen = reactive ? new SvelteSet<string>() : new Set<string>();
  return {
    groupBy: "list",
    hideScheduled: true,
    targetListId: undefined,
    targetPriority: 0,
    targetTagId: null,
    width: 320,
    hidden: false,
    collapsed,
    doneOpen,
    setGroupBy(g) {
      this.groupBy = g;
    },
    setWidth(px) {
      this.width = clampSidebarWidth(px);
    },
    setHidden(h) {
      this.hidden = h;
    },
    setHideScheduled(hide) {
      this.hideScheduled = hide;
    },
    isCollapsed: (key) => collapsed.has(key),
    toggleCollapsed: (key) => void (collapsed.delete(key) || collapsed.add(key)),
    foldCollapsed(keys, fold) {
      const next = foldGroups([...collapsed], keys, fold);
      collapsed.clear();
      for (const k of next) collapsed.add(k);
    },
    expand: (key) => void collapsed.delete(key),
    isDoneOpen: (listId) => doneOpen.has(listId),
    toggleDone: (listId) => void (doneOpen.delete(listId) || doneOpen.add(listId)),
    setTarget(listId, priority, tagId) {
      this.targetListId = listId;
      if (priority !== undefined) this.targetPriority = priority;
      if (tagId !== undefined) this.targetTagId = tagId;
    },
    ...rest,
  };
}

/**
 * A `CalendarView` whose state a test sets directly. `scrolls` records every `scrollTo` that
 * reached an attached target, `attach` registers one like the app's (the last one wins).
 */
export interface FakeCalendar extends CalendarView {
  /** The `e` key's remembered set (in memory). */
  beforeHideAll: readonly string[] | null;
  view: CalendarView["view"];
  days: number;
  pxPerMin: number;
  headerExpanded: boolean;
  headerLanes: number;
  dayProgress: boolean;
  freeScroll: boolean;
  nightOpen: boolean;
  readonly scrolls: CalendarScrollTarget[];
}

export function fakeCalendar(over: Partial<Pick<FakeCalendar, "view" | "days" | "pxPerMin" | "headerExpanded" | "headerLanes" | "dayProgress" | "freeScroll" | "nightOpen">> = {}): FakeCalendar {
  let target: { scrollTo(t: CalendarScrollTarget): void } | undefined;
  const scrolls: CalendarScrollTarget[] = [];
  return {
    view: "week",
    days: DEFAULT_DAYS,
    pxPerMin: DEFAULT_PX_PER_MIN,
    headerExpanded: false,
    headerLanes: DEFAULT_HEADER_LANES,
    dayProgress: true,
    freeScroll: false,
    nightOpen: false,
    setNightOpen(open) {
      this.nightOpen = open;
    },
    beforeHideAll: null,
    calendarsBeforeHideAll() {
      return this.beforeHideAll;
    },
    setCalendarsBeforeHideAll(ids) {
      this.beforeHideAll = ids;
    },
    scrolls,
    get visibleDays() {
      return this.view === "day" ? 1 : this.view === "week" ? 7 : this.days;
    },
    setView(v) {
      this.view = v;
    },
    setDays(n) {
      this.days = Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(n)));
    },
    setPxPerMin(px) {
      this.pxPerMin = clampPxPerMin(px);
    },
    toggleHeader() {
      this.headerExpanded = !this.headerExpanded;
    },
    toggleDayProgress() {
      this.dayProgress = !this.dayProgress;
    },
    toggleFreeScroll() {
      this.freeScroll = !this.freeScroll;
    },
    setHeaderLanes(n) {
      this.headerLanes = clampHeaderLanes(n);
      this.headerExpanded = false;
    },
    scrollTo(t) {
      target?.scrollTo(t);
    },
    attach(t) {
      const own = { scrollTo: (x: CalendarScrollTarget) => (scrolls.push(x), t.scrollTo(x)) };
      target = own;
      return () => {
        if (target === own) target = undefined;
      };
    },
    ...over,
  };
}

/**
 * A notifications controller (M5c R16) whose state a test sets (`setState`; default `off`, no
 * prompt): every call is recorded in `calls` by name, synchronously; `enable` / `disable` resolve
 * with `outcome`; `listen` keeps its callback in `opened`.
 */
export interface FakeNotifications extends Notifications {
  readonly calls: string[];
  outcome: PushOutcome;
  opened: ((t: { id: string; occurrence?: string }) => void) | undefined;
  setState(s: PushState, canPrompt?: boolean): void;
}

export function fakeNotifications(o: { state?: PushState; canPrompt?: boolean } = {}): FakeNotifications {
  let state: PushState = o.state ?? "off";
  let canPrompt = o.canPrompt ?? false;
  const n: FakeNotifications = {
    calls: [],
    outcome: { ok: true },
    opened: undefined,
    get state() {
      return state;
    },
    get canPrompt() {
      return canPrompt;
    },
    setState(s, c = false) {
      state = s;
      canPrompt = c;
    },
    enable: () => (n.calls.push("enable"), Promise.resolve(n.outcome)),
    disable: () => (n.calls.push("disable"), Promise.resolve(n.outcome)),
    refresh: () => (n.calls.push("refresh"), Promise.resolve()),
    syncZone: () => void n.calls.push("syncZone"),
    forget: () => (n.calls.push("forget"), Promise.resolve()),
    listen: (cb) => {
      n.calls.push("listen");
      n.opened = cb;
    },
    dispose: () => {
      n.calls.push("dispose");
      n.opened = undefined;
    },
  };
  return n;
}

/**
 * An attachments controller (M5d) for commands: `pending` is what `pendingUploads()` answers; every
 * call is recorded in `calls`; `ingest` answers `off`; `mutation` is the real builder; nothing loads.
 */
export interface FakeAttachments extends Attachments {
  pending: number;
  on: boolean;
  readonly calls: string[];
}

export function fakeAttachments(): FakeAttachments {
  const a: FakeAttachments = {
    pending: 0,
    on: true,
    calls: [],
    get enabled() {
      return a.on;
    },
    quota: 1024 ** 3,
    pendingUploads: async () => a.pending,
    local: () => undefined,
    url: async () => undefined,
    ingest: () => (a.calls.push("ingest"), { ok: false, reason: "off" }),
    mutation: createAttachment,
    retry: (id) => void a.calls.push(`retry ${id}`),
    load: async () => true,
    start: () => void a.calls.push("start"),
    dispose: () => void a.calls.push("dispose"),
  };
  return a;
}

export type FakeContext = Omit<CommandContext, "history" | "ui" | "run" | "view" | "calendar" | "notifications" | "attachments"> & {
  ui: FakeUi;
  view: FakeView;
  calendar: FakeCalendar;
  notifications: FakeNotifications;
  attachments: FakeAttachments;
  run: Mock<CommandContext["run"]>;
};

/**
 * A command context (without `history`, which the runner adds) around an engine. `run` records
 * calls and returns `'unavailable'`, for calling a command's `run` directly; `createCommands`
 * replaces it with the runner's own.
 */
export function fakeContext(engine: SyncEngine, over: Partial<FakeContext> = {}): FakeContext {
  return {
    engine,
    account: {} as Account,
    auth: {} as AuthClient,
    inboxId: () => undefined,
    ui: fakeUi(),
    view: fakeView(),
    calendar: fakeCalendar(),
    notifications: fakeNotifications(),
    attachments: fakeAttachments(),
    run: vi.fn<CommandContext["run"]>(() => "unavailable"),
    now: () => new Date(0),
    demo: false,
    access: fakeAccess(),
    ...over,
  };
}

/**
 * The account's access for a context (billing spec §5.4): no row by default, so it can edit; `{canEdit: false}` stands
 * for an ended trial. `current` is writable, so a test can end or restore access mid-way.
 */
export function fakeAccess(o: Partial<Access> = {}): { current: Access } {
  return { current: { ...accessOf(undefined, 0), ...o } };
}
