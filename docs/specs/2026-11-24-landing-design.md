# Landing page — design (2026-11-24)

> Amended by `2026-11-24-landing-demo-design.md` (ADR 0042): the hero's screenshot is the live demo in a frame, the
> themes are swatches under it, and the "Make it yours" screenshot grid is gone.
>
> Amended by `2026-12-01-founding-ladder-design.md`: the Founding Lifetime is a price ladder ($49 rising $10 every
> 25 sales to $149, 500 founders), a pill over the hero's h1 and a lifetime-first pricing section.

## Why

The landing at `/` is a logo, a name and "Open app". The owner wants a page that a visitor scrolls
through and wants to buy Pro at the end. Billing is the next step after the landing; the page is not
deployed before billing works.

## Who comes and what they want

TickTick / Todoist users who find the calendar paid or clumsy, people who time-block with two apps,
keyboard people who like Linear. They want to know what they do today and when, and to plan the week
fast. Their doubts: moving thousands of tasks, a one-person app dying, "free now, paywalled later", no
phone app yet.

## Goals

- Read in one second: one thought per screen, short big text.
- Real product screenshots, no decoration (no badges, glows, icon rows, "AI" ornaments).
- Type: h1 64 px, the line under it 18 px, h2 60 px, h3 26 px, body 15 px (smaller on a phone).
- Prices visible: Free forever and Pro, with a live "Get Pro" button.

## Non-goals

- Billing itself, accounts, a checkout: the next step. "Get Pro" links to `/app/signup?plan=pro`, which
  the billing step will read.
- Promising what does not exist: no Google Calendar sync, no phone apps on the page as features.

## Approach

Keep the landing static and script-free (`web/index.html` + `web/src/landing/landing.css`, the M0
decision: instant, CSP `default-src 'self'`). Screenshots are `webp` files in `web/public/landing/`, taken
from a dev stand with demo data. A Svelte landing was rejected: it adds JavaScript to a page that needs
none.

## The page

The selling pass (owner 2026-11-25, below) set this order: recognition and the promise, the method, the life it
holds, the switch, trust, Pro's delight, the prices with the risk taken away, the doubts answered, the last call. The
conversion pass (2026-11-26, below) put the pain between the promise and the method.

