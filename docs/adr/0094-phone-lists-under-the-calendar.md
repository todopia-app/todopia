# ADR 0094 — On a phone the lists are a sheet under the calendar, and a hold drags

- **Status:** Accepted (owner, 2026-12-23, tried on a phone). The shell's size limit below waits for the owner's word.
- **Amends:** the lists spec ([M2b](../specs/2026-11-13-m2b-lists-sidebar-design.md) §5.7, one pane at a time with a
  switch in the bar) and the calendar gestures ([M3b](../specs/2026-11-15-m3b-calendar-gestures-design.md) §5.3 and §8.1,
  the two-touch model). A wide screen changes nothing.

## Context

People come to todopia from short videos, on phones. What the videos show, a task dragged from a list to a day, a phone
could not do: the lists and the calendar were two screens. Measured on a phone the same day: a trial's bar was 60–80 px
wider than the screen and widened the page with it, so the tour, the plans and the checkout ran off its edge; the empty
calendar taught a drag and the `C` key; and Safari selected the text under every hold.

## Decision

1. **A phone opens on the calendar, its lists in a sheet beneath** (`app/ListsSheet.svelte`), in place of the Lists /
   Calendar switch. The sheet stands at its strip ("Inbox 4"), over the lower 40 % (the lists alone, without the search
   and the goals), or over the whole calendar. The places are commands: `sidebar.toggleHidden` (`]`) the half, `nav.lists`
   the whole, `nav.calendar` the calendar.
2. **The calendar ends where the half sheet begins**, never under it: a drag on either side finds its target by its rect,
   so the drop zones of M3b §6 work both ways as they are. A task of the lists over the calendar lowers the sheet; a
   dragged task that rests 600 ms on the strip opens it. From the whole lists a bar at their foot leads to the calendar.
3. **A hold on a card carries it in the same touch.** Let go in place, it stays lifted with its handles, as before. Each
   card and bar has a non-passive `touchmove` (`hold-scroll.ts`), as the sidebar's rows have had since M2b; the scroller
   has none. M3b's gate refused this for the scroll's delay: measured now, with the CPU slowed 4×, a swipe from a card
   starts as soon as one from empty space (85–90 ms) and drops no frame.
4. **A calendar task dropped on a phone's lists lands between tasks**, never inside one (`DropRules.beside`): a finger
   covers the row's middle.
5. **The bar is one row**: the month in short, the view, and today's number while today is off screen. No arrows, a finger
   pages the days; the Calendars window opens from `⌘K` and the settings.
6. **Android's back closes the newest thing open** (`ui/back.ts`, `CloseWatcher`): a menu, a dialog, the goal page, the
   sheet; with nothing open it leaves. Safari has no `CloseWatcher`: there the gesture is still the browser's.
7. **Text is not selectable under a finger** but in fields (`app.css`).

## Consequences

- WebKit's sideways snap ran for an up-and-down flick too and took the day before, on every flick (seen on iOS 27.2, on the
  released app as well): the snap is off while a finger moves up or down (`Ribbon` `upright`).
- The app shell grows by 3.1 KB (gz): the sheet is a phone's first screen, so it cannot wait for a chunk. Its limit goes
  from 209.5 KB to 212.75 KB (212.6 measured).
- The Android and iOS apps keep their own screens; whether they take the sheet is a separate decision.
