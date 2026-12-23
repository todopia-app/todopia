// The guides (`/guides/<slug>`; spec docs/specs/2026-12-05-compare-pages-design.md, "Guides"): pages that answer a question
// people search for, with todopia named as one option. The compare pages' rules hold: every claim about another app comes
// from its own pages, cited, with the day it was read (`checked`); what no such page confirms stays off. `render-guide.mjs` renders them.
//
// Text may hold `[label](/path)` (a link on this site), `{a,b}` (the numbers of the sources with these ids), `{{lifetime}}`
// (Lifetime's price, which the page fills from the server's offer, `src/landing/founding-live.ts`) and `[[…]]` (words that
// are only true while Lifetime is on sale: the page hides them once the ladder is closed).
import { COMPETITORS, TODOPIA } from "./pages.mjs";

/**
 * `offer`: the whole row or paragraph is `[[…]]`. `about`: the comparisons whose price section links the guide.
 * @typedef {{mark?: "yes" | "no" | "part", text: string}} GuideCell
 * @typedef {{name: string, app?: string, ours?: boolean, offer?: boolean, cells: (string | GuideCell)[]}} GuideRow
 * @typedef {{title?: string, rows: GuideRow[]}} RowGroup
 * @typedef {{kind: "pair" | "wide" | "apps", corner: string, columns: string[], groups: RowGroup[], note?: string, from?: string[]}} Table `app`: the icon's slug (app-icons.mjs); `from`: the sources its note links in plain sight
 * @typedef {string | {text: string, offer: true}} Paragraph
 * @typedef {{id: string, title: string, text: Paragraph[], table?: Table, after?: Paragraph[], demo?: string[]}} Section
 * @typedef {{
 *   slug: string, name: string, line: string, credit?: string, about: string[], checked: string, title: string, description: string, eyebrow: string, h1: [string, string],
 *   lead: string, sections: Section[], faq: {q: string, a: string}[], sources: import("./pages.mjs").Source[],
 * }} Guide
 */

