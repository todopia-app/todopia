import { t, tk } from "../../core/i18n";
import type { Command, CommandContext, SettingsSection, SidePanel } from "../types";
import { SETTINGS_SECTIONS, settingsSections } from "../settings-sections";
import { sidebarHidden } from "./sidebar";
import { leaveGoal } from "./goal";

// App-level commands: undo/redo, the overlays and navigation (spec M1c §2.4, M4a §4.2-§4.3).

export const undo: Command<"app.undo"> = {
  id: "app.undo",
  title: t("Undo"),
  shortcut: "mod+z",
  repeat: true, // a held ⌘Z keeps undoing, as native apps do
  when: (ctx) => ctx.history.canUndo,
  run: (ctx) => {
    ctx.history.undo();
    return { kind: "effect" };
  },
};

export const redo: Command<"app.redo"> = {
  id: "app.redo",
  title: t("Redo"),
  shortcut: "shift+mod+z",
  repeat: true,
  when: (ctx) => ctx.history.canRedo,
  run: (ctx) => {
    ctx.history.redo();
    return { kind: "effect" };
  },
};

export const palette: Command<"app.palette"> = {
  id: "app.palette",
  title: t("Command palette"),
  shortcut: "mod+k",
  keywords: tk("search, find, commands, go to"),
  // The palette closes itself on its own shortcut (M4a spec §5.6).
  when: (ctx) => ctx.ui.overlay() !== "palette",
  run: (ctx) => {
    ctx.ui.showOverlay("palette");
    return { kind: "effect" };
  },
};

export const shortcuts: Command<"app.shortcuts"> = {
  id: "app.shortcuts",
  title: t("Keyboard shortcuts"),
  shortcut: "?",
  keywords: tk("help, keys, hotkeys, cheat sheet"),
  when: (ctx) => ctx.ui.overlay() !== "shortcuts",
  run: (ctx) => {
    ctx.ui.showOverlay("shortcuts");
    return { kind: "effect" };
  },
};

export const search: Command<"app.search"> = {
  id: "app.search",
  title: t("Search tasks"),
  shortcut: "mod+f",
  keywords: tk("find, tasks, tag"),
  // Available everywhere: from settings it goes home first; narrow, it shows the lists pane.
  run: (ctx) => {
    if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
    if (ctx.ui.layout().narrow) ctx.ui.showPane("lists");
    ctx.ui.focus({ kind: "search" });
    return { kind: "effect" };
  },
};

export const reload: Command<"app.reload"> = {
  id: "app.reload",
  title: t("Reload"),
  // Only the upgrade notice offers it ("todopia was updated — reload to continue"): never in menus or `⌘K`.
  internal: true,
  run: (ctx) => {
    ctx.account.reload();
    return { kind: "effect" };
  },
};

export const home: Command<"nav.home"> = {
  id: "nav.home",
  title: t("Back to planner"),
  when: (ctx) => ctx.ui.route().name === "settings" || ctx.ui.route().name === "connect",
  run: (ctx) => {
    ctx.ui.back();
    return { kind: "effect" };
  },
};

export const settings: Command<"nav.settings"> = {
  id: "nav.settings",
  server: true,
  title: t("Settings"),
  shortcut: "g s",
  keywords: tk("preferences"),
  when: (ctx) => ctx.ui.route().name !== "settings",
  run: (ctx) => {
    ctx.ui.navigate({ name: "settings" });
    return { kind: "effect" };
  },
};

const section = (id: SettingsSection | undefined) => SETTINGS_SECTIONS.find((s) => s.id === id);

/**
 * Opens the settings on one section (settings polish 2026-11-21): a `⌘K` row per section, "Settings: Calendar" …, found
 * by what the section holds ("password" → Account) and only by a query (the empty palette keeps one "Settings"); over
 * the open settings it switches the section.
 */
