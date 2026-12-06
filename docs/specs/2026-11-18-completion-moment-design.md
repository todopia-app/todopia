# Completion moment v2 (sparks and sound): design

- **Status:** approved by the owner 2026-11-18; built on `polish/completion-moment` (amendments below).
- **Context:** [M2a spec](2026-11-13-m2a-design-system-design.md) §3.6 (the completion moment this replaces);
  [ADR 0011](../adr/0011-preferences-and-view-state.md) (synced preferences, `undo: false`, the Title case
  addendum this copies); [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md) (occurrences);
  the playground the owner chose from: [`docs/design/completion-moment/playground.html`](../design/completion-moment/playground.html)
  (open it in a browser; variant 4 "Искры", sounds "Пузырь" and "Стекло").

## Intent

todopia is named after the dopamine of getting things done. Today, completing a task gives a 300 ms
pulse of the checkbox. The owner wants a moment that feels rewarding, so closing a task is a small
pleasure, without distracting from the work. The owner compared eight animations and six sounds in a
playground and chose:

- **Animation:** "Sparks" (variant 4).
- **Sound:** "Bubble" by default, "Glass" as the alternative, and Off. The choice lives in the settings and
  `⌘K`, and it syncs across devices (approach A below).
- **Rising note:** completing tasks in a row climbs a pentatonic step each time.
- **Fill:** unchanged (`--primary`). The playground's mint fill was rejected.

## Goals

1. The checkbox completion animation becomes "Sparks". The box dips and springs back, the check draws
   in, and eight short rays flash around the box, then the title's strike-through draws in.
2. A short synthesized sound plays when the user completes a task by their own action. Two sounds,
   Bubble (default) and Glass, with Off as a third choice.
3. Completions in quick succession raise the pitch one step each, so a streak sounds like a climb.
4. The sound choice is a synced user preference, set from `⌘K` and the settings screen, and it is no
   undo step.

## Non-goals

- No volume control (one fixed level, the playground's default). No custom sounds and no uploads.
- No change to what completing does to data (`task.toggleDone`, `completeTree`, `completeRepeat` stay as
  they are).
- No haptics (native apps later).
- No sound or animation for reopening a task.

## Anti-goals (a failure even if it works)

- The UI waits for the sound, or the store update waits for the animation (invariant 1). The store
  changes at once, as today.
- The sound plays when the user did not just complete something: on a change from another device, on
  `⌘Z` / `⇧⌘Z`, when a list opens, or twice for one completion (the same task visible in the sidebar and
  on the calendar).
- The animation shifts layout or reflows rows (only `transform`, `opacity`, and paint properties animate).
- The shell grows past its budget. The sound code stays out of the shell.
- `⌘Z` undoes the sound setting instead of the user's last task change.

## Approaches considered (storage of the sound choice)

- **A. Synced `user_settings` field (chosen by the owner).** It works exactly like `title_case`: an additive
  proto field, a migration, server validation, and a command with `undo: false`. The choice follows the
  user to every device, and future native apps read the same value. Costs a Go-side change.
- B. Per-device `localStorage` (like the calendar zoom). Web only and no server work, but every new device
  starts from the default, and it breaks the rule that a user's preferences sync (ADR 0011).

Where the sound is triggered was settled with the owner as part of the design (see Sound below): in the
completion command, not in the `Checkbox`. A `Checkbox` plays its animation on any unchecked → checked
change of a mounted box, including remote changes and undo, and there can be two boxes for one task.

## Design

### 1. Animation (the `Checkbox`, `lib/ui`)

It replaces M2a §3.6's pulse. The trigger is unchanged. It plays on the unchecked → checked change of a
mounted box (sidebar row, calendar card, header lane, subtask list, editor), including the keyboard `x`,
and never on a box that mounts checked or on unchecking.

The timings come from playground variant 4 ("Искры"). The playground code is the reference for the
exact curves.

- **Box:** a spring: scale 1 → 0.8 (18%) → 1.2 (50%) → 0.95 (72%) → 1.03 (88%) → 1, 460 ms, `ease-in-out`.
  The fill is `--primary` as today.
- **Check:** the stroke draws in over 240 ms after a 100 ms delay.
- **Rays:** eight short rays, 2 px wide and 6 px long, evenly spaced (offset 22.5° from the axes). They
  start 10 px from the box centre, travel to 21 px, shorten to a fifth and fade. 460 ms, starting at 70 ms,
  `cubic-bezier(.15,.75,.35,1)`. Colours alternate between the box's tone (the priority ink, or
  `--primary` when the task has no priority) and `--brand`.
- **Title:** the strike-through draws left to right over 260 ms after a 140 ms delay, while the colour
  fades to `--muted-foreground` over 400 ms. On a wrapped title each line may draw at the same time.
  This applies wherever a completed title is struck through (sidebar row, calendar card, header lane).
