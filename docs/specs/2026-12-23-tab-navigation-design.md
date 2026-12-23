# Tab navigation: a switch — design

- **Status:** approved by the owner in chat, 2026-12-23. What the agent decided is marked **[agent]**.
- **Changed the same day:** the owner, using it: "turn it off in the whole app". Popovers and dialogs kept `Tab` at first, and
  a dialog opened with `g s` had a ring. §2 to §4 are the result.
- **Context:** [selection design](2026-11-16-m4c-selection-design.md) (Tab stops, the selection follows focus),
  [ADR 0011](../adr/0011-user-settings-synced-entity.md) (synced preferences).

## 1. Why

A `Tab` pressed by accident throws the focus to another part of the app. It is more than a ring: a focused calendar
item becomes the selection, so the next Delete trashes it, and a focused sidebar row becomes the list a new task goes to.
Hiding the ring would only hide the jump, so the jump itself is what the setting turns off.

## 2. Behaviour

Settings → Tasks, under "Delete tasks with": **Tab navigation**, on by default, "Tab moves the focus between buttons
and tasks." The command is `settings.tabNavigation` (`⌘K`: "Tab navigation: on / off"), so the keyboard turns it back on.

With it off, `Tab` and `Shift+Tab` do nothing anywhere: on the main screen, in the editor, in a picker, in a dialog. Only a
control with its own use of `Tab` keeps it (a subtask or a list item indents, a table goes to its next cell, a menu closes).

No ring shows either, however a dialog or an editor was opened. One stays: on what an arrow, `j` / `k` or a delete moved
the focus to, since a person walking the days of a date picker or the tasks of the calendar has to see where they are.

`j` / `k`, the arrows and every shortcut are unchanged. Sign-in pages are outside the signed-in shell and never change.

**Non-goals:** the phones (no such key; their sync carries the field), other keys, a per-device value.

## 3. Approaches

1. **Hold the key in the whole app (chosen).** One bubble listener, after every control has had its say, and `Dialog`'s trap.
2. **Hide the ring only.** The selection and the new-task target still jump, now unseen.
3. **Hold `Tab` on the main screen only.** Shipped first; the owner still met the ring in the settings and the editor.
4. **`tabindex="-1"` on every control of the page.** Touches every component, and a new one would forget it.

## 4. How

- `UserSettings.tab_navigation_off` (46, `bool`), migration 00060, false by default, a plain masked field; additive, no
  protocol bump **[agent]**. Stored inverted, as `celebrations_off`, so every existing row keeps `Tab`.
- `ui/tab-hold.ts` `holdTab(e)`: `Shell` calls it first in its window `keydown`; it prevents the default, so `Popover`'s own
  `Tab` order rests. `Dialog` stops the key itself, so it asks `tabHeld()`.
- `ui/input-modality.ts` `setTabNavigation(on)` holds the state. Off, `data-input` follows the focus instead of the key:
  `keyboard` when a walking key brought it, `pointer` otherwise.
