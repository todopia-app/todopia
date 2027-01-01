import { t, tk } from "../../core/i18n";
import { areAllGroupsCollapsed, groupKeys } from "../../model/collapse-all";
import { setHideCompleted, setHideCompletedSubtasks, setHideNotes } from "../../model/settings";
import { SIDEBAR_DEFAULT_WIDTH, clampSidebarWidth } from "../../model/sidebar-view";
import type { Command, CommandContext } from "../types";
import { row } from "./settings";

// Sidebar view commands (M2b spec §5.1): settings of the per-device view state (`ctx.view`), so
// they are commands like every other setting (invariant 2). They never touch the store.

export const groupBy: Command<"sidebar.groupBy"> = {
  id: "sidebar.groupBy",
  title: (_ctx, a) => (a.by === "priority" ? t("Group by priority") : a.by === "tag" ? t("Group by tag") : t("Group by list")),
  variants: () => [{ by: "list" }, { by: "priority" }, { by: "tag" }],
  when: (ctx, a) => ctx.view.groupBy !== a.by,
  run: (ctx, a) => {
    ctx.view.setGroupBy(a.by);
    return { kind: "effect" };
  },
};

// "Hide scheduled tasks": the lists show only the tasks without a time on the calendar (the default);
// the toggle shows them all. Only the lists panel has a filter (the backlog has no dates).
export const toggleScheduled: Command<"sidebar.toggleScheduled"> = {
  id: "sidebar.toggleScheduled",
  title: (ctx) => (ctx.view.hideScheduled ? t("Show scheduled tasks") : t("Hide scheduled tasks")),
  when: (ctx) => ctx.ui.panel() === "lists",
  run: (ctx) => {
    ctx.view.setHideScheduled(!ctx.view.hideScheduled);
    return { kind: "effect" };
  },
};