- **Length:** `COMPLETE_MS` becomes **540**. The sidebar linger (`LINGER_MS`) is derived from it and
  follows. The row then moves to "Completed" as today.
- **Reduced motion:** no spring, rays, or strike draw, only the end state (as today). The sound is not
  motion and still plays.
- **Constraints:** no DOM added to a box at rest (a hundred rows must not carry eight spare elements
  each) and no JS per frame. CSS on the existing state change (a pseudo-element or an element that exists
  only while completing) is the expected shape; the builder picks. Where a surface clips its content (the
  calendar card has `overflow: hidden`), the rays may be partly cut by the card edge. **[agent] call:**
  accepted, the card is not made to overflow, because its text must stay clipped.
- **Occurrences (owner's decision):** completing an occurrence of a repeating task gets the same
  moment as a plain task, everywhere the user can do it. The daily habit is where the moment matters
  most. ADR 0017 creates a done copy and advances the series, so there are two cases:
  - **Calendar card / header lane:** the box the user clicked may be replaced by the done copy's box,
    which mounts checked and does not animate. Make the clicked box's completion animate, for example by
    keying the card so the same box flips, in whatever way keeps ADR 0017's model.
  - **Sidebar series row and the task editor:** the box stays unchecked by design (the series stays to-do
    and moves to its next date; the editor renders `checked={done && occ === undefined}`). Here the box plays
    a **flash**: the full completion (fill, spring, check draw, rays) runs once, then the box returns to
    unchecked at the end of the animation, and the row shows the series' next date. No strike-through
    (the title belongs to the series, which is not done). This needs a "play once" signal to the `Checkbox`
    besides its checked-transition trigger. The completion command emits it for the series it completed,
    through the app (the same `UiPorts` path as the sound, or a sibling), and the boxes showing that series
    subscribe. How the signal reaches the boxes is the builder's call. It must not touch the store, and a box
    that is not mounted ignores it. Only boxes of the series that would otherwise not animate flash (a calendar
    box that already animates by its transition does not play twice).
  If either case cannot be done without bending ADR 0017's model, stop and raise it.

### 2. Sound

- **When:** in `task.toggleDone`, when its result completes something by the user's action: a task
  (`completeTree`) or an occurrence (`completeRepeat`). There is no sound for reopening, for an unavailable
  run or a `null` result, for undo or redo (the runner re-applies stack entries without running the command),
  or for remote deltas. One run means one sound, however many subtasks `completeTree` completes. The builder
  greps for any other command whose step sets a task to done by the user's action and covers it the same way;
  today there is none.
- **How:** the command calls a new `UiPorts` method (the commands layer never imports features or
  components), which `app` implements. The name and signature are the builder's call. The app reads the
  user's sound preference and, unless it is Off, plays it through the sound module. The call returns at once
  and never awaits anything.
- **The module:** a small Web Audio synthesizer with no audio files. It lives in a lazy chunk (the shell is
  near its budget), preloaded when the shell is idle, like the confirm host (`app/confirm-chunk.ts`). A
  completion before the chunk has loaded plays once it arrives, or is dropped if it arrives later than
  ~150 ms (a late sound feels broken). The `AudioContext` is created on the first play, which always comes
  from a user gesture (click, key). A suspended context is resumed. Where Web Audio is unavailable, it stays
  silent and never throws.
- **Layer:** the module is pure browser code with no store. It belongs in `lib/ui` (layer 2) or in `app`.
  The builder picks and adds it to the layering table and the right `AGENTS.md`.
- **The sounds:** taken verbatim from the playground's `SOUNDS.bubble` and `SOUNDS.glass` (oscillators,
  frequencies, glides, gains, decays). The master gain is the playground's default volume: `0.6 × 0.4 = 0.24`.
  - Bubble: two quick rising sine "bloops" (480 → 950 Hz, then 720 → 1400 Hz, 65 ms apart).
  - Glass: a bell-like sine at 2093 Hz with two quiet partials and a ~1 s decay.
- **Rising note:** a completion within 3.5 s of the previous one moves one step up the scale
  `[1, 9/8, 5/4, 3/2, 5/3, 2]` and stays at the top. A pause of 3.5 s or more starts again at 1. The state is
  per tab and in memory. The step logic is a pure function (time of the previous play and step in, ratio and
  new step out) so it can be unit-tested.

### 3. The setting

- **Proto:** `UserSettings` gains `CompletionSound completion_sound = 14;` with a new enum
  `CompletionSound { COMPLETION_SOUND_UNSPECIFIED = 0; COMPLETION_SOUND_BUBBLE = 1; COMPLETION_SOUND_GLASS = 2;
  COMPLETION_SOUND_OFF = 3; }`. Field **14**, because 9–11 belong to `m5c/reminders`, 12 is `title_case`, and 13
  is `hide_completed` on `polish/hide-completed`. The change is additive and must pass `buf breaking`.
