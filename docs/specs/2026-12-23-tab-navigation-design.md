# Tab navigation: a switch — design

- **Status:** approved by the owner in chat, 2026-12-23. What the agent decided is marked **[agent]**.
- **Context:** [selection design](2026-11-16-m4c-selection-design.md) (Tab stops, the selection follows focus),
  [ADR 0011](../adr/0011-user-settings-synced-entity.md) (synced preferences).

## 1. Why

A `Tab` pressed by accident throws the focus to another part of the app. It is more than a ring: a focused calendar
item becomes the selection, so the next Delete trashes it, and a focused sidebar row becomes the list a new task goes to.
Hiding the ring would only hide the jump, so the jump itself is what the setting turns off.

## 2. Behaviour

Settings → Tasks, under "Delete tasks with": **Tab navigation**, on by default, "Tab moves the focus between buttons
and tasks." The command is `settings.tabNavigation` (`⌘K`: "Tab navigation: on / off"), so the keyboard turns it back on.

With it off, `Tab` and `Shift+Tab`:

| Where | What happens |
|---|---|
| The main screen (calendar, sidebar, top bar), nothing open | Nothing: focus, selection and the ring stay as they are |
| A popover is open (the compact editor, a picker) | The focus walks its controls and wraps at the ends; from the page behind it, it enters the popover. Never onto the page |
| A dialog (the full editor, settings, `⌘K`) | As today: the dialog's own trap |
| A control with its own use of `Tab` (a subtask or a list item indents, a menu closes) | As today |

`j` / `k`, the arrows and every shortcut are unchanged. Sign-in pages are outside the signed-in shell and never change.

**Non-goals:** the phones (no such key; their sync carries the field), other keys, a per-device value.

## 3. Approaches

1. **Hold the key on the page (chosen).** One bubble listener, after every control has had its say.
2. **Hide the ring only.** The selection and the new-task target still jump, now unseen.
3. **Hold `Tab` everywhere.** Moving between the fields of the editor and the dialogs is wanted, and a slip there costs little.
4. **`tabindex="-1"` on every control of the page.** Touches every component, and a new one would forget it.

## 4. How

- `UserSettings.tab_navigation_off` (46, `bool`), migration 00060, false by default, a plain masked field; additive, no
  protocol bump **[agent]**. Stored inverted, as `celebrations_off`, so every existing row keeps `Tab`.
- `ui/tab-hold.ts`: `holdTab(e)` (the table above) and `tabHeld()` (no dialog and no popover is open). `Shell` calls `holdTab`
  first in its window `keydown` while the preference is off; it prevents the default, so `Popover`'s own `Tab` order rests.
- `trackInputMode` takes `held`: a held `Tab` leaves `data-input` alone, or a clicked card would grow a ring.
