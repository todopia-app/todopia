// The facts of the compare pages (spec docs/specs/2026-12-05-compare-pages-design.md). Every claim about another app is
// quoted from its own pages (pricing, help center, downloads, store listings) and carries the source it came from and
// the day it was read: nothing unverified goes on a page. Re-check a competitor before changing its `checked` date.
// todopia's own column is written once, here, and must stay true to what ships (the landing's AGENTS.md "Pricing").

/**
 * A cell of the table. A competitor's cell cites its sources (`src`, ids of the page's `sources`); one that states an
 * absence no page can show (no repository to link to) says how it was checked in `unsourced` instead.
 * @typedef {{mark?: "yes" | "no" | "part", text: string, src?: string[], unsourced?: string}} Cell
 * @typedef {{label: string, ours: string | Cell, them: Cell}} Row
 * @typedef {{id: string, label: string, url: string}} Source
 * @typedef {{yearly: string, monthly: string, note?: string, src: string[]}} Price an app that costs nothing is `yearly: "Free"` with an empty `monthly`
 * @typedef {{title: string, lead: string, points: (Point & {src: string[]})[], moving: {text: string, ask: string, subject: string}}} News
 * @typedef {{title: string, text: string}} Point
 * @typedef {{
 *   slug: string, name: string, checked: string, title: string, description: string,
 *   h1: [string, string], lead: string, scenes: string[], // the live demo's tabs (window.mjs), "plan" first: its picture stands in until the app is there
 *   import?: {title: string, lead: string},
 *   news?: News, // what is happening to their app, in its maker's words, above the table; `moving`: how to bring the tasks, and a letter to us
 *   rows: Row[], better: Point[], planName: string, priceTitle: string, price: Price[],
 *   end: [string, string], card: string, sources: Source[],
 *   line: string, // the app in a few words of its own facts, on the other pages' "More comparisons"
 * }} Competitor
 * @typedef {{
 *   repo: string, cells: Record<string, Cell>, importStat: string,
 *   price: {yearly: string, terms: string, lifetime: string, trial: string}, open: string, // the year pass, paid once (ADR 0088)
 * }} Todopia
 * @typedef {{title: string, description: string, h1: [string, string], lead: string, scenes: string[], columns: string[], end: [string, string]}} Index
 *
 * A head-to-head page compares two competitors (`a`, `b`: their slugs) for someone choosing between them, with todopia
 * as the third option below. A row is either the key of a row both competitors' own pages have (its cells are read
 * from there, so a fact stays written once) or a row of this page's own. A source id is "<slug>.<id>" for a source of
 * a competitor's page, or the id of one of this page's own `sources`.
 * @typedef {{text: string, src: string[]}} Reason
 * @typedef {{label: string, a: Cell, b: Cell}} PairRow
 * @typedef {{
 *   slug: string, a: string, b: string, checked: string, title: string, description: string,
 *   h1: [string, string], lead: string, rows: (string | PairRow)[],
 *   pick: {a: Reason[], b: Reason[]}, priceTitle: string,
 *   ours: {title: string, lead: string, points: Point[], scenes: string[]},
 *   card: string, line: string, sources: Source[],
 * }} HeadToHead
 */

/** @type {Todopia} */
export const TODOPIA = {
  repo: "https://github.com/todopia-app/todopia",
  price: {
    yearly: "$29",
    terms: "one payment, no subscription",
    lifetime: "or Lifetime Pro: one payment, from $49",
    trial: "14 days free with everything, no card. After that nothing is deleted: your tasks stay readable and exportable.",
  },
  importStat: "4,577 tasks in 1.5 seconds.",
  // The keys are what a competitor's row names in `ours`; the index's columns name them too.
  cells: {
    price: { text: "$29 a year, paid once; or Lifetime from $49" },
    freePlan: { mark: "no", text: "No. 14 days of everything, no card; then your tasks stay readable and exportable" },
    trial: { mark: "yes", text: "14 days, no card" },
    lifetime: { mark: "yes", text: "Yes, one payment from $49" },
    openSource: { mark: "yes", text: "Yes, AGPL-3.0. Self-hosting is free" },
    timeGrid: { mark: "yes", text: "Yes. Drag a task onto any hour of any day" },
    calendars: { mark: "part", text: "Google Calendar events beside your tasks, read-only" },
    offline: { mark: "yes", text: "Yes. Your plan lives on your device too" },
    apps: { mark: "part", text: "Web, on any computer or phone. Android and iOS apps are on the way" },
    ticktickImport: { mark: "yes", text: "Yes. The whole backup in seconds, and one click undoes it" },
    closing: { mark: "yes", text: "Yes. The code is open: host it yourself, whatever happens to us" },
    sharing: { mark: "no", text: "No. todopia is for one person" },
    themes: { mark: "yes", text: "16 themes, each with its own pointer, sound and moment" },
    ai: { text: "You. Each task goes where you drag it" },
    keyboard: { mark: "yes", text: "Yes. ⌘K reaches every action" },
  },
  open: "Even if todopia disappears, the code stays yours. Every line is public, and you can run it on your own machine for free.",
};

