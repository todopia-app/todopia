# ADR 0090 — Up to three goals in the top bar, put there by hand

- **Status:** Accepted (owner, 2026-12-22: "Да, делай оба"). Amends the
  [goals spec](../specs/2026-12-13-goals-design.md) (G6, §4.5, §6.1, §6.6, §6.8), and the `app shell` and `goals`
  budgets in `web/.size-limit.json`.

## Context

The top bar held one pinned goal, set from a menu. A person with two or three goals had to choose which to see, and
nothing on the screen said a goal could go up there. The owner asked for several goals and for dragging one to the bar.

## Decision

- **Three at most** (`PINNED_GOALS_MAX`, the server's `maxPinnedGoals`): the bar is the motto's too and has to stay calm.
  A fourth is refused with a notice; no goal is dropped to make room for it.
- **By hand.** A goal dragged in the sidebar shows a soft "Pin here" in the middle of the bar; over the bar the goal's own
  pill stands where it would land. A pill dragged along the bar takes another place, one dragged out of the bar (24 px
  past it) goes. The menus and `⌘K` do the same: `goal.pin {id, at?}` and `goal.unpin {id}`, preferences without an undo
  step (ADR 0011). `goal.pin` no longer takes `""`.
- **Wire: a second field**, `UserSettings.pinned_goal_ids = 45` (`uuid[]`, migration 00059), in the order shown.
  `pinned_goal_id` stays as the first of them for the clients that know one goal. The server stores the two apart and
  derives neither: an UPDATE changes only the fields its mask names, which the convergence test holds it to. The clients
  read the pair: when `pinned_goal_id` is the first of the list, the list counts; when it is not, an older client wrote it
  alone, and it is the only goal shown. A client that knows the list writes both fields.
- **A lazy chunk** (`app/PinnedGoals.svelte`, `assets/pinned-goals-*.js`, 3 KB) with the pill, which left the shell. The
  first frame after a reload waits for it with the goal rows. What it moves, it moves with the Web Animations API:
  Svelte's `animate:` and `transition:` would put their runtime (1.3 KB) in the shell.

## Consequences

- After an older client pins or unpins, the other goals leave the bar until a newer client pins again. Accepted: the
  phones have no goals screen yet, so this is only a tab still open on the old version.
- The toolbar measures its centre by the layout, the motto and the goals together: by the widest scroll width, as before,
  it missed the motto beside a goal, and read the slides as width.
- Measured (gz): app shell 210.77 KB, its limit goes from 210.75 KB to 211 KB; `goals` 23.1 KB, from 23 KB to 23.25 KB;
  pinned goals 2.3 KB. The same day the cover thumbnails went (list covers spec §4.5): the shell is at 210.2 KB and its
  limit is 210.75 KB again.