0. A sticky top bar: the logo, Pricing, FAQ, Sign in, [Start free], so a way in is always one click away.
1. Hero — h1 "Too busy? Plan your week" in two lines and two tones (the visitor's problem quiet, what to do at full
   strength; no heading ends in a period; the A/B variants below) / under it one line, the owner's, "Put every task on
   your calendar and get your life under control." / one filled [Continue with Google] (Google's sign-in, one click
   instead of a form) / "Free forever." and a "Coming from TickTick?" link to the import section, all in the first
   screen / a hand-written "Try it, no sign-up: drag a task onto your week" over the demo / the demo / the theme
   swatches with a hand-written "Now try a theme" pinned under OLED, its arrow on it, both hints pulsing, the swatches
   standing in empty space (owner 2026-11-26: negative space draws the eye; far from the frame and the next section,
   wide apart) / on phones a
   screenshot of the week and [Try the demo]. **Centred lines widen downwards (owner 2026-11-26: "ёлочкой, а не
   лесенкой")**: the h1's short line over its longer one, the line under it wider still (on a phone, where it breaks
   at `.narrow-break`, two even halves); the h1 is two lines at every width (owner: not three).
   **The demo spans the window (owner 2026-11-26: the calendar takes the eye; everything else keeps the page's width):**
   one page gutter from each edge on a desktop, edge to edge on a tablet (a portrait iPad's frame stays 768 px and up,
   so the demo keeps its calendar and lists side by side), as tall as the screen under the top bar (560–1000 px). The
   demo shows as many days as stay readable (a day column of 180 px or more beside the lists: a week on 1920 px, five
   on 1440, four on 1280, three on 1024, two on a tablet; `app/demo/view.ts`), from the week's Monday while today is in
   view, and every day of that week holds tasks. A frame that wide would trap the page's scroll, so until the visitor
   presses inside it an up or down wheel over it scrolls the page; a press (which itself works: a drag starts at once)
   hands the wheel to the calendar and outlines the frame; the pointer leaving the frame or Esc hands it back, Esc with
   the keyboard focus; sideways wheels (the days) and pinches (the hours) are always the calendar's. On a touch screen a
   cover lets a swipe scroll the page until "Tap to try it" lifts it (`src/landing/demo-frame.ts`). The page scroll over
   the frame feels like the browser's own: a trackpad's deltas move it as they come, a mouse wheel's notch glides there
   over a few frames (quick notches add up to one glide; a press stops it).
1a. h2 "Busy all day. Still behind" — the pain, shown: a plain to-do list (no app's look) of 143 tasks, 27 overdue in
   red ("Call Mom back · Last week"), its rows fading out at the bottom; three of the visitor's own thoughts
   hand-written in its margins with arrows to their lines ("Where do I even start?", "Moved to tomorrow. Again.", "What
   matters waits the longest"; under the list on narrower screens); its count grows to 158 while the page scrolls
   past it (a scroll-driven animation, none with reduced motion). Then the turn, "It's not you. It's the list.", which
   the method answers right under it.
2. h2 "Plan the week in five minutes" and its insight, "A list says what. A plan says when." — the method, not
   features (owner 2026-11-25): one task ("Buy Mom's gift") through three steps, each a short muted loop of the demo
   with an h3 and one line — Write it all down / Drag it onto the week / Tick it off (the day closes). Light and dark
   loops by the system scheme; with reduced motion each loop's last frame stands still. On phones it is the one place
   that shows how the planner is used.
3. h2 "A week that looks like your life" (owner 2026-11-25: use cases that make a visitor want it) — six days of
   the demo from yesterday, every list in its colour, three plans with photos; under it "Photo covers come with Pro."
   (a Pro feature shown working, then named). Then three moments of that week, each an h3, a line and the task's own
   editor: Never miss a birthday (Mom's birthday and its note) / Make time for yourself (the long walk with its
   photo) / Finally do what you put off (the dripping tap on Saturday at ten).
3a. h2 "Little things you'll love" (the features pass, below) — eight loops of the demo, two to a row, each an h3 and
   one line under it: Plans changed? Move it all (a Shift band selects Saturday's afternoon, one drag takes it to
   Sunday) / Do it all from the keyboard (⌘K, "tomorrow", Enter: the groceries move) / Every slip, undone (the lunch
   deleted from its menu, ⌘Z brings it back) / Too tired to type? Say it (a voice note recorded into the Lisbon trip,
   then its photo pasted in) / Someday, out of sight (the Lisbon trip sent to the backlog, G B shows
   it waiting there) / Big plans, small steps (the farmers market's three subtasks ticked in its editor, the card's ring
   fills, then the market is ticked off) / Same again? Drag a copy (⌥ held, Yoga's copy lands on Saturday evening) / Remember why (the
   top bar's motto rewritten: "Be home for dinner."). Each loop in a theme of its own (owner 2026-11-26: more to look at),
   dark for a visitor in dark mode and light in light mode, no two alike side by side along the two columns: dark
   Midnight | OLED, Espresso | Christmas, Forest | Halloween, Default Dark | Olive; light Mint | Nordic, Paper | Ann,
   Lavender | Mint, Default Light | Sakura.
   Keys a loop presses are drawn as keycaps at its foot, in the theme's own colours, a beat before the screen changes.
4. h2 "Leaving TickTick? Bring everything" — what comes with the backup, the import's real numbers, then [Import from
   TickTick] (sign-up) and "Changed your mind? One click undoes the import." (Undo import, ADR 0037).
5. h2 "Your plan stays yours" — the stranger's doubts in three plain facts (Free stays free / No ads, no trackers /
   Works offline), then the maker's note in their own hand, signed, with an address that a person answers.
6. h2 "Make it yours" — Pro's heart, right before the prices, and its reason: "You'll look at your planner every day.
   Make it a place you love." Six theme tiles (Sakura, Christmas, Halloween, Paper, Forest, Midnight), each a loop of
   a task ticked off in that theme with its pointer and moment; a tile clicks its swatch (the framed demo takes the
   theme, the page goes up to it), on phones it opens the demo page. Under them what a theme brings and "Try all 15
   free in the demo. Keep the one you love with Pro."
7. h2 "Free to plan. Pro to make it yours" — Free ("Everything you need to plan your days": calendar and lists with no
   task limits, sync, reminders, import) with [Start free] and "Starts with 14 days of Pro"; Pro ("For a planner that
   feels like yours", $29 a year — $2.42 a month — or $3.99 month to month: every theme with its sounds and moments,
   covers, more room for files) with [Try Pro free] and "14 days, no card · 30-day money back"; under them the launch
   price with the founding lifetime, and the platform line (the pricing pass, 2026-11-27).
8. h2 "Questions, answered" — the objections that stop a purchase, closed until asked: free for good, how it differs
   from TickTick or Todoist, whether every minute must be planned, moving from TickTick, the phone, offline, privacy,
   cancelling Pro, why pay for a theme.
9. h2 "Plan tomorrow tonight" — "Five minutes now, and tomorrow starts with a plan.", [Continue with Google] again,
   "Free forever." and the email sign-up.

The footer: © todopia, the maker's address, Sign in. The page carries Open Graph and Twitter tags; its preview
picture (`public/landing/og.jpg`, the headline beside the mascot holding two tasks, few and big since it is seen mostly on phones) is recorded by `landing-media.mjs og`. Its title and
description carry the words people search with (to-do list, calendar, planner, free). Structured data
(`application/ld+json`, a data block the CSP does not run) names the app and its two plans and repeats the FAQ word
for word, for search engines and AI answers; `e2e/landing.spec.ts` keeps the FAQ and its copy in step.

## The selling pass (owner 2026-11-25)

The owner's test: "does it make me want to buy?" A cold visitor does not know us and must trust us with their
money and their tasks. So the page (a) names the outcome and puts the one button in the first screen, (b) sells by
moments of a life that touch the visitor (the people they love, time for themselves, the thing they keep putting
off), each shown in the real app, (c) earns trust with facts we can stand behind and a person behind the product,
(d) takes the risk out of paying (cancel any time, money back, a launch price), and (e) answers the objections
that stop a purchase. Nothing is claimed that does not ship; no reviews, numbers of users or logos until they are
real.

Open for the owner — chosen by the agent, each costs one edit to change:

- **[agent] The maker's note** is written for the owner, signed "Dima, who makes todopia", with
  `hello@todopia.app`. The owner should put it in their own words, confirm the name, and make sure the address
  reaches them before launch.
- **[agent] 30-day money back** on Pro (under [Get Pro] and in the FAQ): the strongest answer to "what if it isn't for
  me". It binds the billing step (a refund within 30 days of a payment, on request).
- **[agent] The launch price** ("keep $29 a year for as long as you stay"; $39 before the pricing pass): a reason to
  buy now that is true. It binds future pricing: early subscribers keep their price.
- **Not on the page until they exist:** export ("take your data with you": the strongest answer to "what if
  todopia disappears"), reviews from real users, Privacy and Terms pages (billing needs them; the footer gets the
  links then).

## The conversion pass (2026-11-26)

The owner: cold visitors from search and AI answers don't know us and don't trust us; the page must stir a feeling,
name the visitor's pain and show how todopia ends it. So the story runs pain → turn → method → outcomes → proof →
offer, in plain words, nothing claimed that does not ship:

- **The hero says in one second who it is for and what it does** (owner 2026-11-26: the pain-only h1 "Stop moving
  tasks to tomorrow" left a stranger asking what this is): "Too busy?" picks the visitor out, "Plan your week" says
  what to do about it, and the line under it, the owner's own, says how and what for ("Put every task on your calendar
  and get your life under control"; the owner wrote "take your life under control", a calque: "get" is the English).
  The demo's hint says "no sign-up": the lowest-friction first step.
- **The pain is shown, not argued** (1a): the visitor's own list, their own thoughts in its margins. "It's not you. It's
  the list." takes the blame off them and hands it to the missing *when*, which the method gives.
- **Outcomes stay the three moments** (people, yourself, what you put off): the life the plan makes room for.
- **The FAQ answers two more doubts of a stranger**: how todopia differs from what they use now, and the fear that a
  plan means scheduling every minute.
- **The last call promises tomorrow** ("Five minutes now, and tomorrow starts with a plan.").

**Headlines for an A/B test** (each with the hero's line under it; a test needs sign-ups counted per variant on our
own server, no third-party tracker, so it waits for production; the plan:
[plans/2026-11-26-landing-ab-test.md](../plans/2026-11-26-landing-ab-test.md)):

| | h1 (quiet / full strength) | Bet |
|---|---|---|
| A (on the page) | Too busy? / Plan your week | who it is for and what to do, in one second |
| C (the owner's favourite: the first round is A vs C) | Your to-do list, / finally on your calendar | what the product is, and the relief in "finally"; matches what people search for |
| D | Stop moving / tasks to tomorrow | the daily pain every list user knows; strongest recognition, but not what the product is |
| B | Know what's next. / End each day done | the relief itself; for the overwhelmed |
| Control | Turn your / to-do list into a plan | the hero before the conversion pass |

The line under every h1 stays "Put every task on your calendar and get your life under control.", so a round measures the h1
alone.

**Testimonials: none until they are real.** Made-up reviews are illegal (FTC's rule on fake reviews, 2024; the EU's
consumer law) and a cold visitor spots them. The maker's note, in their own hand and with their own numbers, is the
proof for now. When users write in, three quotes go under the maker's note, each: what it was like before, what
changed, a first name, and one true detail (for example "moved 2,300 tasks from TickTick"); ask with "What was your
week like before? What changed? What would you tell a friend?". The note's new words ("thousands of tasks, the same
ones moved to tomorrow every evening") are [agent], for the owner to put in their own words.

## The features pass (2026-11-26)

The owner: the page says too little about the product's cool and unique features, and there are many; showing them
will raise conversion. They left the choice to the agent ("think what the user finds cool, pick, do what's needed").
The 2026-11-25 lesson stands: feature claims ("Instant", "Keyboard-first") failed "does it make me want to buy?". So
each feature is shown working in a loop of the demo, named by the situation it serves (the h3), and the line under it
says how, in words a visitor can repeat. Nothing claimed that does not ship.

**Chosen, by the visitor's eye** (a TickTick / Todoist user who wants calm, a time-blocker, a keyboard person who likes
Linear), each one that the hero's demo does not already teach and that reads in a few seconds:

| Loop | What the visitor feels | Why it was picked |
|---|---|---|
| Move it all (band + group drag) | a changed plan costs one drag | the day that went wrong; few planners select across a calendar |
| ⌘K | speed, nothing hidden in menus | the keyboard people; every action is a command |
| ⌘Z | safe to try anything | every change is one undo step, a delete too |
| Backlog | the list stops shouting | answers the pain section's endless list |
| ⌥-drag copy | the same workout or call again, no typing | time-blockers repeat blocks |
| Motto | a reason above the tasks | todopia's own; calm, not productivity |
| Voice note and photo (added the same day) | capture without typing | everyday; Pro's "more room for files" shown working |
| Subtasks and their ring (added the same day) | a big plan feels doable | the ring filling is todopia's own touch |

**Left out of this pass:** Won't do (TickTick has it; its loop says less in a few seconds), repeats (expected of any
planner), the day ring and its moment (the method's third step already shows them), stretching over days and the
drag back to the lists (more drags beside "Move it all"), Android widgets (not public). Eight tiles at most: four even
rows; more would make the section a catalogue.

**The two added after the first six (owner 2026-11-26, "both"):** the voice note and photo, and subtasks. The demo
has no server, so attachments are off in it: that loop runs on a dev stand (a Go server with the attachment store, a
new account by `worker dev-session`, the theme picked in ⌘K, a microphone that answers with a tone) and pastes the
demo's own photo of Lisbon (Unsplash). Subtasks use Saturday's farmers market: the demo closes every task that ended
before the recording, so a task days ahead keeps its subtasks open.

**Placement:** after the life the plan holds and before the switch from TickTick: by then the visitor wants a plan,
and these are why todopia rather than another app. The FAQ's "How is todopia different" names the same three
(many at once, ⌘Z, ⌘K), word for word in the structured data.

**Open for the owner** ([agent] calls, each one edit to change): the h2 ("Little things you'll love") and the six
lines; ⌘ and ⌥ in the copy (a Windows visitor reads Ctrl and Alt: the app shows their keys, the static page shows a
Mac's); six tiles, not three.

**A dark theme per feature (owner 2026-11-26):** "on each feature a different theme, visually more interesting"; a
light / dark checkerboard (Mint, Lavender, Nordic among them) was turned down for "dark themes for every feature".
The calm dark ones, the seasonal Christmas and Halloween left to their own tiles: Midnight (move), OLED (⌘K, the
keyboard's own black), Espresso (undo), Forest (the backlog), Default Dark (copy), Olive (the motto); Midnight and
Forest are shown again in "Make it yours". Then (owner 2026-11-26): "if the user is in light
mode, the same demos with light themes": each feature's light twin, by the same rule — Mint (move), Nordic (⌘K, the
graphite counterpart of OLED), Paper (undo; Paper and Espresso are day and night of one look), Lavender (the backlog),
Default Light (copy), Sakura (the motto); Paper and Sakura are shown again in "Make it yours". The two added later:
Christmas | Ann (the voice note) and Halloween | Mint (subtasks: Halloween's rings are pumpkins that light up). A light / dark pair per
feature, chosen by the visitor's scheme as the steps' loops are. The demo closes tasks that ended before the recording,
so a loop recorded after lunch shows the lunch done.

The loops are the `features` job of `scripts/landing-media.mjs` (`features:<names>:<schemes>` records some; `voice`
needs `LANDING_STAND_DATABASE_URL` and a Vite proxying to the stand's server), scaled to 1040 px
(two to a row, a tile is at most 524 px wide).

## The pricing pass (2026-11-27)

The owner: "I think few will buy" at $39 a year / $4.99 a month, and "do everything you think is needed". The
diagnosis: the price is not the main problem, what it buys is. (1) Free already holds everything a planner needs, and
Pro is only how it looks: a person can use todopia for years and never hit a wall, so a cosmetic Pro converts few.
(2) The visitor we court comes from TickTick, whose Premium is about $36 a year and buys features; $39 for looks loses
that comparison at a glance. (3) Pro's worth is invisible day to day: the demo has every theme, the account then has
Default and never learns what it is missing.

[agent] calls, each one edit to change on the page (billing, the next step, implements them):

- **A reverse trial: every new account starts with 14 days of Pro, no card.** The strongest lever a cosmetic Pro has:
  a person lives with their theme, its sound and moment, their covers, and losing them hurts more than never having
  had them. It keeps "Free stays free": nothing Free has is taken away. When the trial ends the account falls back to
  Free and the applied theme to Default Light / Dark; the choice stays saved and comes back with Pro. "A user keeps a
  theme already chosen" (`web/src/landing/AGENTS.md`'s pricing) holds only for accounts made before billing ships.
  On the page: "Starts with 14 days of Pro" under [Start free], the Pro button "Try Pro free" with "14 days, no
  card · 30-day money back", the trial in the first FAQ answer and in "Why pay for a theme?".
- **$29 a year ($2.42 a month) or $3.99 month to month**, under TickTick's Premium: "cheaper than TickTick, and
  yours" holds without being said. The yearly plan stays about 40% below monthly. The launch price follows: keep $29
  a year for as long as you stay.
- **A founding lifetime: $79 once, for the first 500.** People who choose an indie planner are tired of subscriptions;
  a lifetime answers that and brings money at launch. Limited, so the promise stays true and the subscription stays
  the business. It is one line under the prices, not a third plan.
- **One working feature joins Pro: Google Calendar** (the external calendars, `feat/google-calendar`, being built),
  the feature people pay a planner for. Not on the page until it ships ("My Google Calendar: say nothing until it
  is"); its own spec decides whether Free sees a taste of it. Nothing that is Free today moves to Pro.

Measured, not guessed: billing records the funnel sign-up → active on day 7 → saw Pro → trial end → paid, so the
first month shows where people drop off and these calls can be tuned.

## The pricing conversion pass (2026-11-27, `polish/pricing-conversion`)

Cold visitors who love planning (TickTick, Todoist, Sunsama, Things users) do not know the maker yet, so a purely
cosmetic Pro headline ("Free to plan. Pro to make it yours") and identical trial buttons on both cards depress
conversion. Now that Google Calendar (step 1: up to 5 accounts, live read-only beside tasks, offline cached) has
shipped on `main`, Pro combines functional planning value with delight:

- **Clearer Free vs Pro boundary** [agent] (billing implements enforcement):
  - **Free forever:** unlimited tasks, lists, subtasks, notes, backlog; full calendar (Day, Week, Multi-day) & drag
    time-blocking; sync & offline; repeats & 1 reminder per task; `⌘K`, multi-select, `⌘Z`; TickTick import; Light & Dark.
  - **Pro:** Google Calendar sync (up to 5 accounts live beside tasks), 10 GB for attachments, all 15 handcrafted
    themes (described concretely for visitors who jump straight to `#pricing` from the nav), photo covers, up to 5
    reminders per task + default reminders, and Web / Android / iOS included.
- **Three-card pricing layout (Free | Pro | Founding Lifetime)** with CSS Subgrid so headers, prices, lists and buttons
  align horizontally, and a pure-CSS Yearly/Monthly radio toggle (zero JS) showing `$2.50 a month` (`Billed $30 yearly`,
  `−37%`) vs `$3.99 a month`. No "Launch price" kicker and no struck-through "$39" anchor (owner 2026-11-27: keep cards
  minimalist, single-line bullets, show monthly-equivalent `$2.50` on Yearly).
- **Distinct CTA intents:** Free starts the 14-day no-card Pro trial (`Start free`), Pro leads with `Get Pro`
  (`/app/signup?plan=pro-yearly` or `pro-monthly`), and Founding (`$79 once`, `<span data-founding-remaining>500</span>
  spots remaining`) captures subscription-fatigued buyers and anchors Pro's subscription price.
- **TODO for billing step (owner 2026-11-27):** make `[data-founding-remaining]` ("500 spots remaining") dynamic once
  billing exists — serve the real remaining count (`500 - paid_founding_members`, floored at 0; hide/mark sold out when
  0) from a lightweight public endpoint (e.g. `GET /api/billing/founding-remaining`) or server-side HTML rewrite so the
  number is always live and truthful.
- **Cold-lead risk reversal & FAQ alignment:** replaced the apologetic "apps are coming" footnote with a zero-lock-in
  trial-end promise and a quiet price anchor vs TickTick (\$36/yr) and Todoist (\$48/yr); added FAQ answers for Google
  Calendar, what happens on day 15 of the trial, and Founding Lifetime, replacing the defensive "Why pay for a theme?".

## Owner decisions

- **The theme swatches stay full size, with their names, under the demo (owner 2026-11-25).** Themes are
  one of the product's strongest visual features and must be in plain sight at once. Do not shrink them,
  drop their names, fold them into a row of small dots or move them out of view to make room for the
  call to action; a stronger call to action is found in its copy and the button, not in smaller themes.
- **Show, don't tell (owner 2026-11-25).** The landing carries as little text as possible and as many
  visuals as it can: pictures, live demos, video. Every line of text stands where it does a job (a
  heading that names the screen, a call to action, an answer to a doubt) and nowhere else. A new section
  starts from what the visitor sees; a sentence that a picture or the demo can say is cut.
- **The hero's one call to action is "Continue with Google" (owner 2026-11-25).** "Plan my week" (the email
  sign-up) was one button too many; Google's one click is the accent. Email sign-up stays on [Start free] in the
  prices and the page's end. The line under it is "Free forever." alone ("No card" was cut: a free product needs no
  such promise) and the "Coming from TickTick?" link, whose section ends in its own button. Google sign-in must be
  configured in production before launch: with the provider off the button's start URL answers 404.

Colours and font are Default Light / Dark (Inter), as today; the token copy stays in step with
`ui/tokens.css` (the drift test).

## Left to the builder

Exact copy wording, section spacing, phone layout, which screenshots, the footer.

The pictures and loops in `web/public/landing/` are recorded from the live demo by `web/scripts/landing-media.mjs`
(steps, week, themes, phone); rerun it when the app's look or the demo's story changes. Loops are muted H.264 mp4s
that play only near the screen (`src/landing/loops.ts`); each has a still (its last frame) that stands without
scripts and with reduced motion.
