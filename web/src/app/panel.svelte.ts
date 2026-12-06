import { untrack } from "svelte";
import type { Route, SidePanel } from "../lib/commands";
import type { SyncEngine } from "../lib/sync";

// The side panel (M5a spec §4.4, A1, R15): the lists, the backlog or the trash in the sidebar's slot.
// App UI state behind `UiPorts.panel()` / `showPanel(p)`; never persisted, synced or an undo step.
// `Shell` owns it, clears a sidebar selection and the search query on a change (A6, A7) and renders
// the sidebar's mode or the trash from it.

export interface AppPanel {
  readonly current: SidePanel;
  /** Shows `p`; nothing changes when it is shown already. */
  show(p: SidePanel): void;
}

export function createPanel(): AppPanel {
  let current = $state<SidePanel>("lists");
  return {
    get current() {
      return current;
    },
    show(p) {
      if (p !== current) current = p;
    },
  };
}

/**
 * The panel's lifetime (A1), for `Shell`'s init: back to the lists when the route leaves home (the
 * settings screen always returns to the lists) and on an engine change, before the update. Entering
 * home keeps the panel: `nav.backlog` from the settings screen navigates home, then shows the backlog.
 */
export function guardPanel(panel: AppPanel, route: () => Route, engine: () => SyncEngine | undefined): void {
  let first = true;
  let last: SyncEngine | undefined;
  $effect.pre(() => {
    const away = route().name !== "home";
    const e = engine();
    const swapped = !first && e !== last;
    first = false;
    last = e;
    if (away || swapped) untrack(() => panel.show("lists"));
  });
}
