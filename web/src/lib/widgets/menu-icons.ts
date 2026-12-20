import type { CommandId } from "../commands";
import { ICONS } from "../ui";

// Feather icons (https://feathericons.com, MIT, Copyright (c) 2013-2023 Cole Bemis): inner markup copied verbatim from
// the `feather-icons` package, drawn with `<Icon paths={…} />`. Only the menus and the task editor draw these, so they
// live in the menu's lazy chunk, not in the shell's `ui/icons.ts` (M5 covers R1).

export const FLAG =
  "<path d=\"M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z\"></path><line x1=\"4\" y1=\"22\" x2=\"4\" y2=\"15\"></line>";
/** Reopen, whichever command it is the other side of. */
export const ROTATE_CCW = "<polyline points=\"1 4 1 10 7 10\"></polyline><path d=\"M3.51 15a9 9 0 1 0 2.13-9.36L1 10\"></path>";
const CHECK_CIRCLE = "<path d=\"M22 11.08V12a10 10 0 1 1-5.93-9.14\"></path><polyline points=\"22 4 12 14.01 9 11.01\"></polyline>";
const X_CIRCLE = "<circle cx=\"12\" cy=\"12\" r=\"10\"></circle><line x1=\"15\" y1=\"9\" x2=\"9\" y2=\"15\"></line><line x1=\"9\" y1=\"9\" x2=\"15\" y2=\"15\"></line>";
const SKIP_FORWARD = "<polygon points=\"5 4 15 12 5 20 5 4\"></polygon><line x1=\"19\" y1=\"5\" x2=\"19\" y2=\"19\"></line>";
const EDIT_2 = "<path d=\"M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z\"></path>";
const EDIT = "<path d=\"M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7\"></path><path d=\"M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z\"></path>";
const CORNER_DOWN_RIGHT = "<polyline points=\"15 10 20 15 15 20\"></polyline><path d=\"M4 4v7a4 4 0 0 0 4 4h12\"></path>";
const CORNER_LEFT_UP = "<polyline points=\"14 9 9 4 4 9\"></polyline><path d=\"M20 20h-7a4 4 0 0 1-4-4V4\"></path>";
const COPY = "<rect x=\"9\" y=\"9\" width=\"13\" height=\"13\" rx=\"2\" ry=\"2\"></rect><path d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"></path>";
const IMAGE = "<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\" ry=\"2\"></rect><circle cx=\"8.5\" cy=\"8.5\" r=\"1.5\"></circle><polyline points=\"21 15 16 10 5 21\"></polyline>";
const X_SQUARE = "<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\" ry=\"2\"></rect><line x1=\"9\" y1=\"9\" x2=\"15\" y2=\"15\"></line><line x1=\"15\" y1=\"9\" x2=\"9\" y2=\"15\"></line>";
const LIST = "<line x1=\"8\" y1=\"6\" x2=\"21\" y2=\"6\"></line><line x1=\"8\" y1=\"12\" x2=\"21\" y2=\"12\"></line><line x1=\"8\" y1=\"18\" x2=\"21\" y2=\"18\"></line><line x1=\"3\" y1=\"6\" x2=\"3.01\" y2=\"6\"></line><line x1=\"3\" y1=\"12\" x2=\"3.01\" y2=\"12\"></line><line x1=\"3\" y1=\"18\" x2=\"3.01\" y2=\"18\"></line>";
const ARCHIVE = "<polyline points=\"21 8 21 21 3 21 3 8\"></polyline><rect x=\"1\" y=\"3\" width=\"22\" height=\"5\"></rect><line x1=\"10\" y1=\"12\" x2=\"14\" y2=\"12\"></line>";
const FILE_TEXT = "<path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"></path><polyline points=\"14 2 14 8 20 8\"></polyline><line x1=\"16\" y1=\"13\" x2=\"8\" y2=\"13\"></line><line x1=\"16\" y1=\"17\" x2=\"8\" y2=\"17\"></line><polyline points=\"10 9 9 9 8 9\"></polyline>";
const CHECK_SQUARE = "<polyline points=\"9 11 12 14 22 4\"></polyline><path d=\"M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11\"></path>";
const BOOKMARK = "<path d=\"M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z\"></path>";
const TRASH_2 = ICONS["trash-2"];

/** The icon of an action in every menu that lists it: one table, so the same action never has two. */
export const MENU_ICONS: Partial<Record<CommandId, string>> = {
  "task.toggleDone": CHECK_CIRCLE,
  "task.toggleWontDo": X_CIRCLE,
  "task.skipOccurrence": SKIP_FORWARD,
  "task.setPriority": FLAG,
  "task.startRename": EDIT_2,
  "task.newSubtask": CORNER_DOWN_RIGHT,
  "task.duplicate": COPY,
  "task.detachOccurrence": EDIT,
  "task.pickCover": IMAGE,
  "task.removeCover": X_SQUARE,
  "task.useListCover": CORNER_LEFT_UP,
  "task.pickList": LIST,
  "task.toggleBacklog": ARCHIVE,
  "task.toNote": FILE_TEXT,
  "task.toTask": CHECK_SQUARE,
  "task.delete": TRASH_2,
  "list.startRename": EDIT_2,
  "list.new": CORNER_DOWN_RIGHT,
  "list.pickCover": IMAGE,
  "list.removeCover": X_SQUARE,
  "list.pickParent": LIST,
  "list.delete": TRASH_2,
  "tag.startRename": EDIT_2,
  "tag.delete": TRASH_2,
  "goal.editDialog": EDIT_2,
  "goal.pin": BOOKMARK,
  "goal.delete": TRASH_2,
};

/** The flag's colour by priority, as on the task's checkbox: none has the quiet grey. */
export const PRIORITY_TONES: Partial<Record<number, string>> = { 3: "var(--pop-red-ink)", 2: "var(--pop-amber-ink)", 1: "var(--pop-blue-ink)" };
