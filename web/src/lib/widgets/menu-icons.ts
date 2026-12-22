import type { CommandId } from "../commands";

// Tabler icons (https://tabler.io/icons, MIT, Copyright (c) 2020-2026 Paweł Kuna): inner markup copied verbatim from the
// outline set of the `@tabler/icons` package (3.60.0), without the invisible bounding box each file starts with, drawn
// with `<Icon paths={…} />`. Only the menus (which thin the stroke, `ui/Menu`) and the task editor (the flag) draw these, so
// they live in the menu's lazy chunk, not in the shell's Feather `ui/icons.ts`.

export const FLAG =
  '<path d="M5 5a5 5 0 0 1 7 0a5 5 0 0 0 7 0v9a5 5 0 0 1 -7 0a5 5 0 0 0 -7 0v-9" /><path d="M5 21v-7" />';
/** No priority. */
export const FLAG_OFF =
  '<path d="M5 5v16" /><path d="M19 5v9" /><path d="M7.641 3.645a5 5 0 0 1 4.359 1.355a5 5 0 0 0 7 0" /><path d="M5 14a5 5 0 0 1 7 0a4.984 4.984 0 0 0 3.437 1.429m3.019 -.966c.19 -.14 .371 -.294 .544 -.463" /><path d="M3 3l18 18" />';
/** Reopen, whichever command it is the other side of. */
export const ROTATE =
  '<path d="M19.95 11a8 8 0 1 0 -.5 4m.5 5v-5h-5" />';
const CIRCLE_CHECK = '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /><path d="M9 12l2 2l4 -4" />';
const CIRCLE_MINUS = '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /><path d="M9 12l6 0" />';
const SKIP_FORWARD = '<path d="M4 5v14l12 -7l-12 -7" /><path d="M20 5l0 14" />';
const PENCIL = '<path d="M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4" /><path d="M13.5 6.5l4 4" />';
const PENCIL_SHARE = '<path d="M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4" /><path d="M13.5 6.5l4 4" /><path d="M16 22l5 -5" /><path d="M21 21.5v-4.5h-4.5" />';
const SUBTASK = '<path d="M6 9l6 0" /><path d="M4 5l4 0" /><path d="M6 5v11a1 1 0 0 0 1 1h5" /><path d="M12 8a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1l0 -2" /><path d="M12 16a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1l0 -2" />';
const CORNER_LEFT_UP = '<path d="M18 18h-6a3 3 0 0 1 -3 -3v-10l-4 4m8 0l-4 -4" />';
const COPY = '<path d="M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666" /><path d="M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1" />';
const PHOTO = '<path d="M15 8h.01" /><path d="M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12" /><path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5" /><path d="M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3" />';
const PHOTO_X = '<path d="M15 8h.01" /><path d="M13 21h-7a3 3 0 0 1 -3 -3v-12a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v7" /><path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l3 3" /><path d="M14 14l1 -1c.928 -.893 2.072 -.893 3 0" /><path d="M22 22l-5 -5" /><path d="M17 22l5 -5" />';
const FOLDER_SYMLINK = '<path d="M3 21v-4a3 3 0 0 1 3 -3h5" /><path d="M8 17l3 -3l-3 -3" /><path d="M3 11v-5a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8" />';
const ARCHIVE = '<path d="M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2" /><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-10" /><path d="M10 12l4 0" />';
const NOTE = '<path d="M13 20l7 -7" /><path d="M13 20v-6a1 1 0 0 1 1 -1h6v-7a2 2 0 0 0 -2 -2h-12a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7" />';
const SQUARE_CHECK = '<path d="M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14" /><path d="M9 12l2 2l4 -4" />';
const PINNED = '<path d="M9 4v6l-2 4v2h10v-2l-2 -4v-6" /><path d="M12 16l0 5" /><path d="M8 4l8 0" />';
const TRASH = '<path d="M4 7l16 0" /><path d="M10 11l0 6" /><path d="M14 11l0 6" /><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12" /><path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" />';

/** The icon of an action in every menu that lists it: one table, so the same action never has two. */
export const MENU_ICONS: Partial<Record<CommandId, string>> = {
  "task.toggleDone": CIRCLE_CHECK,
  "task.toggleWontDo": CIRCLE_MINUS,
  "task.skipOccurrence": SKIP_FORWARD,
  "task.setPriority": FLAG,
  "task.startRename": PENCIL,
  "task.newSubtask": SUBTASK,
  "task.duplicate": COPY,
  "task.detachOccurrence": PENCIL_SHARE,
  "task.pickCover": PHOTO,
  "task.removeCover": PHOTO_X,
  "task.useListCover": CORNER_LEFT_UP,
  "task.pickList": FOLDER_SYMLINK,
  "task.toggleBacklog": ARCHIVE,
  "task.toNote": NOTE,
  "task.toTask": SQUARE_CHECK,
  "task.delete": TRASH,
  "list.startRename": PENCIL,
  "list.new": SUBTASK,
  "list.pickCover": PHOTO,
  "list.removeCover": PHOTO_X,
  "list.pickParent": FOLDER_SYMLINK,
  "list.delete": TRASH,
  "tag.startRename": PENCIL,
  "tag.delete": TRASH,
  "goal.editDialog": PENCIL,
  "goal.pin": PINNED,
  "goal.unpin": PINNED,
  "goal.delete": TRASH,
};

/** The flag's colour by priority, as on the task's checkbox: none has the quiet grey. */
export const PRIORITY_TONES: Partial<Record<number, string>> = { 3: "var(--pop-red-ink)", 2: "var(--pop-amber-ink)", 1: "var(--pop-blue-ink)" };
