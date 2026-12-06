// Feather icons (https://feathericons.com, MIT, Copyright (c) 2013-2023 Cole Bemis): inner markup copied
// verbatim from the `feather-icons` package, drawn with `<Icon paths={…} />`. Only the task editor draws
// these, so they live here, in the task-editor chunk, not in the shell's `ui/icons.ts` (M5 covers R1).

export const MAXIMIZE_2 =
  "<polyline points=\"15 3 21 3 21 9\"></polyline><polyline points=\"9 21 3 21 3 15\"></polyline><line x1=\"21\" y1=\"3\" x2=\"14\" y2=\"10\"></line><line x1=\"3\" y1=\"21\" x2=\"10\" y2=\"14\"></line>";

export const FLAG =
  "<path d=\"M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z\"></path><line x1=\"4\" y1=\"22\" x2=\"4\" y2=\"15\"></line>";

// The schedule chip of a task with reminders (M5c A26).
export const BELL =
  "<path d=\"M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9\"></path><path d=\"M13.73 21a2 2 0 0 1-3.46 0\"></path>";

// The tag field's add button (an empty tag set shows the bare tag mark).
export const TAG =
  "<path d=\"M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z\"></path><line x1=\"7\" y1=\"7\" x2=\"7.01\" y2=\"7\"></line>";

// Inline title edit button when the title renders clickable links (spec 2026-12-02-task-links-design.md).
export const EDIT_2 =
  "<path d=\"M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z\"></path>";

// External-link indicator beside clickable title links (spec 2026-12-02-task-links-design.md).
export const EXTERNAL_LINK =
  "<path d=\"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6\"></path><polyline points=\"15 3 21 3 21 9\"></polyline><line x1=\"10\" y1=\"14\" x2=\"21\" y2=\"3\"></line>";
