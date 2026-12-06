import { createSelection, type AppSelection, type SelectionOptions } from "../src/app/selection.svelte";
import { inputMode } from "../src/lib/ui";
import type { Selection, SelectionGroup } from "../src/lib/commands";
import type { FakeUi } from "./commands-fixtures";

// The app's real selection (`app/selection.svelte.ts`) wired exactly as `Shell` wires it, for the
// surfaces' browser tests (multi-selection pre-flight F6: features cannot import `src/app`, and the
// focus / press race of Review Focus 1 is pinned only where the real model meets real focus in
// Chromium and WebKit): window capture `pointerdown` → `press`, capture `pointerup` /
// `pointercancel` → `release`, capture `keydown` → `key`, `focusin` → `track`, bubble `click` → `click`,
// capture `contextmenu` → `menu`. `props` are the sidebar's selection props as `Shell` derives them (A31:
// the selected id unless the selection is the calendar's, the row key only when it is the
// sidebar's; one `group` object per multi-set). With `ui`, the fake ports read and move it like
// `Shell`'s: `selection()`, `select`, `follow`, `clearSelection`, and `openEditor` adopts. The keyboard
// reader is `Shell`'s (`ui`'s `inputMode()`: a lone calendar item is seen by its ring in keyboard mode).

export interface WiredSelection {
  readonly selection: AppSelection;
  /** The sidebar's `selectedId`, `selectedKey` and `group`, live (getters: pass the object as props, or spread its getters). */
  readonly props: { readonly selectedId: string | undefined; readonly selectedKey: string | undefined; readonly group: SelectionGroup | undefined };
  /** The selected items as `id` (or `id@occurrence`), the primary marked with `*`. */
  ids(): string[];
  dispose(): void;
}

export function wireSelection(o: SelectionOptions & { ui?: FakeUi } = {}): WiredSelection {
  const selection = createSelection({ keyboard: () => inputMode() === "keyboard", ...o });
  const press = (e: PointerEvent) => selection.press(e);
  const release = (e: PointerEvent) => selection.release(e);
  const key = () => selection.key();
  const track = (e: FocusEvent) => selection.track(e.target);
  const click = (e: MouseEvent) => selection.click(e);
  const menu = (e: MouseEvent) => selection.menu(e.target);
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("focusin", track);
  window.addEventListener("click", click);
  window.addEventListener("contextmenu", menu, true);

  const ui = o.ui;
  if (ui) {
    ui.selection.mockImplementation(() => selection.current);
    ui.select.mockImplementation(selection.select);
    ui.follow.mockImplementation(selection.follow);
    ui.clearSelection.mockImplementation(() => selection.set(null));
    const open = ui.openEditor.getMockImplementation();
    ui.openEditor.mockImplementation((e) => {
      open?.(e);
      selection.adopt(e.id);
    });
  }

  // `Shell`'s `group`: one object per selection change, none for a single selection.
  let seen: Selection | null = null;
  let group: SelectionGroup | undefined;
  const props = {
    get selectedId() {
      const c = selection.current;
      return c?.surface === "calendar" ? undefined : c?.id;
    },
    get selectedKey() {
      const c = selection.current;
      return c?.surface === "sidebar" ? c.key : undefined;
    },
    get group() {
      const c = selection.current;
      if (c !== seen) {
        seen = c;
        group = c && c.items.length >= 2 ? { items: c.items, ids: new Set(c.items.map((i) => i.id)) } : undefined;
      }
      return group;
    },
  };

  return {
    selection,
    props,
    ids() {
      const c = selection.current;
      if (!c) return [];
      return c.items.map((i) => `${i.id}${i.occurrence === undefined ? "" : `@${i.occurrence}`}${i.id === c.id && i.occurrence === c.occurrence ? "*" : ""}`);
    },
    dispose() {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("focusin", track);
      window.removeEventListener("click", click);
      window.removeEventListener("contextmenu", menu, true);
    },
  };
}
