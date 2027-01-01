# ADR 0097 — Pages beside the calendar, opened where the person left

- **Status:** accepted 2026-12-31 (the agent's decision under the owner's request; his to change).
- **Context:** [life pages spec](../specs/2026-12-31-life-design.md) §5; [ADR 0079](0079-installable-pwa.md); foundation spec §12.1.

## Context

Until now home was the calendar. The owner wants pages beside it, a rail that can be hidden, and a start that loads only
what the person uses. Chill Planner loads everything at once: on 2026-12-31 its `/ru/demo` fetched 60 scripts (353 KB on
the wire, 1.0 MB of code), 201 KB of fonts and 27 KB of styles, for 3,539 elements and 101 running animations.

## Decision

1. A route `{ name: "page", page }` at `/app/<page>`. The weekly check-in (`reset`) is at `/app/checkin`: `/app/reset` sets a
   forgotten password. `/app/` opens the page last used on this device (`tp.page` in local
   storage); none stored = the calendar. Not synced: a phone and a laptop are used differently.
2. The calendar stays in the shell. A calendar start is the case that must not get slower, and a split would cost it a
   round trip. What a start on another page saves is mounting it.
3. Every life page, scene, dress and language is its own chunk. The shell holds the rail and the loaders only.
4. The rail is a synced preference (`user_settings.nav_hidden`; since [ADR 0111](0111-two-sites.md) `life_pages`, off on todopia until it is switched on), its width a device one.
5. The top bar is the calendar's alone (owner 2027-01-01; a page kept it at first): a page has nothing to do with it, and
   the settings are at the menu's foot, a phone's under More. Where the settings hide the menu, the bar stays over the
   pages, or nothing would lead back.

## Measured (2026-12-31, production builds in turns on one machine, gzip)

| | before | after |
| --- | --- | --- |
| the shell | 212 KB | 229 KB: 29 languages' runtime, the rail, the pages' commands and the synced kind |
| a start on the calendar | 122 ms | 102–129 ms; no file of the pages is asked for |
| a start on Today | – | 213 ms cold, 182 ms warm; 40 files at most |
| Today, everything | – | host 23 + shared 47 + page 29 KB, a theme's place and dress 5–17 KB, a language's words up to 15 KB |
| the same on 2027-01-01 | – | host 18 + shared 60 + page 33 KB, with a place for the weather 6 more, a theme's place and dress 8–22 KB with its weather, words up to 16 KB |

The pages' pictures rest after a minute without a touch and while off screen (`features/life/art/pause.ts`). The entry
guard (`scripts/check-entry.mjs`) fails when a module of the pages reaches the shell; `.size-limit.json` has a budget for
each part.