export const settingsSection: Command<"nav.settingsSection"> = {
  id: "nav.settingsSection",
  server: true,
  title: (_ctx, a) => t("Settings: {section}", { section: section(a?.section)?.title ?? "" }),
  keywords: (a) => section(a?.section)?.words ?? [],
  searchOnly: true,
  variants: (ctx) => settingsSections(ctx.account.account?.attachments, ctx.access.current.billing).map((s) => ({ section: s.id })),
  when: (_ctx, a) => !!section(a?.section),
  run: (ctx, a) => {
    ctx.ui.navigate({ name: "settings", section: a.section });
    return { kind: "effect" };
  },
};

/** Expands every ancestor of a list (not the list itself). */
export function expandAncestors(ctx: CommandContext, id: string): void {
  // `seen` guards against a cycle in corrupt data.
  const seen = new Set<string>([id]);
  for (let p = ctx.engine.lists.get(id)?.parentId; p && !seen.has(p); p = ctx.engine.lists.get(p)?.parentId) {
    seen.add(p);
    ctx.view.expand(p);
  }
}

/**
 * Shows a list's row and makes it the target of `c` and the drafts (M4a spec §4.3), calling the
 * ports in this order: the home route, the lists pane (narrow), List grouping (the only mode where
 * a list is a row), every ancestor expanded, the target, the row's focus. Shared by `nav.inbox`
 * and `list.reveal`.
 */
export function revealList(ctx: CommandContext, id: string): void {
  if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
  if (ctx.ui.layout().narrow) ctx.ui.showPane("lists");
  if (ctx.view.groupBy !== "list") ctx.view.setGroupBy("list");
  expandAncestors(ctx, id);
  ctx.view.setTarget(id);
  ctx.ui.focus({ kind: "listRow", id });
}

export const inbox: Command<"nav.inbox"> = {
  id: "nav.inbox",
  title: t("Go to Inbox"),
  shortcut: "g i",
  keywords: tk("home, lists"),
  when: (ctx) => ctx.inboxId() !== undefined,
  run: (ctx) => {
    const id = ctx.inboxId();
    if (id === undefined) return null;
    revealList(ctx, id);
    return { kind: "effect" };
  },
};

// The narrow shell shows one pane at a time (M2b spec §5.7).

export const lists: Command<"nav.lists"> = {
  id: "nav.lists",
  title: t("Show lists"),
  when: (ctx) => ctx.ui.layout().narrow && ctx.ui.layout().pane !== "lists",
  run: (ctx) => {
    ctx.ui.showPane("lists");
    return { kind: "effect" };
  },
};

export const calendar: Command<"nav.calendar"> = {
  id: "nav.calendar",
  title: t("Go to calendar"),
  shortcut: "g c",
  keywords: tk("week, day, schedule"),
  // Available everywhere: from settings it goes home first; narrow, it shows the calendar pane.
  run: (ctx) => {
    leaveGoal(ctx);
    if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
    if (ctx.ui.layout().narrow) ctx.ui.showPane("calendar");
    ctx.ui.focus({ kind: "calendar" });
    return { kind: "effect" };
  },
};

/** Whether the panel `p` is the one in view: shown on home, and narrow, on the lists pane (A2); a hidden sidebar shows none. */
function panelInView(ctx: CommandContext, p: SidePanel): boolean {
  const { narrow, pane } = ctx.ui.layout();
  return ctx.ui.route().name === "home" && ctx.ui.panel() === p && (!narrow || pane === "lists") && !sidebarHidden(ctx);
}

/**
 * `nav.backlog` / `nav.trash` (M5a A2, R9): close the panel when it is the one in view, else open it
 * (home first when off it, the lists pane when narrow: the panel lives there), then focus the
 * shown panel's header control (A4). `nav.lists` stays the narrow pane switch: it never closes a panel.
 */
function panelToggle(p: "backlog" | "trash", closeTitle: string, goTitle: string): Pick<Command<"nav.backlog">, "title" | "when" | "run"> {
  return {
    title: (ctx) => (panelInView(ctx, p) ? closeTitle : goTitle),
    when: (ctx) => ctx.inboxId() !== undefined,
    run: (ctx) => {
      const close = panelInView(ctx, p);
      if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
      const { narrow, pane } = ctx.ui.layout();
      if (narrow && pane !== "lists") ctx.ui.showPane("lists");
      ctx.ui.showPanel(close ? "lists" : p);
      ctx.ui.focus({ kind: "panel" });
      return { kind: "effect" };
    },
  };
}