- **Database:** migration **00016** (00012 reminders, 00014 task cover and 00015 hide completed are taken by
  unmerged branches; check goose ordering on merge, as HANDOFF notes for 00013). It adds a `completion_sound`
  column that defaults to Bubble for new and existing rows. Store and validate it the way `time_format` is
  stored and validated (server rejects an unknown or unspecified value on update). The client treats
  UNSPECIFIED (an old row or an old client) as Bubble.
- **Command:** `settings.completionSound {sound: "bubble" | "glass" | "off"}`, a data result with `undo: false`.
  It is unavailable while the `user_settings` row has not arrived or for an invalid value, like `settings.titleCase`.
  Titles: `Completion sound` for the bare command, and `Completion sound: Bubble` / `Glass` / `Off` for the
  variants. Keywords: sound, audio, mute, chime, bubble, glass, celebrate, complete.
- **Preview:** choosing Bubble or Glass, from `⌘K` or the settings screen, plays that sound once at the base
  pitch, so the user hears what they picked. **[agent] call:** a picker for sounds you cannot hear is guesswork.
- **Settings screen:** the Tasks section (`features/account/TasksSection`) gains a "Completion sound" row with
  Bubble / Glass / Off (the existing `Segmented`), next to Title case. **[agent] call:** the owner named `⌘K`.
  The screen row is one line more, and a setting is expected where the other settings are.

### 4. Budgets and checks

- The shell gains only the port call, the command and the preference read (a few hundred bytes). The synth
  goes in its own chunk with its own `size-limit` line (expected well under 2 KB gz).
- Tests (the builder plans the exact list):
  - Unit: the rising-note step function. `task.toggleDone` calls the port once on a completion and on an
    occurrence completion, and not on reopen, unavailable, or undo / redo. `settings.completionSound` (values,
    `undo: false`, unavailable before the row).
  - Server: entity validation and the integration tests, mirroring `title_case`.
  - Browser: the `Checkbox` plays the completion on the transition only (as today's tests), with the new length,
    and plays the flash on the signal and returns unchecked. The settings row runs the command.
  - e2e: completing a repeating task from the sidebar flashes its box, and the row shows the next date.
  - e2e: the setting changes from `⌘K` and survives a reload. A completion calls the sound module (a stub
    `AudioContext`; nobody listens in CI).
- Docs: M2a §3.6 gets an amendment pointing here. ADR 0011 gets an addendum like Title case's. Every touched
  `AGENTS.md` is updated. HANDOFF records the field and migration numbers.

## Left to the builder

- The `UiPorts` method's name and shape, and how the preview reaches the app.
- The CSS technique for the rays and the strike draw, within the constraints above.
- Where the synth module lives (`lib/ui` or `app`).
- How the calendar's occurrence box is made to animate, and how the flash signal reaches the sidebar and
  editor boxes.
- The exact test list and the order of the work.

## Branch

`polish/completion-moment`. **[agent] call:** the implementation builds on top of `polish/hide-completed`
(rebased onto it, or onto `main` once that branch is merged). That branch holds field 13 and migration 00015,
and it moves Floating UI into a lazy chunk (shell 150.09 → 144.53 KB gz). On today's `main` the shell has
~120 B left, which this change does not fit.

## Amendments (as built)

Rulings made while building, none of which changes the design's intent.

- **R4 (title colour).** The calendar card and the header lane keep their title colour when completed: no fade to
  `--muted-foreground`. A done card or bar already dims to opacity 0.55, so a second fade would only muddy it. Only
  the sidebar row fades the colour (§1 "Title"); the strike-through draws on all three surfaces. *Amended
  2026-11-20 (UX polish 3, owner-approved): the calendar card and the header lane have no strike-through; a done
  one is the checked box and the 0.55 opacity, and its title reads whole. The sidebar row keeps the drawn strike.*
- **Coarse pointer.** On a coarse pointer the box is the 22 px touch box, and the rays scale with it
  (`scale: calc(22/18)`), so the burst keeps its proportion to the box.
- **R1 (who flashes).** The flash is only for a box that would not animate by its own transition. `TaskRow` and
  `TaskEditor` flash while the task is not done (`celebrating(id) && !done`); `Card` and `HeaderLanes` flash only the
  done copy of an occurrence (`item.done && celebrating(item.task)`), never the series' own card.
- **R5 (reduced motion).** Under reduced motion a flash still shows the fill and the check for its duration: it is a
  state (the box says "done, moving on"), not motion. The spring, the rays and the strike draw stay off, as for a
  plain completion.