/** @type {Competitor[]} */
export const COMPETITORS = [
  {
    slug: "ticktick",
    name: "TickTick",
    checked: "2026-12-05",
    title: "todopia vs TickTick — the open-source TickTick alternative",
    description:
      "todopia vs TickTick: your tasks on an hourly calendar from day one, open source and self-hostable, with a one-click TickTick import. A comparison with sources.",
    h1: ["The open-source", "TickTick alternative"],
    lead: "Plan your life on a calendar. Bring every TickTick task in seconds.",
    scenes: ["plan", "ticktick", "goals", "covers", "shortcuts"],
    import: {
      title: "Bring everything from TickTick",
      lead: "Upload your backup. Lists, tags, subtasks, notes, dates, reminders and repeats come with it.",
    },
    rows: [
      { label: "Price", ours: "price", them: { text: "Premium: $49.99 a year, or $4.99 a month in the App Store", src: ["upgrade", "appstore"] } },
      { label: "Free plan", ours: "freePlan", them: { mark: "yes", text: "Free: 9 lists of 99 tasks, 2 reminders a task; the full calendar views are Premium", src: ["upgrade", "appstore"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Yearly, or monthly in the app stores", src: ["upgrade", "appstore"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No source code published", unsourced: "No official repository: GitHub search finds only third-party API clients; TickTick's own pages never mention open source (2026-12-05)." } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "part", text: "Yes, in the calendar views of Premium", src: ["weekview", "upgrade"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google Calendar, two-way; subscribed calendars on Premium", src: ["gcal", "appstore"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, Linux, iPhone, iPad, Android, Apple Watch, Wear OS", src: ["download", "appstore"] } },
      { label: "Themes", ours: "themes", them: { mark: "yes", text: "40+ themes; the full set on Premium", src: ["features", "upgrade"] } },
      { label: "Keyboard command menu", ours: "keyboard", them: { mark: "part", text: "⌘K on the web and Windows; not in the Mac app", src: ["shortcuts"] } },
    ],
    better: [
      { title: "More than tasks", text: "A habit tracker, a Pomodoro timer and an Eisenhower matrix come built in." },
      { title: "Apps everywhere", text: "Native apps for every desktop and phone, Apple Watch and Wear OS, with widgets." },
      { title: "A free plan", text: "TickTick has a free plan for good; todopia's trial lasts 14 days." },
    ],
    planName: "TickTick Premium",
    priceTitle: "Less than TickTick Premium",
    price: [{ yearly: "$49.99", monthly: "or $4.99 a month in the App Store", note: "The full calendar views on Premium only.", src: ["upgrade", "appstore"] }],
    end: ["Your list, finally on your calendar", "Import TickTick tonight, plan tomorrow in five minutes."],
    card: "TickTick keeps its full calendar views for Premium. todopia puts every task on your week, imports your TickTick backup and is open source.",
    line: "$49.99 a year. todopia is $29.",
    sources: [
      { id: "upgrade", label: "TickTick Premium (upgrade page)", url: "https://ticktick.com/about/upgrade" },
      { id: "appstore", label: "TickTick on the App Store (US)", url: "https://apps.apple.com/us/app/ticktick-to-do-list-calendar/id626144601" },
      { id: "weekview", label: "Week View", url: "https://help.ticktick.com/articles/7055782149730861056" },
      { id: "gcal", label: "Google Calendar integration", url: "https://help.ticktick.com/articles/7055781593733922816" },
      { id: "download", label: "TickTick downloads", url: "https://ticktick.com/download" },
      { id: "features", label: "TickTick features", url: "https://ticktick.com/features" },
      { id: "shortcuts", label: "Desktop shortcuts", url: "https://help.ticktick.com/articles/7055780449171275776" },
    ],
  },
  {
    slug: "todoist",
    name: "Todoist",
    checked: "2026-12-05",
    title: "todopia vs Todoist — an open-source Todoist alternative with tasks on your calendar",
    description:
      "todopia vs Todoist: tasks on an hourly calendar on every plan, open source and self-hostable, $29 a year. A side-by-side comparison with sources.",
    h1: ["The open-source", "Todoist alternative"],
    lead: "Every task on your calendar, not just on a list. Open source, and yours to keep.",
    scenes: ["plan", "todoist", "goals", "covers", "shortcuts"],
    rows: [
      { label: "Price", ours: "price", them: { text: "Pro: $60 a year, or $7 a month", src: ["pricing"] } },
      { label: "Free plan", ours: "freePlan", them: { mark: "yes", text: "Beginner, free: 5 personal projects, no calendar layout", src: ["pricing"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Monthly or yearly only", src: ["pricing", "faq"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Doist has no public repositories", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "part", text: "Yes, on Pro and Business only", src: ["today"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google Calendar on every plan; events are read-only in Todoist", src: ["gcal"] } },
      { label: "Works offline", ours: "offline", them: { mark: "yes", text: "Yes", src: ["offline"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, Linux, iPhone, iPad, Android, Apple Watch, Wear OS", src: ["downloads"] } },
      { label: "Import from TickTick", ours: "ticktickImport", them: { mark: "no", text: "No TickTick importer; a CSV import of its own format", src: ["csv"] } },
      { label: "Themes", ours: "themes", them: { mark: "yes", text: "7 themes, light and dark, free", src: ["themes"] } },
    ],
    better: [
      { title: "Apps everywhere", text: "Native apps for every desktop and phone, and for Apple Watch and Wear OS." },
      { title: "Natural language", text: "Type “every Monday at 9” and Todoist sets the date and the repeat for you." },
      { title: "Teams", text: "Shared projects for a team, with up to 1,000 collaborators on a Business plan." },
    ],
    planName: "Todoist Pro",
    priceTitle: "$31 a year less than Todoist Pro",
    price: [{ yearly: "$60", monthly: "or $7 a month", note: "Hourly calendar on Pro only. 7-day trial.", src: ["pricing", "plans"] }],
    end: ["Give every task its time", "Plan the week in five minutes, on one calendar."],
    card: "Todoist keeps the hourly calendar for Pro. todopia puts every task on your calendar, open source, for $29 a year.",
    line: "$60 a year for its hourly calendar.",
    sources: [
      { id: "pricing", label: "Todoist pricing", url: "https://www.todoist.com/pricing" },
      { id: "plans", label: "Todoist plans and trials", url: "https://www.todoist.com/help/articles/todoist-plans-pricing" },
      { id: "faq", label: "Todoist plans, pricing and billing FAQ", url: "https://www.todoist.com/help/articles/todoist-plans-pricing-and-billing-faq-Vq2z0HWL6" },
      { id: "github", label: "Doist on GitHub", url: "https://github.com/Doist" },
      { id: "today", label: "Plan your day with the Today view", url: "https://www.todoist.com/help/articles/plan-your-day-with-the-today-view-UVUXaiSs" },
      { id: "gcal", label: "Use the calendar integration", url: "https://www.todoist.com/help/articles/use-the-calendar-integration-rCqwLCt3G" },
      { id: "offline", label: "Use Todoist while offline", url: "https://www.todoist.com/help/articles/use-todoist-while-offline-4rbaZw" },
      { id: "downloads", label: "Todoist downloads", url: "https://www.todoist.com/downloads" },
      { id: "csv", label: "Import or export a project as a CSV file", url: "https://www.todoist.com/help/articles/import-or-export-a-project-as-a-csv-file-in-todoist-YC8YvN" },
      { id: "themes", label: "Change color themes", url: "https://www.todoist.com/help/articles/change-color-themes-zD0N5K" },
    ],
  },
  {
    slug: "microsoft-to-do",
    name: "Microsoft To Do",
    checked: "2026-12-20",
    title: "todopia vs Microsoft To Do — an open-source Microsoft To Do alternative",
    description:
      "The Microsoft To Do apps retire on June 30, 2027. What Microsoft says will happen to your lists, and how todopia compares: tasks on an hourly calendar, open source.",
    h1: ["The open-source", "Microsoft To Do alternative"],
    lead: "The To Do apps retire on June 30, 2027. Give your tasks a new home: your calendar.",
    scenes: ["plan", "tasks", "covers", "goals"],
    news: {
      title: "The To Do apps retire on June 30, 2027",
      lead: "What Microsoft says, in short.",
      points: [
        { title: "Every To Do app", text: "The web, Windows, Mac, iOS and Android apps, for work, school and personal accounts.", src: ["retire"] },
        { title: "Planner is for work", text: "Work and school accounts get Microsoft Planner. Personal accounts need to choose another app.", src: ["retire", "blog"] },
        { title: "Your lists don't move", text: "The date itself deletes nothing, but nothing migrates either. Microsoft promises an export before then.", src: ["retire"] },
      ],
      moving: {
        text: "There is no import from To Do yet: Microsoft has not said what its export will contain.",
        ask: "Ask us to write to you when there is one",
        subject: "Import from Microsoft To Do",
      },
    },
    rows: [
      { label: "Here after June 2027", ours: "closing", them: { mark: "no", text: "No. The apps retire on June 30, 2027", src: ["retire", "blog"] } },
      { label: "Price", ours: "price", them: { text: "Free", src: ["play", "appstore"] } },
      { label: "Lifetime option", ours: "lifetime", them: { text: "Nothing to buy: the app is free", src: ["play"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No source code published", unsourced: "No repository: a GitHub search of Microsoft's organization for To Do finds none; its own pages never mention open source (2026-12-20)." } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "part", text: "In Outlook: drag a task from My Day, and it makes a calendar event", src: ["drag"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Outlook's, with My Day open beside it", src: ["outlook"] } },
      { label: "Works offline", ours: "offline", them: { mark: "part", text: "The desktop apps. Planner's web and Teams versions have no equivalent", src: ["retire"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, iPhone, iPad, Android, Apple Watch, until they retire", src: ["play", "appstore"] } },
      { label: "Shared lists", ours: "sharing", them: { mark: "yes", text: "Yes, by an invitation link", src: ["share"] } },
      { label: "Keyboard shortcuts", ours: "keyboard", them: { mark: "part", text: "Eight, on Windows", src: ["shortcuts"] } },
      { label: "Themes", ours: "themes", them: { mark: "yes", text: "A theme color or background for each list, and dark mode", src: ["appstore"] } },
    ],
    better: [
      { title: "You want it free", text: "To Do costs nothing until its apps retire. todopia is paid after 14 days, or free to host yourself." },
      { title: "You share your lists", text: "To Do keeps a shopping list in step for the whole family. todopia is for one person." },
      { title: "You use it for work", text: "Planner takes over on work and school accounts, beside your team's tasks. It may be all you need." },
    ],
    planName: "Microsoft To Do",
    priceTitle: "To Do is free, until June 30, 2027",
    price: [{ yearly: "Free", monthly: "", note: "Until its apps retire.", src: ["play", "appstore"] }],
    end: ["Your tasks need a new home", "Give each one its hour. Five minutes, and tomorrow has a plan."],
    card: "The To Do apps retire on June 30, 2027, and personal accounts get no replacement. todopia puts every task on your calendar, open source.",
    line: "Its apps retire on June 30, 2027.",
    sources: [
      { id: "retire", label: "Moving from Microsoft To Do to Microsoft Planner", url: "https://support.microsoft.com/en-us/planner/to-do-to-planner" },
      { id: "blog", label: "Planner Blog: unified tasks and plans", url: "https://techcommunity.microsoft.com/blog/plannerblog/introducing-unified-tasks-and-plans-for-copilot-and-microsoft-365/4573958" },
      { id: "play", label: "Microsoft To Do on Google Play", url: "https://play.google.com/store/apps/details?id=com.microsoft.todos" },
      { id: "appstore", label: "Microsoft To Do on the App Store (US)", url: "https://apps.apple.com/us/app/microsoft-to-do/id1212616790" },
      { id: "drag", label: "Drag a task to your calendar with To Do in Outlook", url: "https://support.microsoft.com/en-us/outlook/calendar/drag-a-task-to-your-calendar-with-to-do-in-outlook" },
      { id: "outlook", label: "Manage tasks with To Do in Outlook", url: "https://support.microsoft.com/en-us/outlook/calendar/manage-tasks-with-to-do-in-outlook" },
      { id: "share", label: "Create and share lists", url: "https://support.microsoft.com/en-us/todo/create-and-share-lists" },
      { id: "shortcuts", label: "Using keyboard shortcuts in Microsoft To Do", url: "https://support.microsoft.com/en-us/todo/using-keyboard-shortcuts-in-microsoft-to-do" },
    ],
  },
  {
    slug: "sunsama",
    name: "Sunsama",
    checked: "2026-12-05",
    title: "todopia vs Sunsama — a cheaper, open-source Sunsama alternative",
    description:
      "todopia vs Sunsama: time-block your tasks on a calendar for $29 a year instead of $204, offline and open source. A side-by-side comparison with sources.",
    h1: ["The open-source", "Sunsama alternative"],
    lead: "Time-block your week on one calendar, for under a sixth of the price. Works offline.",
    scenes: ["plan", "google", "goals", "tasks"],
    rows: [
      { label: "Price", ours: "price", them: { text: "$204 a year, or $22 a month", src: ["pricing"] } },
      { label: "Free trial", ours: "trial", them: { mark: "yes", text: "14 days, no card", src: ["pricing"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No lifetime deals", src: ["pricing"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories are libraries", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "yes", text: "Yes. Timeboxing creates an event on your calendar", src: ["calendar"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook, iCloud and CalDAV; edits write back", src: ["calendar"] } },
      { label: "Works offline", ours: "offline", them: { mark: "no", text: "Not documented. Offline mode is an open request since 2020", src: ["offline"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Mac, Windows, Linux, iOS, Android", src: ["desktop", "mobile"] } },
      { label: "Import from TickTick", ours: "ticktickImport", them: { mark: "no", text: "No. TickTick is not among its integrations", src: ["integrations"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["settings"] } },
    ],
    better: [
      { title: "A guided day", text: "Sunsama walks you through planning each morning and builds the day around what matters." },
      { title: "Your work tools", text: "Pulls tasks in from Asana, Jira, Linear, Notion, Todoist, Gmail, Slack and more." },
      { title: "Workload warnings", text: "A predicted workload timeline tells you before the day is overbooked." },
    ],
    planName: "Sunsama Pro",
    priceTitle: "Under a sixth of Sunsama's price",
    price: [{ yearly: "$204", monthly: "or $22 a month", note: "No free plan. 14-day trial, no card.", src: ["pricing"] }],
    end: ["Time-block your week", "For $29 a year, on one calendar that works offline."],
    card: "Sunsama is $204 a year and online only. todopia time-blocks your week for $29, works offline and is open source.",
    line: "$204 a year. todopia is $29.",
    sources: [
      { id: "pricing", label: "Sunsama pricing", url: "https://www.sunsama.com/pricing" },
      { id: "github", label: "Sunsama on GitHub", url: "https://github.com/sunsama" },
      { id: "calendar", label: "Calendar integration", url: "https://help.sunsama.com/docs/calendar-integration" },
      { id: "offline", label: "Roadmap: offline mode for desktop app", url: "https://roadmap.sunsama.com/improvements/p/offline-mode-for-desktop-app" },
      { id: "desktop", label: "Sunsama desktop apps", url: "https://www.sunsama.com/desktop" },
      { id: "mobile", label: "Sunsama mobile apps", url: "https://www.sunsama.com/mobile" },
      { id: "integrations", label: "Sunsama integrations", url: "https://help.sunsama.com/docs/integrations" },
      { id: "settings", label: "User settings", url: "https://help.sunsama.com/docs/user-settings" },
    ],
  },
  {
    slug: "akiflow",
    name: "Akiflow",
    checked: "2026-12-05",
    title: "todopia vs Akiflow — a cheaper, open-source Akiflow alternative",
    description:
      "todopia vs Akiflow: time-block tasks on a keyboard-first calendar for $29 a year instead of $228, with a trial that needs no card. A comparison with sources.",
    h1: ["The open-source", "Akiflow alternative"],
    lead: "A keyboard-first calendar for your tasks, at a fraction of the price. No card to try it.",
    scenes: ["plan", "shortcuts", "google", "tasks"],
    rows: [
      { label: "Price", ours: "price", them: { text: "$228 a year, or $34 a month", src: ["pricing"] } },
      { label: "Free trial", ours: "trial", them: { mark: "part", text: "7 days, card required", src: ["pricing"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Monthly or yearly", src: ["pricing"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories are libraries", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "yes", text: "Yes. Drag tasks and events around the calendar", src: ["features"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook and iCloud, two-way", src: ["gcal", "outlook"] } },
      { label: "Works offline", ours: "offline", them: { mark: "yes", text: "Yes, desktop and mobile", src: ["desktop"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Mac, Windows, iOS, Android", src: ["download"] } },
      { label: "Keyboard command bar", ours: "keyboard", them: { mark: "yes", text: "Yes, with a global shortcut", src: ["commandbar"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["commandbar"] } },
    ],
    better: [
      { title: "One inbox for every tool", text: "Gmail, Slack, Notion, Asana, Jira, Linear and more feed one inbox." },
      { title: "Booking links", text: "Share your free time and let others book a meeting." },
      { title: "Desktop apps", text: "Native Mac and Windows apps with a command bar from anywhere." },
    ],
    planName: "Akiflow Pro",
    priceTitle: "Under a seventh of Akiflow's price",
    price: [{ yearly: "$228", monthly: "or $34 a month", note: "No free plan. 7-day trial, card required.", src: ["pricing"] }],
    end: ["Plan from the keyboard", "Every task on your calendar, for $29 a year."],
    card: "Akiflow is $228 a year and asks for a card to try. todopia is $29 a year, no card for 14 days, and open source.",
    line: "$228 a year, and a card to start the trial.",
    sources: [
      { id: "pricing", label: "Akiflow pricing", url: "https://akiflow.com/pricing" },
      { id: "github", label: "Akiflow on GitHub", url: "https://github.com/akiflow" },
      { id: "features", label: "Akiflow features", url: "https://akiflow.com/features" },
      { id: "gcal", label: "Google Calendar integration", url: "https://product.akiflow.com/help/articles/2191179-google-calendar" },
      { id: "outlook", label: "Outlook Calendar integration", url: "https://product.akiflow.com/en/help/articles/5696054-outlook-calendar" },
      { id: "desktop", label: "Desktop app", url: "https://product.akiflow.com/en/help/articles/0883150-desktop-app" },
      { id: "download", label: "Akiflow download", url: "https://akiflow.com/download" },
      { id: "commandbar", label: "Command bar", url: "https://product.akiflow.com/en/help/articles/6483573-command-bar" },
    ],
  },
  {
    slug: "motion",
    name: "Motion",
    checked: "2026-12-05",
    title: "todopia vs Motion — a calm, open-source Motion alternative",
    description:
      "todopia vs Motion: you place each task on your calendar yourself, for $29 a year instead of $348. Open source, no card to try. A comparison with sources.",
    h1: ["The open-source", "Motion alternative"],
    lead: "You decide where each task goes. Your week stays where you put it.",
    scenes: ["plan", "goals", "google", "shortcuts"],
    rows: [
      { label: "Price for one person", ours: "price", them: { text: "Pro AI: $348 a year, or $49 a month", src: ["pricing"] } },
      { label: "Free trial", ours: "trial", them: { mark: "part", text: "7 days, card required", src: ["store", "account"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. A subscription is required", src: ["pricing", "store"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories hold built releases", src: ["github"] } },
      { label: "Who places tasks", ours: "ai", them: { text: "Its AI, in “the best possible time slots”; you can drag too", src: ["autoschedule", "reference"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook and iCloud; events sync both ways", src: ["calendars", "reference"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Mac, Windows; iOS and Android as companions", src: ["download", "store"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["display"] } },
      { label: "Refunds", ours: { mark: "yes", text: "30 days, no questions" }, them: { mark: "no", text: "“Purchases are non-refundable”", src: ["cancel"] } },
    ],
    better: [
      { title: "AI does the placing", text: "Motion schedules your tasks for you and reshuffles them when plans change." },
      { title: "Team projects", text: "Capacity planning, Gantt timelines and time tracking on Business AI." },
      { title: "Meetings", text: "Booking links and an AI notetaker for your calls." },
    ],
    planName: "Motion Pro AI",
    priceTitle: "Less than a seventh of Motion's price",
    price: [{ yearly: "$348", monthly: "or $49 a month", note: "$29 a month billed yearly, for one person. 7-day trial, card required.", src: ["pricing"] }],
    end: ["Plan your week your way", "Every task where you put it, for $29 a year."],
    card: "Motion lets AI place your tasks, from $348 a year. todopia keeps you in charge of your week, for $29, open source.",
    line: "$348 a year, with AI placing your tasks.",
    sources: [
      { id: "pricing", label: "Motion pricing (the Individuals plans)", url: "https://www.usemotion.com/pricing" },
      { id: "store", label: "Motion on the App Store", url: "https://apps.apple.com/us/app/motion-tasks-and-scheduling/id1580440623" },
      { id: "account", label: "Account and login FAQ", url: "https://www.usemotion.com/help/getting-started/faq/account-and-login-faq" },
      { id: "github", label: "Motion on GitHub", url: "https://github.com/usemotion" },
      { id: "autoschedule", label: "Auto-scheduling", url: "https://www.usemotion.com/help/time-management/auto-scheduling" },
      { id: "reference", label: "Auto-scheduling reference", url: "https://www.usemotion.com/help/time-management/auto-scheduling/reference-auto-scheduling" },
      { id: "calendars", label: "All things calendars", url: "https://www.usemotion.com/help/time-management/all-things-calendars/reference-all-things-calendars" },
      { id: "download", label: "Motion download", url: "https://www.usemotion.com/download" },
      { id: "display", label: "Display options", url: "https://www.usemotion.com/help/getting-started/display-options" },
      { id: "cancel", label: "Cancel your plan", url: "https://www.usemotion.com/help/motion-support/cancel-your-plan" },
    ],
  },
  {
    slug: "morgen",
    name: "Morgen",
    checked: "2026-12-05",
    title: "todopia vs Morgen — a cheaper, open-source Morgen alternative",
    description:
      "todopia vs Morgen: drag your tasks onto your calendar for $29 a year instead of $180, with a lifetime option and open source. A comparison with sources.",
    h1: ["The open-source", "Morgen alternative"],
    lead: "Your tasks and your calendar in one week, for under a sixth of the price. Open source.",
    scenes: ["plan", "google", "weather", "covers"],
    rows: [
      { label: "Price", ours: "price", them: { text: "$180 a year, or $30 a month", src: ["pricing"] } },
      { label: "Free trial", ours: "trial", them: { mark: "yes", text: "14 days, no card", src: ["pricing", "faq"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Monthly or yearly", src: ["pricing"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories are libraries and SDKs", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "yes", text: "Yes. Pull a task from the panel into your calendar", src: ["faq"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook, iCloud, Fastmail and CalDAV", src: ["integrations"] } },
      { label: "Works offline", ours: "offline", them: { mark: "part", text: "The desktop app, with offline support", src: ["gcal"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, Linux, iOS, Android", src: ["faq"] } },
      { label: "Import from TickTick", ours: "ticktickImport", them: { mark: "no", text: "Only through Zapier", src: ["integrations"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["shortcuts"] } },
    ],
    better: [
      { title: "Every calendar", text: "Google, Outlook, iCloud, Fastmail and any CalDAV in one view, two-way for Google and Outlook." },
      { title: "Booking links", text: "Let others book time with you, on your real availability." },
      { title: "Your work tools", text: "Time-block tasks from Notion, ClickUp, Linear and Todoist where they live." },
    ],
    planName: "Morgen Pro",
    priceTitle: "Under a sixth of Morgen's price",
    price: [{ yearly: "$180", monthly: "or $30 a month", note: "No free plan. 14-day trial, no card.", src: ["pricing"] }],
    end: ["Your tasks, on your time", "One week for both, for $29 a year."],
    card: "Morgen is $180 a year with no lifetime option. todopia is $29 a year or $49 once for good, and open source.",
    line: "$180 a year, with no lifetime option.",
    sources: [
      { id: "pricing", label: "Morgen pricing", url: "https://www.morgen.so/pricing" },
      { id: "faq", label: "Morgen FAQ", url: "https://www.morgen.so/faq" },
      { id: "github", label: "Morgen on GitHub", url: "https://github.com/morgen-so" },
      { id: "integrations", label: "Morgen integrations", url: "https://www.morgen.so/integrations" },
      { id: "gcal", label: "Google Calendar integration", url: "https://www.morgen.so/google-calendar-integration" },
      { id: "shortcuts", label: "Web app essential shortcuts", url: "https://www.morgen.so/guides/morgen-web-app-essential-shortcuts" },
    ],
  },
];

/** @type {HeadToHead[]} */
export const HEAD_TO_HEAD = [
  {
    slug: "ticktick-vs-todoist",
    a: "ticktick",
    b: "todoist",
    checked: "2026-12-11",
    title: "TickTick vs Todoist — an honest comparison, and an open-source alternative",
    description:
      "TickTick vs Todoist: price, free plan, calendar, habits, sharing and apps side by side, from both apps' own pages with sources. Plus a verdict, and an open-source alternative.",
    h1: ["TickTick vs Todoist", "Which one fits you?"],
    lead: "Both apps side by side, from their own pages, with sources.",
    rows: [
      "price",
      "freePlan",
      "timeGrid",
      "calendars",
      {
        label: "Habit tracker",
        a: { mark: "yes", text: "Built in: 5 habits free, 299 on Premium", src: ["ticktick.features", "ticktick.upgrade"] },
        b: { mark: "no", text: "Not built in", src: ["todoist.pricing", "features"] },
      },
      {
        label: "Pomodoro timer",
        a: { mark: "yes", text: "Built in: the Pomo timer", src: ["ticktick.features"] },
        b: { mark: "no", text: "Not built in", src: ["todoist.pricing", "features"] },
      },
      {
        label: "Eisenhower matrix",
        a: { mark: "yes", text: "Built in: basic free, unlimited on Premium", src: ["ticktick.features", "ticktick.upgrade"] },
        b: { mark: "no", text: "Not built in", src: ["todoist.pricing", "features"] },
      },
      {
        label: "Sharing",
        a: { mark: "part", text: "Shared lists: 2 members free, 29 on Premium", src: ["shared", "ticktick.upgrade"] },
        b: { mark: "yes", text: "5 people a project on every plan; team projects up to 500 on Business", src: ["todoist.pricing"] },
      },
      {
        label: "Dates in plain words",
        a: { mark: "yes", text: "Yes. Smart Recognition reads dates and times as you type", src: ["smart"] },
        b: { mark: "yes", text: "Yes. Quick Add reads dates and repeats, like “every Monday”", src: ["recurring"] },
      },
      "apps",
      "themes",
      "lifetime",
      "openSource",
    ],
    pick: {
      a: [
        { text: "You want habits, a Pomodoro timer and an Eisenhower matrix in the same app as your tasks.", src: ["ticktick.features"] },
        { text: "You'd rather pay less: Premium is $49.99 a year, Todoist Pro $60.", src: ["ticktick.upgrade", "todoist.pricing"] },
        { text: "You want more for free: 9 lists of 99 tasks, where Todoist's free plan has 5 projects.", src: ["ticktick.upgrade", "todoist.pricing"] },
      ],
      b: [
        { text: "You plan with other people: 5 to a project on every plan, team projects of up to 500 on Business.", src: ["todoist.pricing"] },
        { text: "You want tasks and projects only, without habits or timers.", src: ["todoist.pricing", "features"] },
        { text: "You need it offline: Todoist documents offline use, TickTick's pages don't say.", src: ["todoist.offline"] },
      ],
    },
    priceTitle: "TickTick costs about $10 a year less",
    ours: {
      title: "Neither? Put your tasks on your calendar",
      lead: "todopia gives every task its hour on your week, on every plan.",
      points: [
        { title: "Every task on your week", text: "Drag a task onto any hour of any day. No upgrade needed for the calendar." },
        { title: "Your TickTick, in seconds", text: "Upload the backup: lists, tags, subtasks, dates and repeats come with it." },
        { title: "Open source", text: "AGPL-3.0, and self-hosting is free. Or let us run it for you." },
      ],
      scenes: ["plan", "ticktick", "todoist", "goals", "shortcuts"],
    },
    card: "Choosing between the two? Both side by side from their own pages, with a verdict.",
    line: "Both side by side, with a verdict.",
    sources: [
      { id: "features", label: "Todoist features (help center)", url: "https://www.todoist.com/help/todoist/features" },
      { id: "shared", label: "TickTick shared lists FAQ", url: "https://help.ticktick.com/articles/7055792921664028672" },
      { id: "smart", label: "TickTick Smart Recognition", url: "https://help.ticktick.com/articles/7081924556310446080" },
      { id: "recurring", label: "Todoist: introduction to recurring dates", url: "https://www.todoist.com/help/todoist/features/introduction-to-recurring-dates-YUYVJJAV" },
    ],
  },
];

/** @type {Index} */
export const INDEX = {
  title: "todopia alternatives — compared with TickTick, Todoist, Microsoft To Do, Sunsama, Akiflow, Motion and Morgen",
  description:
    "How todopia, the open-source planner that puts your tasks on your calendar, compares with TickTick, Todoist, Microsoft To Do, Sunsama, Akiflow, Motion and Morgen: prices, features and sources.",
  h1: ["Switching planners?", "See how todopia compares"],
  lead: "Tasks on your calendar, open source, $29 a year.",
  scenes: ["plan", "goals", "covers", "shortcuts"],
  columns: ["price", "lifetime", "openSource"],
  end: ["Try it on your own week", "Five minutes, and next week has a plan."],
};
