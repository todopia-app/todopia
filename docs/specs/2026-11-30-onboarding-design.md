# Onboarding — the welcome tour

Status: approved by the owner (2026-11-30: "do it as you see fit"; the calls marked *builder's call* are mine). Web only; the native clients follow later.

## 0. Since 2026-12-23: the live demo (owner; [ADR 0095](../adr/0095-welcome-tour-plays-the-demo.md))

The tour is the landing's window in a modal, in place of the twelve cards with clips. Sections 3, 4, 6 and 7 below describe the first
tour and are kept as history; the intent, "when it shows" and "seen" (§5) stand.

- **What the person sees:** "Welcome to todopia", the landing's nine tabs (Plan, Goals, Shortcuts, Covers, Weather, Tasks, Google Calendar,
  TickTick import, Todoist import), the real app playing the open tab's scene in the person's own theme, the scene's three short steps with the
  current one lit, and Start planning. The scenes go on by themselves; a picked tab plays at once.
- **A phone:** the whole screen, eight tabs (no Shortcuts), a part of the app that follows the scene, one step at a time, Start planning at the bottom.
- **For real:** Google Calendar and the two imports have a button that closes the tour and opens the real thing.
- **Only to be watched:** a press does not reach the demo, or a person would add tasks to it and lose them. Their own empty calendar, with its hint, is
  one press away.
- **Closing:** Start planning, ×, `Esc`, a click beside it. **Again:** ⌘K, "Welcome tour".
- **Existing accounts** see nothing new: the flag is the same.

## 1. Intent

A person who has just signed up (later: just bought Pro) lands on an empty planner. In a minute they should know
what todopia can do and how to use it, without stress, without getting stuck, and with a good first impression:
the visuals are what catch people (owner 2026-11-30). The answer is a welcome modal of short, silent video clips —
one main feature per card, one or two lines of text — that the person walks through or skips at any moment.

## 2. Goals, non-goals, anti-goals

Goals
- After the tour the person knows the main features and how to use each (the drag, lists, completion, ⌘Z, ⌘K, …).
- The list of cards itself shows the scope of the app at a glance ("what can it do?").
- Nothing blocks: Skip tour is always one click away; any card can be opened in any order.
- Scales: a new feature is one more card (a data entry and a recorded clip), no change to the modal's code.
- Pro features are visible as Pro, so the person knows what Pro gives.

Non-goals
- No interactive product tour (spotlights, "do this now" steps) and no in-app contextual tips — a separate idea.
- No "What's new" for existing users: cards added later are seen only by people who sign up after (owner 2026-11-30).
- No billing or Pro gating: the PRO badge is a label (billing does not exist yet).
- Android and iOS: later, with their own design pass.

Anti-goals (a failure even if it works)
- A long, tiring walk: 11 forced steps with no sense of the whole.
- The modal coming back: on a second device, after a sign-out and in, or after the person closed it.
- A heavier first screen: everything of the tour that can be lazy is lazy (§7).
- A jarring look: the modal must look like the app (its theme, its tokens), not a generic wizard.

## 3. What the person sees

The layout the owner chose ("Chapters", option B of the mockups, v2):

```
┌──────────────────────────┬─────────────────────────────────────────────┐
│ Welcome to todopia       │                                             │
│ A minute to see what     │            [ looping silent clip ]          │
│ it can do                │                                             │
│                          ├─────────────────────────────────────────────┤
│ ✓ Plan by dragging       │ Undo anything                               │
│ ✓ Inbox and lists        │ Moved the wrong task? Press ⌘Z. Every       │
│ ✓ Check it off           │ change steps back.                          │
│ ● Undo anything          │                                             │
│ ○ ⌘K does it all         │ [card's CTA buttons, if any]                │
│ ○ …                      │                                             │
│ ○ Covers  PRO            │ 4 of 11               [Skip tour] [Next →]  │
│ ○ Themes  PRO            │                                             │
└──────────────────────────┴─────────────────────────────────────────────┘
```

- Left: the welcome title and a line, then the list of every card; the current one highlighted, seen ones checked
  (seen = opened, in this showing of the tour; not stored). A click opens any card.
- Right: the clip, the card's title, its text, its CTA buttons (if any), "N of M", **Skip tour** beside **Next**
  (owner: Skip must be as visible as Next). On the last card Next reads "Start planning" and closes the tour.
- Keyboard: ← / → move between cards, `Esc` closes (as Skip tour), `Enter` on Next. Focus is trapped in the modal.
- Under the list, a quiet line "Included in your 14-day Pro trial" — *builder's call:* not shown until billing and
  the trial exist (the app must not promise what it does not do); one switch in the card data turns it on.
- Narrow screens (< 768 px): one column — the clip, the text, the buttons; the list becomes a row of dots / a
  "4 of 11" counter. Builder's call on the exact form, with the same cards and the same Skip tour.
- Look: the app's surface tokens and radius tokens, so every theme dresses it; the clips are recorded in Default
  light and dark and the modal shows the one matching the scheme on screen.
- Reduced motion: the clip's poster (`.webp`, its last frame) instead of the loop.

## 4. The cards (owner 2026-11-30)

