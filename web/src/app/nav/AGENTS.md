# app/nav/

**What it is:** the side menu (`NavRail`) and a phone's bar (`NavBar`), ADR 0097: the calendar and the pages beside it. Part of the shell, so it carries its own icons and no code of the pages.
**Facts:** `places.ts` is the one list of places. `user_settings.life_pages` shows both or hides them (never switched = the site's default: off on todopia, on on Chill Planner, ADR 0111; `preferences().navHidden`); the width (`tp.nav.wide`) and the page used last (`tp.page`; on a new device the site's first screen) are this device's (`app/last-page.ts`). A pointer or the focus on a place prepares its page. Colours: `--nav-<page>`, `--nav-ground`, `--nav-lit-ink`, `--nav-radius`, set by a theme's look.
**Its width:** the shell's `.frame` takes what the menu leaves (`--nav-w`) and glides with it only while the menu folds or unfolds (`folds`); when the menu itself comes or goes (on a new device with the account's settings) the frame is beside it in the same frame.
**The bar:** over a page the shell hides its top bar (`barOff`) while the menu shows; the gear at the menu's foot (`foot`) opens the settings and carries the theme's window there.