const usd = (/** @type {number} */ n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const amount = (/** @type {string} */ s) => Number(/\$([\d.]+)/.exec(s)?.[1]);

// TickTick's prices are written once, on its comparison.
const ticktick = COMPETITORS.find((c) => c.slug === "ticktick");
if (!ticktick) throw new Error("no TickTick comparison to read the price from");
const [plan] = ticktick.price;
const yearly = amount(plan.yearly);
const monthly = amount(plan.monthly);
const pass = amount(TODOPIA.price.yearly);

/** What `perYear` dollars a year come to over one, three and five years. */
const over = (/** @type {number} */ perYear) => [1, 3, 5].map((n) => usd(Math.round(perYear * n * 100) / 100));

/** @type {Guide[]} */
export const GUIDES = [
  {
    slug: "ticktick-pricing",
    name: "TickTick pricing",
    line: "What is free, and what Premium costs.",
    about: ["ticktick"],
    checked: "2026-12-23",
    title: "TickTick pricing in 2026: what Premium really costs",
    description: `TickTick is free with limits, and Premium costs ${usd(yearly)} a year. See what the free plan leaves out, how monthly compares with yearly, and the cost over 5 years.`,
    eyebrow: "Pricing guide",
    h1: ["TickTick pricing", "in 2026"],
    lead: `TickTick has a free plan, and Premium costs ${usd(yearly)} a year.{upgrade} The US App Store also sells Premium by the month, for ${usd(monthly)}.{appstore}`,
    sections: [
      {
        id: "free",
        title: "Is TickTick free?",
        text: [
          "Yes, and the free plan isn't a trial. You can keep 9 lists with 99 tasks in each, and they sync between your devices. Tags, subtasks and repeating tasks are free too.{upgrade}",
          "The big thing it leaves out is the calendar. If you want to see your tasks laid out on a day or a week, or say how long a task takes, you need Premium. Free also stops at two reminders per task.{upgrade}",
        ],
        table: {
          kind: "pair",
          corner: "Feature",
          columns: ["Free", "Premium"],
          groups: [
            {
              rows: [
                { name: "Lists", cells: ["9", "299"] },
                { name: "Tasks in a list", cells: ["99", "999"] },
                { name: "Calendar view", cells: [{ mark: "no", text: "No" }, { mark: "yes", text: "Yes" }] },
                { name: "Timeline view", cells: [{ mark: "no", text: "No" }, { mark: "yes", text: "Yes" }] },
                { name: "Task duration", cells: [{ mark: "no", text: "No" }, { mark: "yes", text: "Yes" }] },
                { name: "Reminders per task", cells: ["2", "5"] },
                { name: "Filters", cells: [{ mark: "no", text: "No" }, { mark: "yes", text: "Yes" }] },
                { name: "Habits", cells: ["5", "299"] },
                { name: "People on a shared list", cells: ["2", "29"] },
                { name: "Attachments a day", cells: ["1", "199"] },
                { name: "AI assistant and voice capture", cells: [{ mark: "no", text: "No" }, { mark: "yes", text: "Yes" }] },
                { name: "Themes, widgets, statistics", cells: ["Basic", "All of them"] },
              ],
            },
          ],
          note: "From TickTick's own plan comparison.{upgrade}",
          from: ["upgrade"],
        },
      },
      {
        id: "monthly-or-yearly",
        title: "Monthly or yearly?",
        text: [
          `TickTick's pricing page only shows the yearly plan.{upgrade} The monthly one is in the App Store, and twelve months of it come to ${usd(monthly * 12)}, which is ${usd(Math.round((monthly * 12 - yearly) * 100) / 100)} more than paying for the year.{appstore} Ten months cost about the same as the yearly plan, so monthly only makes sense if you expect to stop before then.`,
          "Both renew on their own until you cancel.{terms} Students and teachers can get a year for $37.99 after sending TickTick a document that proves it.{education}",
        ],
      },
      {
        id: "worth-it",
        title: "Is TickTick Premium worth it?",
        text: [
          "It is if you want to plan on a calendar without leaving TickTick, or if you keep running into the limits on lists and reminders. You also get a lot of app for the money. Habits and a Pomodoro timer are built in,{features} and there are native apps for just about every computer, phone and watch.{download}",
          "If you mostly write lists and tick things off, stay on the free plan. Nothing in Premium will change much for you.",
          "If the calendar is the only reason you'd pay, look at a few other planners first. Some include it for free, and some let you [pay once instead of every year](/guides/planner-apps-without-subscription).",
        ],
      },
      {
        id: "cost",
        title: "What it costs over five years",
        text: ["A subscription looks small until you add up the years. Here is TickTick Premium next to todopia, our own planner, which has no subscription."],
        table: {
          kind: "wide",
          corner: "Plan",
          columns: ["1 year", "3 years", "5 years"],
          groups: [
            {
              rows: [
                { name: "TickTick Premium, paid yearly", cells: over(yearly) },
                { name: "TickTick Premium, paid monthly", cells: over(monthly * 12) },
                { name: "todopia, one year at a time", ours: true, cells: over(pass) },
                { name: "todopia Lifetime", ours: true, offer: true, cells: ["{{lifetime}}", "{{lifetime}}", "{{lifetime}}"] },
              ],
            },
          ],
          note: "US prices before sales tax, assuming they stay as they are today.{upgrade,appstore}",
          from: ["upgrade", "appstore"],
        },
        after: [
          `A year of todopia is one payment of ${usd(pass)}. It doesn't renew, so the longer totals assume you decide to buy it again each year.`,
          { text: "Lifetime is one payment too. It is {{lifetime}} right now and goes up by $10 after every 25 sales, to $149 at most.", offer: true },
        ],
      },
      {
        id: "todopia",
        title: "How todopia differs",
        text: [
          "We make todopia, so weigh this part accordingly. It opens on your week, and you plan by dragging tasks onto the hours. The calendar isn't an upgrade, and [your TickTick backup](/vs/ticktick) imports with its lists, tags and repeats.",
          "TickTick does several things todopia doesn't. todopia has no free plan after its 14-day trial and no shared lists, and the Android and iOS apps aren't out yet, so on a phone you use it in the browser. If you need any of that today, TickTick is the better choice.",
        ],
        demo: ["plan", "ticktick", "goals", "shortcuts"],
      },
    ],
    faq: [
      { q: "Does TickTick have a lifetime plan?", a: "No. Its pricing page sells a yearly plan and the App Store adds a monthly one.{upgrade,appstore}" },
      {
        q: "Why do some sites say TickTick costs $35.99?",
        a: `That was the yearly price at the start of 2026, and older reviews still quote it. An archived copy of TickTick's pricing page shows $35.99 in January.{jan} By July the list price was $49.99, with $35.99 as a limited-time offer.{jul} Today the page just says ${usd(yearly)}.{upgrade}`,
      },
      { q: "What happens to my tasks if I stop paying?", a: "TickTick says it keeps all your data. You go back to the free plan and lose the Premium features.{upgrade}" },
      { q: "Can I get a refund?", a: "Within 14 days, if you paid through Google Play, PayPal or Stripe. If you bought it in the App Store, you have to ask Apple.{upgrade}" },
      { q: "Can the price go up while I'm subscribed?", a: "Yes. TickTick's terms allow it with prior notice, and the new price starts at your next renewal.{terms}" },
    ],
    sources: [
      { id: "upgrade", label: "TickTick Premium (pricing page)", url: "https://ticktick.com/about/upgrade" },
      { id: "appstore", label: "TickTick on the App Store (US)", url: "https://apps.apple.com/us/app/ticktick-to-do-list-calendar/id626144601" },
      { id: "terms", label: "TickTick subscription terms", url: "https://ticktick.com/terms/subscription" },
      { id: "education", label: "TickTick education discount", url: "https://ticktick.com/education" },
      { id: "features", label: "TickTick features", url: "https://ticktick.com/features" },
      { id: "download", label: "TickTick downloads", url: "https://ticktick.com/download" },
      { id: "jan", label: "TickTick's pricing page on 24 January 2026 (Internet Archive)", url: "https://web.archive.org/web/20260124110209/https://ticktick.com/about/upgrade" },
      { id: "jul", label: "TickTick's pricing page on 23 July 2026 (Internet Archive)", url: "https://web.archive.org/web/20260723003759/https://ticktick.com/about/upgrade" },
    ],
  },
  {
    slug: "planner-apps-without-subscription",
    name: "Planner apps without a subscription",
    line: "Pay once, free, or on your own server.",
    credit: "OmniFocus and the OmniFocus icon are trademarks of the Omni Group.", // its maker asks for it (omnigroup.com/press)
    about: [],
    checked: "2026-12-23",
    title: "Planner apps without a subscription: 13 compared",
    description:
      "Planner and to-do apps you can buy once, use for free or host yourself: Things 3, Super Productivity, 2Do and ten more, with prices, platforms and calendars.",
    eyebrow: "Buying guide",
    h1: ["Planner apps", "without a subscription"],
    lead: "If everything you own is made by Apple, buy Things 3, which is a one-time purchase.{things} If you'd rather pay nothing, start with Super Productivity, which is free, open source and runs on Windows, Mac, Linux and phones.{sp} And if you plan on a calendar, our own todopia puts your tasks on an hourly week for $29 a year, paid once with nothing to renew.",
    sections: [
      {
        id: "compare",
        title: "Prices, platforms and calendars",
        text: ["Every app here can be used for good without a recurring payment. One of them, todopia, is ours."],
        table: {
          kind: "apps",
          corner: "App",
          columns: ["Price", "Works on", "Calendar", "Good for"],
          groups: [
            {
              title: "Pay once",
              rows: [
                {
                  name: "Things 3",
                  app: "things",
                  cells: [
                    "$49.99 on Mac, $19.99 on iPad, $9.99 on iPhone and Watch{thingsmac,thingsipad,thingsios}",
                    "Apple devices only{things}",
                    { mark: "part", text: "Shows your events beside your to-dos{thingsmac}" },
                    "A calm, well-made list if you live on Apple devices",
                  ],
                },
                {
                  name: "2Do",
                  app: "2do",
                  cells: [
                    "$49.99 for each desktop system, $9.99 on iPhone, $19.99 on iPad, and a one-time unlock on Android{twodo,twodoplay}",
                    "Mac, Windows, Linux, iPhone, iPad, Android, web{twodo,twodoplay}",
                    { mark: "part", text: "Shows your events above today's tasks{twodohome}" },
                    "Paying once when you mix Windows, Android and Apple",
                  ],
                },
                {
                  name: "OmniFocus 4",
                  app: "omnifocus",
                  cells: [
                    "$74.99, or $149.99 for Pro{omni}",
                    "Mac, iPhone, iPad, Apple Watch, Vision Pro{omni}",
                    { mark: "part", text: "Shows your events in its Forecast view{omnifeatures}" },
                    "Large projects with many moving parts",
                  ],
                },
                {
                  name: "GoodTask",
                  app: "goodtask",
                  cells: [
                    "$39.99 on Mac, $19.99 on iPhone and iPad{goodmac,goodios}",
                    "Apple devices only{goodmac,goodios}",
                    { mark: "yes", text: "Day, week and month views of Apple Calendar and Reminders{goodios}" },
                    "Getting more out of Apple Reminders without moving your tasks",
                  ],
                },
                {
                  name: "Finalist",
                  app: "finalist",
                  cells: [
                    "Free, or $59.99 for Pro Lifetime{finalist}",
                    "iPhone, iPad, Mac, Apple Watch, Vision Pro{finalist}",
                    { mark: "yes", text: "Tasks and events on one timeline{finalist}" },
                    "People who miss their paper planner",
                  ],
                },
                {
                  name: "Structured",
                  app: "structured",
                  cells: [
                    "Free, or $129.99 for Pro Lifetime{structured}",
                    "iPhone, iPad, Mac, Android, web{structuredweb}",
                    { mark: "yes", text: "A timeline of your day; connecting your calendars needs Pro{structured}" },
                    "Seeing one day at a time, hour by hour",
                  ],
                },
                {
                  name: "Ellie",
                  app: "ellie",
                  cells: [
                    "$299.99 for Lifetime{ellie}",
                    "Web, Mac, Windows, iPhone, iPad{ellie}",
                    { mark: "yes", text: "Timeboxing beside Google or Apple Calendar{ellie}" },
                    "Daily timeboxing, if the price doesn't put you off",
                  ],
                },
                {
                  name: "BusyCal",
                  app: "busycal",
                  cells: [
                    "$49.99 on Mac, $9.99 on iPhone and iPad{busystore}",
                    "Mac, iPhone, iPad, Apple Watch{busystore}",
                    { mark: "yes", text: "A full calendar app that shows tasks too{busycal}" },
                    "People who need a calendar first and a to-do list second",
                  ],
                },
                {
                  name: "todopia",
                  app: "todopia",
                  ours: true,
                  cells: [
                    `${usd(pass)} for a year, paid once[[, or {{lifetime}} for Lifetime]]`,
                    "Web, on a computer or a phone. Android and iOS apps are on the way",
                    { mark: "yes", text: "Tasks on an hourly week, beside your Google, iCloud or Outlook events (read-only)" },
                    "Planning the week by dragging tasks onto it",
                  ],
                },
              ],
            },
            {
              title: "Free",
              rows: [
                {
                  name: "Super Productivity",
                  app: "super-productivity",
                  cells: [
                    "Free, open source{spprice}",
                    "Windows, Mac, Linux, Android, iPhone, iPad, web{sp}",
                    { mark: "yes", text: "Day and week timeline, with Google Calendar or iCal events{sp}" },
                    "Planning and time tracking without paying or signing up",
                  ],
                },
                {
                  name: "Google Calendar with Tasks",
                  app: "google-calendar",
                  cells: [
                    "Free{gtasks}",
                    "Web, Android, iPhone, iPad{gcal}",
                    { mark: "yes", text: "Tasks get a start time and a length on your calendar{gcal}" },
                    "Simple tasks, if Google Calendar is already open all day",
                  ],
                },
                {
                  name: "Apple Reminders with Calendar",
                  app: "apple-reminders",
                  cells: [
                    "Free{reminders}",
                    "Mac, iPhone, iPad, Apple Watch{reminders}",
                    { mark: "yes", text: "Reminders with a time show up in the day's schedule{applecal}" },
                    "Trying to plan with what your Mac and iPhone already have",
                  ],
                },
              ],
            },
            {
              title: "Host it yourself",
              rows: [
                {
                  name: "Vikunja",
                  app: "vikunja",
                  cells: [
                    "Free on your own server; the hosted version is a subscription{vikunja}",
                    "Any browser, from a server you run{vikunja}",
                    { mark: "part", text: "A Gantt chart, and CalDAV sync{vikunja}" },
                    "Sharing projects with other people on your own server",
                  ],
                },
              ],
            },
          ],
          note: "US prices, before tax, from each maker's own page or store listing.",
          from: [],
        },
        after: [
          "Microsoft To Do is free as well, but we left it out because [its apps retire on June 30, 2027](/vs/microsoft-to-do). TickTick, Todoist, Sunsama and other planners whose paid plans are subscriptions are in [our comparisons](/alternatives).",
        ],
      },
      {
        id: "choose",
        title: "Which one to pick",
        text: [
          "On Apple devices, [Things 3](/vs/things-3) is the easy recommendation. It has a 15-day trial, and syncing between your devices costs nothing extra.{things} It has no Windows, Android or web version, so it stops being an option the day you need one of those.{things} If you already keep everything in Apple Reminders, GoodTask works with the tasks you have.{goodios}",
          "If you also use Windows, Linux or Android, look at 2Do and Super Productivity. 2Do is the more traditional to-do list. Super Productivity adds a timer to every task and lets you drag tasks onto a day or week timeline.{sp} It is run by volunteers and keeps your data on your device, so syncing is something you set up yourself.{spprice,sp}",
          "To put tasks on a calendar for free, try Google Calendar before you buy anything. You click an empty slot, choose Task and give it a length.{gcal} That may be all you need. todopia and Ellie make sense once you want proper lists, repeats and a quicker way to move a whole week around.",
          "If you have a server at home, Vikunja is the one to look at when several people share the work.{vikunja} [todopia](/vs/ticktick) can be self-hosted for free too, but it is made for one person.",
        ],
      },
      {
        id: "small-print",
        title: "What “pay once” really covers",
        text: [
          "It differs from app to app, and it's worth a minute before you buy. Things charges once per platform, so a Mac, an iPad and an iPhone come to $79.97.{thingsmac,thingsipad,thingsios} An OmniFocus license covers version 4 and its updates, and a later major version is a paid upgrade.{omni} Using OmniFocus in a browser is a separate subscription.{omni}",
          "2Do's desktop license includes 18 months of updates. After that the app keeps working, but the web version pauses until you renew.{twodo} BusyCal also stops updating after a while and lets you keep the last version you got.{busystore}",
          "With anything that syncs through a company's servers, lifetime can only mean as long as that company runs them. That goes for todopia as well. Our answer is that [the code is open](/vs/ticktick#open-source), so you could host it yourself if we ever stopped.",
        ],
      },
      {
        id: "todopia",
        title: "Where todopia fits",
        text: [
          "todopia is for people who plan on a calendar. Your lists sit beside your week, and you drag a task onto the hour you'll do it.",
          `It costs ${usd(pass)} for a year that doesn't renew[[, or {{lifetime}} once for Lifetime, which goes up by $10 after every 25 sales, to $149 at most]].`,
          "There is no app in the App Store or on Google Play yet, and you can't share a list. If you need either, one of the others above will suit you better.",
        ],
        demo: ["plan", "goals", "google", "shortcuts"],
      },
    ],
    faq: [
      { q: "Is Things 3 a subscription?", a: "No. You buy it once for each platform, and its sync service is included.{things}" },
      { q: "Is there a calendar app without a subscription?", a: "BusyCal is a one-time purchase on Mac, iPhone and iPad.{busystore} Google Calendar and Apple's own Calendar cost nothing, and both can show your tasks.{gcal,applecal}" },
      { q: "Can I buy TickTick or Todoist once?", a: "No, both only sell monthly and yearly plans. Here is [what TickTick costs over the years](/guides/ticktick-pricing), and how it [compares with Todoist](/vs/ticktick-vs-todoist)." },
      { q: "Which of these are open source?", a: "Super Productivity,{sp} Vikunja{vikunja} and [todopia](/vs/ticktick#open-source)." },
    ],
    sources: [
      { id: "things", label: "Things: buying and platforms", url: "https://culturedcode.com/things/support/articles/2803552/" },
      { id: "thingsmac", label: "Things 3 on the Mac App Store (US)", url: "https://apps.apple.com/us/app/things-3/id904280696" },
      { id: "thingsipad", label: "Things 3 for iPad on the App Store (US)", url: "https://apps.apple.com/us/app/things-3-for-ipad/id904244226" },
      { id: "thingsios", label: "Things 3 for iPhone on the App Store (US)", url: "https://apps.apple.com/us/app/things-3/id904237743" },
      { id: "sp", label: "Super Productivity", url: "https://super-productivity.com/" },
      { id: "spprice", label: "Super Productivity pricing", url: "https://super-productivity.com/pricing/" },
      { id: "twodo", label: "2Do store", url: "https://www.2doapp.com/store/" },
      { id: "twodohome", label: "2Do", url: "https://www.2doapp.com/" },
      { id: "twodoplay", label: "2Do on Google Play", url: "https://play.google.com/store/apps/details?id=com.guidedways.android2do" },
      { id: "omni", label: "OmniFocus pricing", url: "https://www.omnigroup.com/omnifocus/buy" },
      { id: "omnifeatures", label: "OmniFocus features", url: "https://www.omnigroup.com/omnifocus/features" },
      { id: "goodmac", label: "GoodTask on the Mac App Store (US)", url: "https://apps.apple.com/us/app/goodtask-to-do-task-manager/id1143437985" },
      { id: "goodios", label: "GoodTask on the App Store (US)", url: "https://apps.apple.com/us/app/goodtask-to-do-list-planner/id1068039220" },
      { id: "finalist", label: "Finalist on the App Store (US)", url: "https://apps.apple.com/us/app/finalist-daily-planner/id6447014685" },
      { id: "structured", label: "Structured on the App Store (US)", url: "https://apps.apple.com/us/app/structured-daily-planner-todo/id1499198946" },
      { id: "structuredweb", label: "Structured", url: "https://structured.app/" },
      { id: "ellie", label: "Ellie pricing", url: "https://ellieplanner.com/pricing" },
      { id: "busystore", label: "BusyMac store", url: "https://www.busymac.com/store/" },
      { id: "busycal", label: "BusyCal", url: "https://www.busymac.com/busycal/" },
      { id: "gtasks", label: "Google Tasks on the App Store (US)", url: "https://apps.apple.com/us/app/google-tasks-get-things-done/id1353634006" },
      { id: "gcal", label: "Create and manage tasks in Google Calendar", url: "https://support.google.com/calendar/answer/9901136?hl=en" },
      { id: "reminders", label: "Apple Reminders on the App Store (US)", url: "https://apps.apple.com/us/app/reminders/id1108187841" },
      { id: "applecal", label: "Use reminders in Calendar on Mac", url: "https://support.apple.com/guide/calendar/use-reminders-icl873b9a527/mac" },
      { id: "vikunja", label: "Vikunja pricing", url: "https://vikunja.io/pricing/" },
    ],
  },
];
