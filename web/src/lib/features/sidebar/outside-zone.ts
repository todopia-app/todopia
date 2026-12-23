import type { Commands } from "../../commands";
import { resolveDrop, taskPlace, type DragItem, type DropIndicator, type DropRules, type DropTarget } from "../../model/drop";
import type { Row } from "../../model/sidebar";
import type { SyncEngine } from "../../sync";
import type { DropZone } from "../../widgets";
import { autoScrollSpeed } from "../../widgets/drag";

// The sidebar's outside drop zone (subtask-drag spec; calendar-to-sidebar spec), a lazy chunk of its own
// (`assets/outside-zone-[hash].js`, notes 2026-11-21 shell cut): `app` preloads it at idle and the sidebar
// registers the zone once it has landed, so until then a drag from elsewhere finds no zone over the list.
//
// A drag from elsewhere (the task editor's subtasks) over the list resolves with the same `resolveDrop`, the
// task's place coming from the store (it may have no row: `DropRules.source`). Only in the lists view (not the
// backlog, not while searching). The sidebar's own drags never reach this zone: their pointer is inside their
// own scroller, this list. The source's ghost keeps following the pointer (`ghost: "source"`); the list
// auto-scrolls here. A task dragged off the calendar (`offCalendar`) also loses its date: its own place is a
// target too (`samePlace`), the drop is one `task.unscheduleTo`, refused (blocked) when that is unavailable (a
// repeating task), and any live task is taken (a done one is blocked), so a release over the list never lands
// back on the calendar. A step dragged off a goal page (`offGoal`) likewise loses its goal: its own place is a target
// too, the drop is one `task.unlinkGoalTo` (⌥ copies it as any outside drop does).

export interface OutsideZoneDeps {
  engine: SyncEngine;
  commands: Commands;
  /** The list scroller (the zone's element). */
  list(): HTMLElement | undefined;
  /** The backlog shows, or a search: the zone takes nothing. */
  closed(): boolean;
  rows(): Row[];
  rowHeight(): number;
  /** Px from the top of the scroller's content to the first row (the goals above the rows). */
  rowsTop(): number;
  /** The sidebar's own drop rules (`canMoveList`, `canNest`). */
  rules: DropRules;
  /** The sidebar's "hide scheduled" and "hide notes" (a hidden task is in no count). */
  hidden(): { scheduled: boolean; notes: boolean };
  /** A calendar task lands between the rows, never inside one (`DropRules.beside`). */
  beside(): boolean;
  /** The sidebar's own drop: exactly one command. */
  runDrop(item: DragItem, t: DropTarget, copy: boolean): void;
  /** Draws the indicator over the rows. */
  show(indicator: DropIndicator): void;
}

const NO_DROP = { target: { kind: "none" }, indicator: { kind: "none" } } as const;
const BLOCKED_DROP = { target: { kind: "none" }, indicator: { kind: "blocked" } } as const;
const offCalendar = (item: DragItem) => item.kind === "task" && item.offCalendar === true;
const offGoal = (item: DragItem) => item.kind === "task" && item.offGoal === true && item.offCalendar !== true;

export function createOutsideZone(d: OutsideZoneDeps): DropZone<DragItem> {
  const e = d.engine;
  const outsideRules: DropRules = {
    ...d.rules,
    source: (id) => {
      const h = d.hidden();
      return taskPlace(e, id, h.scheduled, h.notes);
    },
  };
  const offCalendarRules: DropRules = { ...outsideRules, samePlace: true };
  /** A calendar task's drop at `t` as the command that runs it, when it is available: `task.unscheduleTo`, with ⌥ a `task.duplicate` of a copy without a date. */
  function offDrop(item: DragItem, t: DropTarget, copy: boolean): (() => unknown) | undefined {
    if (t.kind !== "task-move" && t.kind !== "task-priority" && t.kind !== "task-retag") return undefined;
    if (copy) {
      const args = { items: [{ id: item.id }], to: { ...t, unschedule: true as const } };
      return d.commands.available("task.duplicate", args) ? () => d.commands.run("task.duplicate", args) : undefined;
    }
    const args = { id: item.id, to: t };
    return d.commands.available("task.unscheduleTo", args) ? () => d.commands.run("task.unscheduleTo", args) : undefined;
  }
  /** A goal step's drop at `t` without ⌥: `task.unlinkGoalTo`, when it is available. */
  function unlinkDrop(item: DragItem, t: DropTarget): (() => unknown) | undefined {
    if (t.kind !== "task-move" && t.kind !== "task-priority" && t.kind !== "task-retag") return undefined;
    const args = { id: item.id, to: t };
    return d.commands.available("task.unlinkGoalTo", args) ? () => d.commands.run("task.unlinkGoalTo", args) : undefined;
  }
  let carry = 0;
  function resolve(item: DragItem, y: number, copy: boolean) {
    const el = d.list();
    if (!el || d.closed()) return NO_DROP;
    const rect = el.getBoundingClientRect();
    const off = offCalendar(item);
    const unlink = offGoal(item) && !copy;
    if (off && taskPlace(e, item.id) === undefined) return BLOCKED_DROP; // done: no sidebar place
    const base = off ? { ...offCalendarRules, beside: d.beside() } : unlink ? offCalendarRules : outsideRules;
    const r = resolveDrop(d.rows(), item, y - rect.top - el.clientTop + el.scrollTop - d.rowsTop(), d.rowHeight(), copy ? { ...base, copy: true } : base);
    if (off) return r.target.kind !== "none" && !offDrop(item, r.target, copy) ? BLOCKED_DROP : r;
    return unlink && r.target.kind !== "none" && !unlinkDrop(item, r.target) ? BLOCKED_DROP : r;
  }
  return {
    ghost: "source",
    element: d.list,
    accepts: (item) => {
      if (item.kind !== "task" || d.closed()) return false;
      if (!offCalendar(item)) return taskPlace(e, item.id) !== undefined;
      const t = e.tasks.get(item.id);
      return t !== undefined && !t.deletedAt;
    },
    over(item, _x, y, copy) {
      const el = d.list();
      if (el) {
        const rect = el.getBoundingClientRect();
        const speed = autoScrollSpeed(y, rect.top, rect.bottom);
        if (speed === 0) carry = 0;
        else {
          carry += speed;
          const step = Math.trunc(carry);
          if (step !== 0) {
            const before = el.scrollTop;
            el.scrollTop = before + step;
            carry = el.scrollTop !== before ? carry - step : 0;
          }
        }
      }
      const r = resolve(item, y, copy);
      d.show(r.indicator);
      return { allowed: r.target.kind !== "none" };
    },
    leave() {
      d.show({ kind: "none" });
      carry = 0;
    },
    drop(item, _x, y, copy) {
      const r = resolve(item, y, copy);
      d.show({ kind: "none" });
      carry = 0;
      if (r.target.kind === "none") return;
      if (offCalendar(item)) offDrop(item, r.target, copy)?.();
      else if (offGoal(item) && !copy) unlinkDrop(item, r.target)?.();
      else d.runDrop(item, r.target, copy);
    },
  };
}