// "Hide completed tasks": the lists show no "Completed" block. Unlike the scheduled filter it is a
// synced preference (`user_settings.hide_completed`, ADR 0011): a data result with `undo: false`,
// unavailable until the settings row has arrived. The backlog has no "Completed" block.
export const toggleCompleted: Command<"sidebar.toggleCompleted"> = {
  id: "sidebar.toggleCompleted",
  title: (ctx) => (row(ctx)?.hideCompleted ? t("Show completed tasks") : t("Hide completed tasks")),
  keywords: tk("done, finished, completed, hide, show"),
  when: (ctx) => ctx.ui.panel() === "lists" && row(ctx) !== undefined,
  run(ctx) {
    const s = row(ctx)!;
    const m = setHideCompleted(s, !s.hideCompleted);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// "Hide notes" (notes 2026-11-21): the sidebar shows no notes, nor their subtrees, in the lists and the
// backlog panel; search still finds them. A synced preference (`user_settings.hide_notes`, ADR 0011): a
// data result with `undo: false`, unavailable until the settings row has arrived.
export const toggleNotes: Command<"sidebar.toggleNotes"> = {
  id: "sidebar.toggleNotes",
  title: (ctx) => (row(ctx)?.hideNotes ? t("Show notes") : t("Hide notes")),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const s = row(ctx)!;
    const m = setHideNotes(s, !s.hideNotes);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// "Hide completed subtasks" (owner 2026-11-24): by default a parent shows its closed subtasks under it, so its
// progress reads in the list; this hides them. A synced preference (`user_settings.hide_completed_subtasks`, ADR 0011).
export const toggleCompletedSubtasks: Command<"sidebar.toggleCompletedSubtasks"> = {
  id: "sidebar.toggleCompletedSubtasks",
  title: (ctx) => (row(ctx)?.hideCompletedSubtasks ? t("Show completed subtasks") : t("Hide completed subtasks")),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const s = row(ctx)!;
    const m = setHideCompletedSubtasks(s, !s.hideCompletedSubtasks);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const toggleCollapsed: Command<"sidebar.toggleCollapsed"> = {
  id: "sidebar.toggleCollapsed",
  title: (ctx, a) => (ctx.view.isCollapsed(a.key) ? t("Expand") : t("Collapse")),
  // Refuses a call without arguments: the palette offers a command without `variants` when it is
  // available with none (spec M4a §4.1; guarded in defs.test.ts).
  when: (_ctx, a) => a !== undefined,
  run: (ctx, a) => {
    ctx.view.toggleCollapsed(a.key);
    return { kind: "effect" };
  },
};

// "Collapse all" / "Expand all" (owner 2026-11-25 on Android, ported to web): folds every live task with subtasks
// and every group of the current grouping at once, or opens them all when every one is folded. Per-device view state
// (ADR 0011: no undo step). Available in the Lists panel only, matching Android and iOS.
export const toggleCollapseAll: Command<"sidebar.toggleCollapseAll"> = {
  id: "sidebar.toggleCollapseAll",
  title: (ctx) => (areAllGroupsCollapsed(ctx.engine, ctx.view.groupBy, ctx.view.isCollapsed) ? t("Expand all") : t("Collapse all")),
  keywords: tk("fold, unfold, lists, subtasks"),
  when: (ctx) => ctx.ui.panel() === "lists" && (ctx.view.groupBy !== "list" || ctx.inboxId() !== undefined),
  run(ctx) {
    const keys = groupKeys(ctx.engine, ctx.view.groupBy);
    if (keys.length === 0) return null;
    ctx.view.foldCollapsed(keys, !keys.every(ctx.view.isCollapsed));
    return { kind: "effect" };
  },
};

export const toggleDone: Command<"sidebar.toggleDone"> = {
  id: "sidebar.toggleDone",
  title: (ctx, a) => (ctx.view.isDoneOpen(a.listId) ? t("Hide completed") : t("Show completed")),
  // Refuses a call without arguments: the palette offers a command without `variants` when it is
  // available with none (spec M4a §4.1; guarded in defs.test.ts).
  when: (_ctx, a) => a !== undefined,
  run: (ctx, a) => {
    ctx.view.toggleDone(a.listId);
    return { kind: "effect" };
  },
};

/** The right panel is a wide-screen slot on the home route: a narrow screen's Lists pane is always reachable (the hide does not apply there). */
const slotShown = (ctx: CommandContext): boolean => ctx.ui.route().name === "home" && !ctx.ui.layout().narrow;

/**
 * Whether the right panel (lists, backlog, trash) is hidden in this layout: the stored flag, never
 * on a narrow screen. The commands that need the panel (the panel toggles) read it.
 */
export const sidebarHidden = (ctx: CommandContext): boolean => ctx.view.hidden && !ctx.ui.layout().narrow;

// Hide / show the whole right panel (the calendar takes the full width): view state like the grouping,
// an effect with no undo step (ADR 0011). `]` in any layout (the keymap reads `BracketRight` there).
export const toggleHidden: Command<"sidebar.toggleHidden"> = {
  id: "sidebar.toggleHidden",
  title: (ctx) => {
    const { narrow, sheet } = ctx.ui.layout();
    return narrow ? (sheet ? t("Close the lists") : t("Open the lists under the calendar")) : ctx.view.hidden ? t("Show sidebar") : t("Hide sidebar");
  },
  shortcut: "]",
  keywords: tk("panel, lists, backlog, trash, toggle, collapse, full width"),
  // On a phone the lists are a sheet under the calendar (ADR 0094): the same key, the sheet's half in place of the panel.
  when: (ctx) => ctx.ui.route().name === "home" && (!ctx.ui.layout().narrow || ctx.ui.layout().pane === "calendar"),
  run: (ctx) => {
    const { narrow, sheet } = ctx.ui.layout();
    if (narrow) ctx.ui.showSheet(!sheet);
    else ctx.view.setHidden(!ctx.view.hidden);
    return { kind: "effect" };
  },
};

// The drag handle's commit (once, on release), its keys and its double-click. One variant, the
// default width: the palette's "Reset sidebar width" (offered while the width differs).
export const setWidth: Command<"sidebar.setWidth"> = {
  id: "sidebar.setWidth",
  title: (_ctx, a) => (a.px === SIDEBAR_DEFAULT_WIDTH ? t("Reset sidebar width") : t("Set sidebar width")),
  keywords: tk("resize, wider, narrower, panel"),
  variants: () => [{ px: SIDEBAR_DEFAULT_WIDTH }],
  // Refuses a call without arguments (spec M4a §4.1; guarded in defs.test.ts) and a width the panel already has.
  when: (ctx, a) => a !== undefined && slotShown(ctx) && !ctx.view.hidden && clampSidebarWidth(a.px) !== ctx.view.width,
  run: (ctx, a) => {
    ctx.view.setWidth(a.px);
    return { kind: "effect" };
  },
};