export const backlog: Command<"nav.backlog"> = {
  id: "nav.backlog",
  shortcut: "g b",
  keywords: tk("someday, later, panel"),
  ...panelToggle("backlog", t("Close backlog"), t("Go to backlog")),
};

export const trash: Command<"nav.trash"> = {
  id: "nav.trash",
  shortcut: "g t",
  keywords: tk("deleted, bin, restore, panel"),
  ...panelToggle("trash", t("Close trash"), t("Go to trash")),
};

/**
 * `j` / `k` (M4c spec §4.5): the app's port steps the selection to the next / previous task item of
 * its surface and focuses it; a compact editor follows it (A11), so the peek tracks the cursor. A
 * held key repeats it. `extend` (`shift+j` / `shift+k`, ADR 0023): the stepped item joins the
 * selection as its primary instead of replacing it, and a compact editor closes instead of following
 * (opening it for the stepped task would adopt that task alone and collapse the set).
 */
function step(by: 1 | -1, extend = false): Pick<Command<"nav.next">, "when" | "run" | "repeat"> {
  return {
    repeat: true,
    when: (ctx) => ctx.ui.route().name === "home",
    run: (ctx) => {
      const id = extend ? ctx.ui.stepSelection(by, true) : ctx.ui.stepSelection(by);
      if (id === undefined) return null;
      // Focus stays on the stepped item: the editor's title taking it would turn the next `j` into text.
      // M5b: the stepped selection may name an occurrence (a calendar card); the peek follows it there.
      const occurrence = ctx.ui.selection()?.id === id ? ctx.ui.selection()?.occurrence : undefined;
      if (ctx.ui.editor()?.mode === "compact") {
        if (extend) ctx.ui.closeEditor();
        else ctx.ui.openEditor({ id, mode: "compact", focus: false, ...(occurrence !== undefined && { occurrence }) });
      }
      return { kind: "effect" };
    },
  };
}

export const nextTask: Command<"nav.next"> = { id: "nav.next", title: t("Next task"), shortcut: "j", ...step(1) };

export const prevTask: Command<"nav.prev"> = { id: "nav.prev", title: t("Previous task"), shortcut: "k", ...step(-1) };

export const extendNext: Command<"nav.extendNext"> = {
  id: "nav.extendNext",
  searchOnly: true,
  title: t("Add the next task to the selection"),
  shortcut: "shift+j",
  ...step(1, true),
};

export const extendPrev: Command<"nav.extendPrev"> = {
  id: "nav.extendPrev",
  searchOnly: true,
  title: t("Add the previous task to the selection"),
  shortcut: "shift+k",
  ...step(-1, true),
};

/**
 * `Esc` over a multi-set (ADR 0023, multi-selection spec §4.2, R12), a marked item (a lone item a selection
 * gesture picked: it shows as a set's member, owner bug 2026-11-22) or a list set (ADR 0039): clears it. Unavailable with none or one
 * unmarked item, with an editor open (its `Esc` closes it first) and with the cheat sheet open, so the key
 * falls through to the shell's own `Esc` (the settings screen's, the backlog's and the trash's close).
 * A text field or a dialog keeps its own `Esc` (the keymap, and the shell's modal check). The palette does not
 * make it unavailable: `⌘K` snapshots its rows while it is the open overlay, and "Clear selection" belongs in it.
 * A selection is app state, not data: no step.
 */
export const clearSelection: Command<"selection.clear"> = {
  id: "selection.clear",
  title: t("Clear selection"),
  shortcut: "Escape",
  keywords: tk("deselect, unselect"),
  when: (ctx) => {
    const s = ctx.ui.selection();
    const set = (s !== null && (s.items.length > 1 || s.marked === true)) || ctx.ui.listSelection() !== null;
    return set && ctx.ui.editor() === null && ctx.ui.overlay() !== "shortcuts";
  },
  run: (ctx) => {
    ctx.ui.clearSelection();
    return { kind: "effect" };
  },
};