| # | Card | Clip | Badge | CTA |
|---|------|------|-------|-----|
| 1 | Plan by dragging — a task of any length | `step-drag` (exists) | | |
| 2 | Inbox and lists | `step-lists` (exists) | | |
| 3 | Check it off — the completion moment | `step-done` (exists) | | |
| 4 | Undo anything — ⌘Z | `feature-undo` (exists) | | |
| 5 | ⌘K does it all | `feature-palette` (exists) | | |
| 6 | Subtasks, description, attachments | `feature-subtasks` (exists) | | |
| 7 | Reminders — "Free: 1 per task, Pro: up to 5" | new | | |
| 8 | Covers — a photo on a task | new | PRO | |
| 9 | Themes | new (`themes` loops exist per theme; one tour clip switching themes) | PRO | |
| 10 | Bring your tasks — TickTick import, Google Calendar | new | PRO on the Google button | "Import from TickTick" → `import.open`; "Connect Google Calendar" → `calendars.connect` |
| 11 | Weather on your calendar | new | PRO | |
| 12 | Android app | a still picture of the app, captured on the emulator | | "Download" when the card has a store URL; until then a quiet "Coming soon" in its place (no dead link) |

Weather (shipped 2026-11-30, a Pro feature on the pricing) is added as card 11 — *builder's call*, so the list shows
the app's scope. Reminders' text says "Free: 1 per task, Pro: up to 5"; attachments' text needs no badge.
A card's media is a loop (mp4 + poster) or a still picture.

Texts: short, plain, second person, English (the app's language). The builder drafts them; the owner tunes them.

A CTA runs the real command through the registry (or opens the link), then closes the tour (marked seen). The flag's
mutation is written before the command runs, so a CTA that leaves the page (Google's sign-in) does not bring the
tour back on return.

## 5. When it shows, and "seen"

- A synced per-account flag `user_settings.onboarding_pending` (a new proto field, additive, and a migration): only a
  new account's row is written pending (by the server's settings defaults); false — every row from before the migration
  and any client cache that predates the field (the migration writes no change rows, so caches never hear of it) —
  means no tour. *Builder's call after the final review:* the first draft stored `onboarding_done` with a backfill to
  true, which an existing user's cached row would still read as false and show the tour.
- The tour opens once, after the first sign-in of an unseen account, over the home route, as soon as the user's
  settings row is there and the engine has caught up once (`synced`) in this load (never in the demo, never over the
  settings route or an open dialog). *Amended 2026-12-07:* a reload between the server's ack of the flag and its delta
  hydrated the row from before it (the sync engine's known gap) and showed a closed tour again. Closing it in any
  way — Skip tour, `Esc`, the last Next, a CTA — sets the flag (a preference change: no undo step, ADR 0011).
- Signing up and signing in on a second device: the flag is synced, so the tour does not show there.
- Offline right after sign-up: the flag is a mutation like any other; it lands when the device reconnects.
- A command `onboarding.open` ("Welcome tour") in `⌘K` opens it any time (Invariant 2: every action a command).
  Reopening shows the same cards; it does not change the flag.
- Cards are not versioned: the flag is one boolean (owner: new cards only for new sign-ups).

## 6. Approaches considered

Media
- **Recorded clips, as on the landing (chosen).** `web/scripts/landing-media.mjs` records loops from the live demo
  in Default light / dark (muted H.264 mp4 + a `.webp` poster). Six exist; five are new runs of the same script.
  Light, consistent with the landing, follows the app when its design changes (rerun the script).
- A clip per theme (15 × 2 × 11 files): a lot of weight for little gain. Rejected.
- Live mini-demos in the modal (the demo engine per card): heavy and fragile. Rejected.

"Seen" state
- **A synced `user_settings` field (chosen):** never comes back on another device or after a sign-out.
- `localStorage` only: simpler, but the tour returns on every new device and browser. Rejected.

Code
- **A lazy feature `features/onboarding` (chosen):** its own chunk, loaded only when the tour opens (first sign-in
  or the command), so the shell gains only the trigger and the command. Cards are a data list.

## 7. Constraints

- Shell budget (193 KB gz since ADR 0057, the shell ~192.25 KB): the tour's UI, texts, card list and clips live in
  the lazy chunk; the shell gains only the settings field, the open rule and the command's registration — a few
  hundred bytes. *Builder's call:* if that crosses the budget, raise it by a budget ADR as earlier features did.
- Clips are loaded only for the open card (and the next one, prefetched); never at app start.
- Layering: a new feature directory `features/onboarding` goes into the layering table with its own `AGENTS.md`;
  features never import each other — CTAs run commands, not other features' code.
- `proto/` additive only; `buf breaking` passes. The server's settings defaults and validation learn the field.
- Clips live where the app can serve them (the landing's `public/landing/` is served at `/landing/`; the builder
  decides whether the tour uses those paths or its own folder).

## 8. Left to the builder

- The proto field's name and number, the migration's number, the command's id and title wording.
- The narrow-screen form; animation of card changes (quiet, no bounce — the owner rejects subtle settle motion).
- The modal's exact sizes; the clip's aspect ratio (the existing clips are 812×762 and 1040×780 — the frame must
  hold both, e.g. cover-fit in a fixed box).
- Texts of the cards (draft for the owner).
- Tests: unit for the card list and the open rule; a browser test for the modal (navigation, Skip tour, Esc,
  keyboard, a CTA running its command); an e2e for "a new account sees it once, a second sign-in does not";
  the server's settings test and an integration test for the migration's backfill.

## 9. Calls made by the builder (owner: "do it as you see fit")

- The trial line is hidden until billing exists (§3).
- Weather gets a card (card 11, PRO); the Android card shows "Coming soon" until a store URL (§4).
- A small shell budget raise by ADR if the trigger and the command cross 193 KB gz (§7).
- The flag is written before a CTA's command runs (§4).
