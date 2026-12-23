import { tabHeld } from "./input-modality";

/**
 * While Tab navigation is off (`tabHeld`), keeps focus where it is on a `Tab` / `Shift+Tab` no control handled, on the
 * page and in a popover. `Shell` calls it in its window `keydown`: after every control inside had its say (a subtask
 * indents) and before `Popover`'s own Tab order, which leaves a prevented key alone. `Dialog` keeps its `Tab` to itself
 * and asks `tabHeld`.
 */
export function holdTab(e: KeyboardEvent): void {
  if (!tabHeld() || e.key !== "Tab" || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
}
