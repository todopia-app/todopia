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
 * @typedef {{yearly: string, monthly: string, once?: true, note?: string, src: string[]}} Price an app that costs nothing is `yearly: "Free"` with an empty `monthly`; `once`: one bought once, its price in `yearly`
 * @typedef {{title: string, lead: string, points: (Point & {src: string[]})[], moving: {text: string, ask: string, subject: string}}} News
 * @typedef {{title: string, text: string}} Point
 * @typedef {{title: string, parts: Point[], import?: {button: string, stat?: string}}} Detail what only this page can say: the move from that app, the day after it, or life with each of two
 *
 * `lead`, `detail` and `better` are written as the guides' text is (`guides.mjs`): `{a,b}` cites the sources with these ids, `[label](/path)` links a page of this site.
 * @typedef {{
 *   slug: string, name: string, icon?: string, checked: string, title: string, description: string, // `icon`: its key in app-icons.mjs when that is not the slug
 *   h1: [string, string], lead: string, // who should switch, who should stay, and both prices
 *   scenes: string[], // the live demo's tabs (window.mjs), "plan" first: its picture stands in until the app is there
 *   detail: Detail,
 *   news?: News, // what is happening to their app, in its maker's words, above the table; `moving`: how to bring the tasks, and a letter to us
 *   rows: Row[], better: Point[], planName: string, priceTitle: string, price: Price[],
 *   end: [string, string], card: string, sources: Source[],
 *   line: string, // the app in a few words of its own facts, on the other pages' "More comparisons"
 * }} Competitor
 * @typedef {{
 *   repo: string, cells: Record<string, Cell>,
 *   price: {yearly: string, terms: string, lifetime: string, trial: string}, open: string, // the year pass, paid once (ADR 0088)
 * }} Todopia
 * @typedef {{title: string, description: string, h1: [string, string], lead: string, scenes: string[], picks: Point[], columns: string[], end: [string, string]}} Index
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
 *   pick: {a: Reason[], b: Reason[]}, detail: Detail, priceTitle: string,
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
  // The keys are what a competitor's row names in `ours`; the index's columns name them too.
  cells: {
    price: { text: "$29 a year, paid once; or Lifetime from $49" },
    freePlan: { mark: "no", text: "No. 14 days of everything, no card; then your tasks stay readable and exportable" },
    trial: { mark: "yes", text: "14 days, no card" },
    lifetime: { mark: "yes", text: "Yes, one payment from $49" },
    openSource: { mark: "yes", text: "Yes, AGPL-3.0. Self-hosting is free" },
    timeGrid: { mark: "yes", text: "Yes. Drag a task onto any hour of any day" },
    calendars: { mark: "part", text: "Google Calendar, iCloud, and Outlook by its link. Events show beside your tasks, read-only" },
    offline: { mark: "yes", text: "Yes. Your plan lives on your device too" },
    apps: { mark: "part", text: "Web, on any computer or phone. Android and iOS apps are on the way" },
    closing: { mark: "yes", text: "Yes. The code is open: host it yourself, whatever happens to us" },
    sharing: { mark: "no", text: "No. todopia is for one person" },
    typedDates: { mark: "no", text: "No. You pick the date, or drag the task to it" },
    booking: { mark: "no", text: "No" },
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
    checked: "2026-12-23",
    title: "TickTick alternative: open source, paid once | todopia",
    description:
      "What moving from TickTick to todopia brings over, what stays behind, what each costs, and when to keep TickTick. From TickTick's own pages, with sources.",
    h1: ["The open-source", "TickTick alternative"],
    lead: "Switch if you plan on the calendar more than in the list. A year of todopia is one payment of $29, while TickTick Premium is $49.99 every year.{upgrade} Stay with TickTick if you live in its phone apps or its habit tracker, or if the free plan already does what you need.",
    scenes: ["plan", "ticktick", "goals", "covers", "shortcuts"],
    rows: [
      { label: "Price", ours: "price", them: { text: "Premium: $49.99 a year, or $4.99 a month in the App Store", src: ["upgrade", "appstore"] } },
      { label: "Free plan", ours: "freePlan", them: { mark: "yes", text: "Free: 9 lists of 99 tasks, 2 reminders a task; the full calendar views are Premium", src: ["upgrade", "appstore"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Yearly, or monthly in the app stores", src: ["upgrade", "appstore"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No source code published", unsourced: "No official repository: GitHub search finds only third-party API clients; TickTick's own pages never mention open source (2026-12-23)." } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "part", text: "Yes, in the calendar views of Premium", src: ["weekview", "upgrade"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google Calendar, two-way; subscribed calendars on Premium", src: ["gcal", "appstore"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, Linux, iPhone, iPad, Android, Apple Watch, Wear OS", src: ["download", "appstore"] } },
      { label: "Themes", ours: "themes", them: { mark: "yes", text: "40+ themes; the full set on Premium", src: ["features", "upgrade"] } },
      { label: "Keyboard command menu", ours: "keyboard", them: { mark: "part", text: "⌘K on the web and Windows; not in the Mac app", src: ["shortcuts"] } },
    ],
    detail: {
      title: "Moving from TickTick",
      parts: [
        {
          title: "How the move works",
          text: "In TickTick on the web, open Settings, then Backup, and generate a backup. You drop that one file into todopia and see what it found before anything is written. If you don't like the result, one click undoes the import. Nothing changes in TickTick either way.",
        },
        {
          title: "What comes over",
          text: "Folders and lists keep their nesting. Tasks arrive with their notes, tags, subtasks, priorities, dates, reminders and repeats, and checklist items become subtasks. The tasks you finished come too, so your history isn't lost.",
        },
        {
          title: "What stays behind",
          text: "Habits, Pomodoro records and kanban columns have no place in todopia. Pictures and files aren't in TickTick's backup at all, so each one leaves a line with its name in the task, and you can fetch it before you close the account. A repeat on hand-picked dates keeps the date and loses the repeat. The report after the import lists every task this happened to.",
        },
        {
          title: "What changes in your day",
          text: "In TickTick the calendar is one view among several.{features} todopia opens on your week with the lists beside it, and planning means dragging tasks onto hours. Two things will feel missing at first. TickTick understands a date you type into a task,{smart} and todopia doesn't. TickTick also has a month and a year view,{features} while todopia shows a day, a week or a few days at a time.",
        },
      ],
      import: { button: "Import from TickTick", stat: "4,577 tasks in 1.5 seconds." },
    },
    better: [
      { title: "You use more than the tasks", text: "Habits, a Pomodoro timer and an Eisenhower matrix are all built into TickTick.{features} todopia has none of the three." },
      { title: "You plan on your phone", text: "TickTick has native apps for phones, computers and watches.{download,appstore} On a phone, todopia runs in the browser for now." },
      { title: "You share lists", text: "Two people can share a TickTick list for free, and up to 29 on Premium.{upgrade} todopia is for one person." },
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
      { id: "smart", label: "Smart Recognition", url: "https://help.ticktick.com/articles/7081924556310446080" },
    ],
  },
  {
    slug: "todoist",
    name: "Todoist",
    checked: "2026-12-23",
    title: "Todoist alternative with a calendar, open source | todopia",
    description:
      "What moving from Todoist to todopia brings over, what its files leave out, what each costs a year, and when to stay with Todoist. From Todoist's own pages.",
    h1: ["The open-source", "Todoist alternative"],
    lead: "Switch if you want every task to have its hour on a calendar. A year of todopia is one payment of $29, and Todoist keeps its calendar layout for Pro, at $60 a year.{pricing} Stay with Todoist if you share projects with other people, or if typing “every Monday at 9” is how you add tasks.",
    scenes: ["plan", "todoist", "goals", "covers", "shortcuts"],
    rows: [
      { label: "Price", ours: "price", them: { text: "Pro: $60 a year, or $7 a month", src: ["pricing"] } },
      { label: "Free plan", ours: "freePlan", them: { mark: "yes", text: "Beginner, free: 5 personal projects, no calendar layout", src: ["pricing"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Monthly or yearly only", src: ["pricing", "faq"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Doist has no public repositories", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "part", text: "Yes, on Pro and Business only", src: ["today"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google and Outlook, on every plan; events are read-only in Todoist", src: ["gcal"] } },
      { label: "Works offline", ours: "offline", them: { mark: "yes", text: "Yes", src: ["offline"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, Linux, iPhone, iPad, Android, Apple Watch, Wear OS", src: ["downloads"] } },
      { label: "Dates in plain words", ours: "typedDates", them: { mark: "yes", text: "Yes. Quick Add reads “every Monday” as you type", src: ["recurring"] } },
      { label: "Themes", ours: "themes", them: { mark: "yes", text: "7 themes, light and dark, free", src: ["themes"] } },
    ],
    detail: {
      title: "Moving from Todoist",
      parts: [
        {
          title: "How the move works",
          text: "On a paid plan, open Settings and then Backups in Todoist on the web, and download the latest one.{backup} The free plan has no backups, so there you export each project as a CSV file{csv} and drop them into todopia together. You see a preview before anything is written, and one click undoes the import.",
        },
        {
          title: "What comes over",
          text: "Projects become lists, and their sections become lists inside them. Tasks keep their sub-tasks, labels, priorities, descriptions and dates. Comments move to the end of the task's description.",
        },
        {
          title: "What Todoist's files leave out",
          text: "Completed tasks aren't in them,{csv,backup} so your history stays in Todoist. The start of a repeating date isn't either.{csv} A repeat like “every Friday” still comes over whole, but “every 2 weeks” arrives as a line of text in the task for you to set again. Reminders and attached files stay in Todoist too. The import report names every task this touches.",
        },
        {
          title: "What changes in your day",
          text: "Todoist's Today view is a list, which Pro can show as a calendar.{today} In todopia the week is always open and your lists stand beside it, so you see at once which tasks have no time yet. You will miss Quick Add, because todopia doesn't read dates from what you type. Todoist can also copy your timed tasks into Google or Outlook Calendar,{gcal} while todopia only reads your calendars.",
        },
      ],
      import: { button: "Import from Todoist" },
    },
    better: [
      { title: "You work with other people", text: "Even the free plan has five team projects, and Business raises that to 500.{pricing} todopia is for one person." },
      { title: "You add tasks by typing", text: "Write “every Monday” in the task's name and Todoist sets the repeat.{recurring} In todopia you choose it from a menu." },
      { title: "You need it on every device", text: "Todoist has native apps for computers and phones, for Apple Watch and for Wear OS.{downloads} todopia runs in the browser until its phone apps are out." },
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
      { id: "backup", label: "Download or restore backups", url: "https://www.todoist.com/help/account-and-billing/security/download-or-restore-backups-in-todoist-ywaJeQbN" },
      { id: "recurring", label: "Introduction to recurring dates", url: "https://www.todoist.com/help/todoist/features/introduction-to-recurring-dates-YUYVJJAV" },
      { id: "themes", label: "Change color themes", url: "https://www.todoist.com/help/articles/change-color-themes-zD0N5K" },
    ],
  },
  {
    slug: "microsoft-to-do",
    name: "Microsoft To Do",
    checked: "2026-12-23",
    title: "Microsoft To Do alternative with a calendar | todopia",
    description:
      "The Microsoft To Do apps retire on June 30, 2027. What Microsoft says happens to your lists, how to move today, and when todopia is the wrong choice.",
    h1: ["The open-source", "Microsoft To Do alternative"],
    lead: "The To Do apps retire on June 30, 2027, and Microsoft tells people with a personal account to choose another app.{retire} todopia fits if you want your tasks on a calendar and will pay $29 for a year. If you need something free, or a shopping list the whole family shares, another app will suit you better.",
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
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No source code published", unsourced: "No repository: a GitHub search of Microsoft's organization for To Do finds none; its own pages never mention open source (2026-12-23)." } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "part", text: "In Outlook: drag a task from My Day, and it makes a calendar event", src: ["drag"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Outlook's, with My Day open beside it", src: ["outlook"] } },
      { label: "Works offline", ours: "offline", them: { mark: "part", text: "The desktop apps. Planner's web and Teams versions have no equivalent", src: ["retire"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, iPhone, iPad, Android, Apple Watch, until they retire", src: ["play", "appstore"] } },
      { label: "Shared lists", ours: "sharing", them: { mark: "yes", text: "Yes, by an invitation link", src: ["share"] } },
      { label: "Keyboard shortcuts", ours: "keyboard", them: { mark: "part", text: "Eight, on Windows", src: ["shortcuts"] } },
      { label: "Themes", ours: "themes", them: { mark: "yes", text: "A theme color or background for each list, and dark mode", src: ["appstore"] } },
    ],
    detail: {
      title: "If you want to move now",
      parts: [
        {
          title: "Is there a way around the missing import?",
          text: "There is a detour through Todoist. It has its own importer for To Do, which works on the free plan and copies your tasks with their notes, steps and due dates.{todoistimport} From there you can export each project as a CSV file,{todoistcsv} and todopia reads those. The importer brings completed tasks too, but Todoist leaves them out of the export.{todoistimport,todoistcsv} Some repeats have to be set again. We haven't tried this with a real To Do account, so start with one list.",
        },
        {
          title: "When starting clean is quicker",
          text: "If you have twenty open tasks, typing them into todopia takes less time than any import. Your old lists stay readable in To Do until its apps retire, so you can go back and look something up.",
        },
        {
          title: "What replaces My Day",
          text: "My Day empties itself every night, and in the morning you fill it again from your lists.{myday} In todopia you put the task on a day once, tomorrow or next Thursday, and it stays there. If you don't get to it, it doesn't move by itself. You drag it to another day.",
        },
      ],
    },
    better: [
      { title: "You want to pay nothing", text: "To Do is free until its apps retire.{play} After that, our list of [planners without a subscription](/guides/planner-apps-without-subscription) has several free ones." },
      { title: "You share your lists", text: "To Do shares a list by a link, so a whole family can keep one shopping list.{share} todopia is for one person." },
      { title: "You use it for work", text: "On work and school accounts, Planner is where Microsoft wants your tasks to go.{retire} It may be all you need." },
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
      { id: "myday", label: "My Day and suggestions", url: "https://support.microsoft.com/en-us/todo/my-day-and-suggestions" },
      { id: "todoistimport", label: "Todoist: import your tasks from Microsoft To Do", url: "https://www.todoist.com/help/todoist/get-started/import-your-tasks-from-microsoft-to-do-to-todoist-X3sj3sRcO" },
      { id: "todoistcsv", label: "Todoist: import or export a project as a CSV file", url: "https://www.todoist.com/help/account-and-billing/security/import-or-export-a-project-as-a-csv-file-in-todoist-YC8YvN" },
      { id: "shortcuts", label: "Using keyboard shortcuts in Microsoft To Do", url: "https://support.microsoft.com/en-us/todo/using-keyboard-shortcuts-in-microsoft-to-do" },
    ],
  },
  {
    slug: "sunsama",
    name: "Sunsama",
    checked: "2026-12-23",
    title: "Sunsama alternative for $29 a year, open source | todopia",
    description:
      "Sunsama costs $204 a year, todopia $29. What you lose without its rituals and integrations, what happens to unfinished tasks, and who should stay.",
    h1: ["The open-source", "Sunsama alternative"],
    lead: "Switch if the calendar is the part of Sunsama you use. todopia does that part for $29 a year against $204,{pricing} and it works offline. Stay with Sunsama if your tasks arrive from Asana, Jira or your inbox, or if being led through the plan each morning is what keeps you doing it.",
    scenes: ["plan", "google", "goals", "tasks"],
    rows: [
      { label: "Price", ours: "price", them: { text: "$204 a year, or $22 a month", src: ["pricing"] } },
      { label: "Free trial", ours: "trial", them: { mark: "yes", text: "14 days, no card", src: ["pricing"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No lifetime deals", src: ["pricing"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories are libraries", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "yes", text: "Yes. Timeboxing creates an event on your calendar", src: ["calendar"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook, iCloud and CalDAV; edits write back", src: ["calendar"] } },
      { label: "Works offline", ours: "offline", them: { mark: "no", text: "No. Offline mode has been a request on its roadmap since 2020", src: ["offline"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Mac, Windows, Linux, iOS, Android", src: ["desktop", "mobile"] } },
      { label: "Keyboard command menu", ours: "keyboard", them: { mark: "yes", text: "Yes. ⌘K finds almost anything the app can do", src: ["palette"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["settings"] } },
    ],
    detail: {
      title: "Moving from Sunsama",
      parts: [
        {
          title: "Can I bring my tasks?",
          text: "Not with an importer. Sunsama lets you export your data from its account settings,{faq} but todopia doesn't read that file, so your open tasks have to be copied by hand. Whatever Sunsama pulled in from another tool is still in that tool. If that was Todoist, todopia can [import it directly](/vs/todoist).",
        },
        {
          title: "What the morning looks like",
          text: "New Sunsama workspaces start with a planning agent, still in beta, which reads your tools and your calendar and drafts the day for you to change.{daily} todopia drafts nothing by itself. You look at the week and drag onto it what matters. If you'd like a draft, you can [connect Claude or ChatGPT](/ai) and ask for one.",
        },
        {
          title: "What happens to unfinished tasks",
          text: "Sunsama rolls them over to the next day at midnight.{rollover} In todopia a task stays on the day you gave it until you move it. That is one more thing to do in the evening. In return, last week still shows what you had planned.",
        },
        {
          title: "What your colleagues will see",
          text: "When you timebox a task in Sunsama, it becomes an event on the calendar you choose, which can be your work one.{calendar} todopia only reads your calendars. You see your meetings beside your tasks, but nobody else sees that Tuesday afternoon is taken.",
        },
      ],
    },
    better: [
      { title: "Your tasks live in other tools", text: "Sunsama brings in tasks from Asana, Jira, Linear, Notion, Todoist, Gmail, Slack and others.{integrations} todopia has only the tasks you put into it." },
      { title: "You need someone to say stop", text: "Set how many hours a day can hold, and Sunsama warns you when the plan goes over.{settings} todopia lets you fill the day as full as you like." },
      { title: "You want an app on your phone", text: "Sunsama has one for iOS and one for Android.{mobile} todopia runs in the phone's browser for now." },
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
      { id: "faq", label: "Sunsama FAQ", url: "https://help.sunsama.com/docs/faq/faq" },
      { id: "daily", label: "Daily planning", url: "https://help.sunsama.com/docs/usage-guides/daily-planning" },
      { id: "rollover", label: "Task rollover", url: "https://help.sunsama.com/docs/getting-started/basics/task-rollover-and-recurring-tasks-the-basics" },
      { id: "palette", label: "Command palette", url: "https://help.sunsama.com/docs/usage-guides/keyboard-driven-actions/command-palette" },
      { id: "settings", label: "User settings", url: "https://help.sunsama.com/docs/user-settings" },
    ],
  },
  {
    slug: "akiflow",
    name: "Akiflow",
    checked: "2026-12-23",
    title: "Akiflow alternative for $29 a year, open source | todopia",
    description:
      "Akiflow costs $228 a year and asks for a card to try it. todopia is $29 a year. What changes for a keyboard user, what you lose, and who should stay.",
    h1: ["The open-source", "Akiflow alternative"],
    lead: "Switch if you want the keyboard and the calendar without paying $228 a year.{pricing} todopia is $29, and you can try it for 14 days without a card. Stay with Akiflow if you spend the day in meetings, because it edits your Google, Outlook and iCloud events{gcal,outlook,icloud} and todopia only shows them.",
    scenes: ["plan", "shortcuts", "google", "tasks"],
    rows: [
      { label: "Price", ours: "price", them: { text: "$228 a year, or $34 a month", src: ["pricing"] } },
      { label: "Free trial", ours: "trial", them: { mark: "part", text: "7 days, card required", src: ["pricing"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Monthly or yearly", src: ["pricing"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories are libraries", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "yes", text: "Yes. Drag tasks and events around the calendar", src: ["features"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook and iCloud, two-way", src: ["gcal", "outlook", "icloud"] } },
      { label: "Works offline", ours: "offline", them: { mark: "yes", text: "Yes, desktop and mobile", src: ["desktop", "phone"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Mac, Windows, iOS, Android, Apple Watch", src: ["download", "features"] } },
      { label: "Keyboard command bar", ours: "keyboard", them: { mark: "yes", text: "Yes, with a global shortcut", src: ["commandbar"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["commandbar"] } },
    ],
    detail: {
      title: "Moving from Akiflow",
      parts: [
        {
          title: "Can I bring my tasks?",
          text: "Not with an importer. Akiflow fills its Inbox from tools such as Todoist, Notion and Gmail,{integrations} so what came from there is still there. Tasks you typed into Akiflow itself have to be copied by hand. The 14 days of the trial are enough to run both side by side for a week or two.",
        },
        {
          title: "What your fingers have to relearn",
          text: "⌘K opens the command menu in both.{commandbar} Inside todopia most things are one key, such as C for a new task and D, W or M for a day, a week or a few days. What you lose is Akiflow's global shortcut, which opens its command bar from any other program.{commandbar} todopia lives in the browser and can't do that.",
        },
        {
          title: "What happens to the Inbox",
          text: "In Akiflow the day starts with it. Everything from your connected tools lands there, and you decide what to do today.{habits} todopia has an Inbox as well, but only what you write goes into it. It is quieter, and a Slack message won't turn into a task unless you type it.",
        },
        {
          title: "What happens to a day that went wrong",
          text: "Akiflow keeps unfinished tasks in Today, marked overdue, until you reschedule them,{habits} and can push the rest of the afternoon along when one task runs long.{optimizer} In todopia you select the tasks and drag them, several at once if you like.",
        },
      ],
    },
    better: [
      { title: "Your tasks arrive from everywhere", text: "Gmail, Slack, Notion, Asana, Jira, Linear and more feed one Inbox.{integrations} todopia connects to none of them." },
      { title: "People book time with you", text: "Akiflow can share your free hours as a booking link.{features} todopia has nothing like it." },
      { title: "You want real desktop apps", text: "Akiflow has them for Mac and Windows, and they work offline.{download,desktop} It is on phones and Apple Watch too.{features}" },
    ],
    planName: "Akiflow Pro",
    priceTitle: "Under a seventh of Akiflow's price",
    price: [{ yearly: "$228", monthly: "or $34 a month", note: "No free plan. 7-day trial, card required. Students and researchers get 40% off the year.", src: ["pricing"] }],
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
      { id: "icloud", label: "iCloud Calendar integration", url: "https://product.akiflow.com/en/help/articles/1050432-icloud-calendar" },
      { id: "phone", label: "Mobile app", url: "https://product.akiflow.com/en/help/articles/3431876-mobile-app" },
      { id: "integrations", label: "Akiflow integrations", url: "https://akiflow.com/integrations" },
      { id: "habits", label: "Akiflow's guide for people coming from Sunsama", url: "https://product.akiflow.com/en/help/articles/5586271-switching-from-sunsama-to-akiflow" },
      { id: "optimizer", label: "Schedule Optimizer", url: "https://product.akiflow.com/en/help/articles/3161671-schedule-optimizer" },
      { id: "commandbar", label: "Command bar", url: "https://product.akiflow.com/en/help/articles/6483573-command-bar" },
    ],
  },
  {
    slug: "motion",
    name: "Motion",
    checked: "2026-12-23",
    title: "Motion alternative without the AI scheduling | todopia",
    description:
      "Motion's AI places your tasks for $348 a year. In todopia you place them yourself, for $29. What that changes, how to move, and who should stay with Motion.",
    h1: ["The open-source", "Motion alternative"],
    lead: "Switch if you keep overruling Motion's AI. In todopia a task stays where you put it, and a year costs $29 instead of $348.{pricing} Stay with Motion if you want a schedule that rebuilds itself around your deadlines, or if your team works from it.",
    scenes: ["plan", "goals", "google", "shortcuts"],
    rows: [
      { label: "Price for one person", ours: "price", them: { text: "Pro AI: $348 a year, or $49 a month. The App Store lists $294.99 a year", src: ["pricing", "store"] } },
      { label: "Free trial", ours: "trial", them: { mark: "part", text: "7 days, card required", src: ["store", "account"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. A subscription is required", src: ["pricing", "store"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories hold built releases", src: ["github"] } },
      { label: "Who places tasks", ours: "ai", them: { text: "Its AI, in “the best possible time slots”; you can drag too", src: ["autoschedule", "reference"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook and iCloud; events sync both ways", src: ["calendars", "reference"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Mac, Windows; iOS and Android as companions", src: ["download", "store"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["display"] } },
      { label: "Refunds", ours: { mark: "yes", text: "30 days, no questions" }, them: { mark: "no", text: "“Purchases are non-refundable”", src: ["cancel"] } },
    ],
    detail: {
      title: "Moving from Motion",
      parts: [
        {
          title: "What changes in your day",
          text: "Motion fills your calendar for you, and fills it again when a meeting moves.{autoschedule} In todopia you do that by hand. What you gain is a week that looks the same after lunch as it did in the morning. What you lose is the safety net. If you have more work than hours and most of it has a deadline, todopia won't work out the order for you.",
        },
        {
          title: "Can I still get help from AI?",
          text: "Yes, when you ask for it. You can connect Claude, ChatGPT or Gemini and write something like “move everything I didn't finish today to Friday”. Every change it makes is listed in Settings, and you can undo it for 30 days. [Here is how to connect one](/ai).",
        },
        {
          title: "Can I bring my tasks?",
          text: "There is no importer for Motion, so open tasks are copied by hand. It helps that Motion shows the tasks it has scheduled in your Google Calendar.{reference} Connect that calendar to todopia and the old plan appears beside the new one while you move.",
        },
        {
          title: "Before you cancel",
          text: "Motion's help page says purchases are non-refundable.{cancel} If you pay by the year, look up the renewal date first and move in the last month.",
        },
      ],
    },
    better: [
      { title: "You want the AI to decide", text: "Motion orders your tasks by priority and deadline and finds the time for each.{autoschedule} That is its whole idea, and todopia doesn't do it." },
      { title: "You plan for a team", text: "Motion has shared projects, and its Business plan adds capacity planning, Gantt charts and time tracking.{pricing} todopia is for one person." },
      { title: "You want your meetings handled", text: "Booking links and an AI notetaker are part of Motion.{pricing} todopia only shows your meetings." },
    ],
    planName: "Motion Pro AI",
    priceTitle: "Less than a seventh of Motion's price",
    price: [{ yearly: "$348", monthly: "or $49 a month", note: "For one person, from Motion's site. The US App Store lists $294.99 a year or $44.99 a month.", src: ["pricing", "store"] }],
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
    checked: "2026-12-23",
    title: "Morgen alternative: open source, paid once | todopia",
    description:
      "Morgen is $180 a year and manages every calendar you have. todopia is $29 and puts your tasks on one week. What changes, and who should stay with Morgen.",
    h1: ["The open-source", "Morgen alternative"],
    lead: "Switch if you have a calendar or two and mainly want your tasks on them. todopia is $29 for a year, and Morgen is $180, or $144 if you join during its New Year offer.{pricing} Stay with Morgen if you juggle work and private calendars, because it edits them and keeps them in step, and todopia only shows them.",
    scenes: ["plan", "google", "weather", "covers"],
    rows: [
      { label: "Price", ours: "price", them: { text: "$180 a year, or $30 a month. New Year offer, 24 December to 14 February: $144 a year", src: ["pricing"] } },
      { label: "Free trial", ours: "trial", them: { mark: "yes", text: "14 days, no card", src: ["pricing", "faq"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "no", text: "No. Monthly or yearly", src: ["pricing"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its public repositories are libraries and SDKs", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "yes", text: "Yes. Pull a task from the panel into your calendar", src: ["faq"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Google, Outlook, iCloud, Fastmail and CalDAV", src: ["integrations"] } },
      { label: "Works offline", ours: "offline", them: { mark: "part", text: "The desktop app, with offline support", src: ["gcal"] } },
      { label: "Apps", ours: "apps", them: { mark: "yes", text: "Web, Windows, Mac, Linux, iOS, Android", src: ["faq"] } },
      { label: "Booking links", ours: "booking", them: { mark: "yes", text: "Yes, on your real availability", src: ["pricing"] } },
      { label: "Themes", ours: "themes", them: { mark: "part", text: "Light and dark", src: ["shortcuts"] } },
    ],
    detail: {
      title: "Moving from Morgen",
      parts: [
        {
          title: "What changes in your day",
          text: "Morgen starts from the calendar, and you pull tasks into it from a panel at the side.{faq} Often those tasks live in Notion, ClickUp, Linear or Todoist.{integrations} todopia looks similar, but the lists beside the week are its own. If you like keeping your tasks in Notion, moving means giving that up.",
        },
        {
          title: "What happens to my calendars?",
          text: "They stay where they are. You connect Google or iCloud, or paste Outlook's link, and your events show up in the week. You can't edit an event from todopia. It also won't copy busy time from your private calendar to your work one, which Morgen does for you.{pricing}",
        },
        {
          title: "Can I bring my tasks?",
          text: "There is no importer for tasks you keep in Morgen itself, so those are copied by hand. If Morgen shows you tasks from Todoist, you can bring them [straight from Todoist](/vs/todoist).",
        },
        {
          title: "If you have just paid for Morgen",
          text: "It refunds the full amount within 30 days of signing up.{pricing} Neither trial needs a card,{pricing} so you can also put the two side by side for two weeks before paying anybody.",
        },
      ],
    },
    better: [
      { title: "You have many calendars", text: "Google, Outlook, iCloud, Fastmail and other CalDAV calendars sit in one view, and you can edit them there.{integrations,faq}" },
      { title: "People book time with you", text: "Morgen's booking links read your real availability.{pricing} todopia has none." },
      { title: "You want a plan suggested", text: "Morgen's Planner fits tasks around your meetings and plans again when the day changes.{pricing} In todopia you do the fitting." },
    ],
    planName: "Morgen Pro",
    priceTitle: "Under a quarter of Morgen's price",
    price: [{ yearly: "$180", monthly: "or $30 a month", note: "Join between 24 December and 14 February and you pay $144 a year for as long as you stay.", src: ["pricing"] }],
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
  {
    slug: "things-3",
    name: "Things 3",
    icon: "things",
    checked: "2026-12-23",
    title: "Things 3 alternative for Windows and the web | todopia",
    description:
      "Things 3 is bought once and runs only on Apple devices. todopia runs in any browser and puts tasks on an hourly calendar. What moving takes, and who should not.",
    h1: ["The open-source", "Things 3 alternative"],
    lead: "Look at todopia if you need your tasks on Windows, Linux or Android, or if you want them on an hourly calendar. Things does neither.{buying,features} If everything you own is made by Apple and you think in lists, buy Things. It is $49.99 once on the Mac,{mac} and todopia is $29 for a year or from $49 for life.",
    scenes: ["plan", "google", "tasks", "goals"],
    detail: {
      title: "Moving from Things",
      parts: [
        {
          title: "Can I bring my to-dos?",
          text: "There is no importer for Things. Its own support page offers a database file, printing to PDF, and scripts you write yourself,{export} and todopia reads none of these. If you have years of projects in Things, that is a good reason to stay. If you have a few dozen open to-dos, copy the projects you are working on now. The app stays yours, so the logbook isn't going anywhere.",
        },
        {
          title: "Where Areas, Someday and This Evening go",
          text: "An area becomes a list, and its projects become lists inside it. Someday becomes the Backlog, which stays out of sight until you open it. Today is simply today's column in the week, and This Evening is the part of it after six.",
        },
        {
          title: "What you will notice first",
          text: "A to-do in Things has a day, a deadline and perhaps a reminder.{features} On todopia's calendar it also has a length. You find out on Monday morning that six hours of work won't fit between two meetings, where a list would have let you find out at five.",
        },
        {
          title: "What each costs over the years",
          text: "Things is sold separately for each device, so a Mac, an iPad and an iPhone come to $79.97.{mac,ipad,iphone} You pay that once. Three separate years of todopia come to $87 on any number of devices. Lifetime starts at $49 and is paid once as well.",
        },
      ],
    },
    rows: [
      { label: "Price", ours: "price", them: { text: "Bought once for each device: $49.99 on Mac, $19.99 on iPad, $9.99 on iPhone with Apple Watch", src: ["mac", "ipad", "iphone"] } },
      { label: "Free trial", ours: "trial", them: { mark: "yes", text: "15 days", src: ["buying"] } },
      { label: "Lifetime option", ours: "lifetime", them: { mark: "yes", text: "Yes. It is only sold that way", src: ["buying"] } },
      { label: "Open source", ours: "openSource", them: { mark: "no", text: "No. Its one public repository is a helper library", src: ["github"] } },
      { label: "Tasks on an hourly calendar", ours: "timeGrid", them: { mark: "no", text: "No. Today and Upcoming are lists of to-dos by day", src: ["features"] } },
      { label: "Your calendar beside tasks", ours: "calendars", them: { mark: "yes", text: "Yes. Your events stand above the day's to-dos", src: ["features"] } },
      { label: "Works offline", ours: "offline", them: { mark: "yes", text: "Yes. Each device keeps everything", src: ["cloud"] } },
      { label: "Apps", ours: "apps", them: { mark: "part", text: "Mac, iPhone, iPad, Apple Watch, Vision Pro. No Windows, Android or web", src: ["buying"] } },
      { label: "Dates in plain words", ours: "typedDates", them: { mark: "yes", text: "Yes. It understands “Wed 8pm”", src: ["features"] } },
      { label: "Shared lists", ours: "sharing", them: { mark: "no", text: "No", src: ["buying"] } },
    ],
    better: [
      { title: "You only use Apple devices", text: "Things is made for them, with widgets, Siri, Shortcuts and a Watch app.{iphone} todopia is a web app and feels like one next to it." },
      { title: "You don't want to plan by the hour", text: "A calm list for today is enough for many people, and few apps do it as well. An hourly calendar would only be more to keep up." },
      { title: "You want to pay once and be done", text: "A Things purchase doesn't run out.{buying} When a year of todopia ends you can read and export your tasks, but to edit them you pay again, unless you chose Lifetime." },
    ],
    planName: "Things 3 for Mac",
    priceTitle: "Both are paid once",
    price: [{ yearly: "$49.99", monthly: "", once: true, note: "iPad is $19.99 more, and iPhone with Apple Watch $9.99.", src: ["mac", "ipad", "iphone"] }],
    end: ["See your list as a week", "Try it beside Things for 14 days."],
    card: "Things 3 is a beautiful list for Apple devices, bought once. todopia runs in any browser and gives each task its hour.",
    line: "$49.99 once on the Mac. Apple devices only.",
    sources: [
      { id: "buying", label: "Getting Things: prices, platforms, sharing", url: "https://culturedcode.com/things/support/articles/2803552/" },
      { id: "features", label: "Things features", url: "https://culturedcode.com/things/features/" },
      { id: "mac", label: "Things 3 for Mac on the App Store (US)", url: "https://apps.apple.com/us/app/things-3/id904280696" },
      { id: "ipad", label: "Things 3 for iPad on the App Store (US)", url: "https://apps.apple.com/us/app/things-3-for-ipad/id904244226" },
      { id: "iphone", label: "Things 3 for iPhone on the App Store (US)", url: "https://apps.apple.com/us/app/things-3/id904237743" },
      { id: "export", label: "Exporting your data", url: "https://culturedcode.com/things/support/articles/2982272/" },
      { id: "cloud", label: "Things Cloud", url: "https://culturedcode.com/things/cloud/" },
      { id: "github", label: "Cultured Code on GitHub", url: "https://github.com/culturedcode" },
    ],
  },
];

/** @type {HeadToHead[]} */
export const HEAD_TO_HEAD = [
  {
    slug: "ticktick-vs-todoist",
    a: "ticktick",
    b: "todoist",
    checked: "2026-12-23",
    title: "TickTick vs Todoist: verdict, prices and an alternative",
    description:
      "TickTick gives one person more for less; Todoist is better with other people. Prices, free plans and calendars side by side, from both apps' own pages.",
    h1: ["TickTick vs Todoist", "Which one fits you?"],
    lead: "If you plan alone, TickTick gives you more for less. Premium is $49.99 a year with habits and a timer built in,{ticktick.upgrade,ticktick.features} and Todoist Pro is $60.{todoist.pricing} Todoist is the better choice when other people share the work, or when you add most tasks by typing.",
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
        b: { mark: "yes", text: "5 people in a personal project, and a team with 5 shared projects, on every plan; 500 team projects on Business", src: ["todoist.pricing"] },
      },
      {
        label: "Dates in plain words",
        a: { mark: "yes", text: "Yes. Smart Recognition reads dates and times as you type", src: ["ticktick.smart"] },
        b: { mark: "yes", text: "Yes. Quick Add reads dates and repeats, like “every Monday”", src: ["todoist.recurring"] },
      },
      "apps",
      "themes",
      "lifetime",
      "openSource",
    ],
    pick: {
      a: [
        { text: "You want habits, a Pomodoro timer and an Eisenhower matrix in the same app as your tasks.", src: ["ticktick.features"] },
        { text: "You'd rather pay less. Premium is $49.99 a year and Todoist Pro is $60.", src: ["ticktick.upgrade", "todoist.pricing"] },
        { text: "You want to stay on a free plan. TickTick's has 9 lists of 99 tasks, and Todoist's has 5 personal projects.", src: ["ticktick.upgrade", "todoist.pricing"] },
      ],
      b: [
        { text: "You plan with other people. Every plan includes a team with 5 shared projects, and Business raises that to 500.", src: ["todoist.pricing"] },
        { text: "You want tasks and projects only, without habits or timers.", src: ["todoist.pricing", "features"] },
        { text: "You often work without a connection. Todoist documents offline use, and we found nothing about it on TickTick's pages.", src: ["todoist.offline"] },
      ],
    },
    detail: {
      title: "What the table doesn't show",
      parts: [
        {
          title: "Which one has the better calendar?",
          text: "Both put tasks on an hourly calendar, and both charge for it.{ticktick.upgrade,todoist.today} TickTick has more views, up to a whole year.{ticktick.features} Todoist can also copy your timed tasks into Google or Outlook Calendar,{todoist.gcal} so colleagues see when you are busy, and TickTick does the same with Google Calendar.{ticktick.gcal}",
        },
        {
          title: "What do the free plans leave out?",
          text: "Neither includes the calendar or task durations.{ticktick.upgrade,todoist.pricing} TickTick's free plan has no filters, and Todoist's has three. TickTick allows two reminders on a task.{ticktick.upgrade} Todoist reminds you too, but choosing your own reminder times needs Pro.{todoist.pricing}",
        },
        {
          title: "How hard is it to change your mind later?",
          text: "Todoist gives you each project as a CSV file, without the completed tasks.{todoist.csv} Going into Todoist, a file has to follow its own format and hold no more than 300 tasks,{todoist.csv} so a long TickTick history won't go across as it is. If you are unsure, start on both free plans with one real project in each.",
        },
      ],
    },
    priceTitle: "TickTick costs about $10 a year less",
    ours: {
      title: "Neither? Put your tasks on your calendar",
      lead: "todopia gives every task its hour on your week, on every plan.",
      points: [
        { title: "Every task on your week", text: "Drag a task onto any hour of any day. The calendar isn't an upgrade." },
        { title: "Both can be imported", text: "todopia reads a TickTick backup and Todoist's files. What each import leaves behind is on its own page, linked below." },
        { title: "Paid once", text: "$29 is one payment for a year, and nothing renews. The code is open, so you can also host it yourself for free." },
      ],
      scenes: ["plan", "ticktick", "todoist", "goals", "shortcuts"],
    },
    card: "Choosing between the two? Both side by side from their own pages, with a verdict.",
    line: "Both side by side, with a verdict.",
    sources: [
      { id: "features", label: "Todoist features (help center)", url: "https://www.todoist.com/help/todoist/features" },
      { id: "shared", label: "TickTick shared lists FAQ", url: "https://help.ticktick.com/articles/7055792921664028672" },
    ],
  },
  {
    slug: "sunsama-vs-akiflow",
    a: "sunsama",
    b: "akiflow",
    checked: "2026-12-23",
    title: "Sunsama vs Akiflow: verdict, prices and an alternative",
    description:
      "Sunsama is the calmer one and leads you through the day. Akiflow is faster and works offline. $204 against $228 a year, side by side from their own pages.",
    h1: ["Sunsama vs Akiflow", "Which one fits you?"],
    lead: "Pick Sunsama if you want to be led through the day, and Akiflow if you want to get through it fast from the keyboard. The price hardly decides it, at $204 and $228 a year.{sunsama.pricing,akiflow.pricing} Working offline might, because Akiflow does{akiflow.desktop} and Sunsama doesn't.{sunsama.offline}",
    rows: [
      "price",
      "trial",
      {
        label: "Planning the day",
        a: { mark: "yes", text: "An agent drafts the day and you adjust it (beta), or you plan step by step; then a shutdown", src: ["sunsama.daily", "shutdown"] },
        b: { mark: "yes", text: "Daily and weekly rituals for planning and for shutting down", src: ["rituals"] },
      },
      {
        label: "Unfinished tasks",
        a: { text: "Roll over to the next day at midnight", src: ["sunsama.rollover"] },
        b: { text: "Stay in Today as overdue until you reschedule them", src: ["akiflow.habits"] },
      },
      "timeGrid",
      "calendars",
      {
        label: "Tasks from other tools",
        a: { mark: "yes", text: "Asana, Jira, Linear, Notion, Todoist, Trello, Gmail, Slack and more", src: ["sunsama.integrations"] },
        b: { mark: "yes", text: "Asana, Jira, Linear, Notion, Todoist, Trello, Gmail, Slack and more", src: ["akiflow.integrations"] },
      },
      "keyboard",
      "offline",
      "apps",
      "themes",
      "lifetime",
      "openSource",
    ],
    pick: {
      a: [
        { text: "You overfill your days. Sunsama warns you when the plan goes over the hours you set.", src: ["sunsama.settings"] },
        { text: "You want to try it without a card, for 14 days.", src: ["sunsama.pricing"] },
        { text: "You work on Linux. Sunsama has a desktop app for it, and Akiflow has them for Mac and Windows only.", src: ["sunsama.desktop", "akiflow.download"] },
      ],
      b: [
        { text: "You want to add a task from any program with one shortcut.", src: ["akiflow.commandbar"] },
        { text: "You travel, or your connection drops. Akiflow keeps working and syncs later.", src: ["akiflow.desktop"] },
        { text: "People book meetings with you. Akiflow can share your free hours as a link.", src: ["akiflow.features"] },
      ],
    },
    detail: {
      title: "What the difference feels like",
      parts: [
        {
          title: "In the morning",
          text: "In Sunsama you write what matters today, and its planning agent spends two to four minutes drafting the day from your tools and your calendar.{sunsama.daily} In Akiflow you go through the Inbox yourself, give each task a length and put it on the calendar.{akiflow.habits} One asks you to review a plan and the other to make one.",
        },
        {
          title: "When the day falls apart",
          text: "Sunsama moves whatever you didn't finish to tomorrow without asking.{sunsama.rollover} Akiflow leaves it in Today as overdue, so you have to face it.{akiflow.habits} During the day Akiflow can also push your later tasks along when one of them runs over.{akiflow.optimizer}",
        },
        {
          title: "On a phone",
          text: "Akiflow opens on your calendar, and you can add tasks, events and time slots there.{akiflow.phone} In Sunsama's phone apps you can't drag a task onto the calendar. You can only pin the time it suggests.{timebox} Both makers still expect you to plan on a computer.{sunsama.mobile,akiflow.download}",
        },
        {
          title: "Before you pay",
          text: "Sunsama's trial ends by itself if you do nothing.{billing} Akiflow's needs a card and turns into the plan you picked after 7 days unless you cancel.{akiflow.pricing} By the month the gap between them is wider, $22 against $34.{sunsama.pricing,akiflow.pricing}",
        },
      ],
    },
    priceTitle: "Sunsama costs about $24 a year less",
    ours: {
      title: "Only want the calendar? It can cost $29",
      lead: "todopia puts your tasks on an hourly week beside your meetings. It has no guided planning and pulls nothing in from Slack or Jira, so it replaces only that part of either app.",
      points: [
        { title: "One payment", text: "$29 covers a year and doesn't renew. There is a Lifetime price as well." },
        { title: "Works offline", text: "Your plan is on your device, so it opens on a train and syncs when you are back." },
        { title: "Open source", text: "You can read the code, or run todopia on your own server for free." },
      ],
      scenes: ["plan", "google", "shortcuts", "goals"],
    },
    card: "Two planners for busy workdays at almost the same price. One guides you, the other is built for speed.",
    line: "Guided calm, or keyboard speed.",
    sources: [
      { id: "shutdown", label: "Sunsama: daily shutdown", url: "https://www.sunsama.com/product/shutdown" },
      { id: "timebox", label: "Sunsama: timeboxing", url: "https://help.sunsama.com/docs/usage-guides/timeboxing" },
      { id: "billing", label: "Sunsama: billing overview", url: "https://help.sunsama.com/docs/billing/overview" },
      { id: "rituals", label: "Akiflow: rituals", url: "https://product.akiflow.com/en/help/articles/0805246-rituals" },
    ],
  },
  {
    slug: "todoist-vs-microsoft-to-do",
    a: "todoist",
    b: "microsoft-to-do",
    checked: "2026-12-23",
    title: "Todoist vs Microsoft To Do: verdict and an alternative",
    description:
      "The Microsoft To Do apps retire on June 30, 2027, so Todoist is the safer pick. What its To Do importer copies, what it can't, and what stays free.",
    h1: ["Todoist vs Microsoft To Do", "Which one fits you?"],
    lead: "Pick Todoist, unless you only need a free list for a few more months. The Microsoft To Do apps retire on June 30, 2027.{microsoft-to-do.retire} Todoist has a free plan too, and its importer copies your To Do lists for you.{import}",
    rows: [
      {
        label: "After June 30, 2027",
        a: { mark: "yes", text: "Carries on. Its maker writes that it has “no plans to sell out”", src: ["versus"] },
        b: { mark: "no", text: "The apps are retired. Work accounts have Planner, personal ones need another app", src: ["microsoft-to-do.retire"] },
      },
      "price",
      {
        label: "What is free",
        a: { mark: "part", text: "5 personal projects, sub-tasks, repeats and labels. No calendar layout", src: ["todoist.pricing"] },
        b: { mark: "yes", text: "All of it", src: ["microsoft-to-do.play"] },
      },
      "timeGrid",
      "calendars",
      {
        label: "Sharing",
        a: { mark: "yes", text: "5 people in a personal project, and a team with 5 shared projects, on every plan", src: ["todoist.pricing"] },
        b: { mark: "yes", text: "Any list, by an invitation link", src: ["microsoft-to-do.share"] },
      },
      "offline",
      "apps",
      "themes",
      "openSource",
    ],
    pick: {
      a: [
        { text: "You want to move once. Your lists, notes, steps and due dates come over with its importer.", src: ["import"] },
        { text: "You add tasks by typing. Todoist reads “every Monday” and sets the repeat.", src: ["todoist.recurring"] },
        { text: "You have a personal Microsoft account, which gets no replacement for To Do.", src: ["microsoft-to-do.retire"] },
      ],
      b: [
        { text: "You already use it and it works. The apps run until that day, so you can choose in spring.", src: ["microsoft-to-do.retire"] },
        { text: "You have more than five lists and don't want to pay. That is where Todoist's free plan stops.", src: ["todoist.pricing"] },
        { text: "You use it at work. Your next app is Planner, and To Do tasks stay readable there until the same day.", src: ["microsoft-to-do.retire"] },
      ],
    },
    detail: {
      title: "Moving from To Do to Todoist",
      parts: [
        {
          title: "What the importer copies",
          text: "Each list becomes a project. Tasks keep their due dates, notes and steps, and important ones become priority 1. Completed tasks come too, with their original dates. Your lists in To Do stay as they are.{import}",
        },
        {
          title: "Where it can go wrong",
          text: "Todoist's free plan has room for five personal projects,{todoist.pricing} so with more lists than that you either pick the ones that matter or start a Pro trial. A repeat Todoist can't match becomes a one-time task. A shared list arrives as your own private copy, and the people you share it with have to be invited again. Flagged emails stay in Outlook.{import}",
        },
        {
          title: "What takes the place of My Day",
          text: "My Day starts empty each morning and you choose what goes in.{microsoft-to-do.myday} Todoist's Today view fills itself with whatever is due that day.{todoist.today} If you put off choosing until the morning, that will feel different, and you'll need to give your tasks dates.",
        },
        {
          title: "Do I have to hurry?",
          text: "No. Microsoft says the retirement date by itself doesn't delete your tasks, and it promises an export before then.{microsoft-to-do.retire} It hasn't said what the export will contain. Moving while both apps work is still easier, because you can compare the two.",
        },
      ],
    },
    priceTitle: "To Do is free, and Todoist can be",
    ours: {
      title: "Neither? Put your tasks on your calendar",
      lead: "todopia gives every task an hour on your week. It can't read a To Do account yet, but it does read the files Todoist exports.",
      points: [
        { title: "Made for a week", text: "Your lists stand beside the calendar, and you drag a task onto the hour you'll do it." },
        { title: "Paid once", text: "$29 is one payment for a year, after 14 free days. There is no free plan." },
        { title: "Hard to retire", text: "The code is open source. If we ever stopped, you could keep running it yourself." },
      ],
      scenes: ["plan", "todoist", "tasks", "goals"],
    },
    card: "One of the two is being retired. What Todoist's importer brings over from To Do, and what it can't.",
    line: "One of them retires on June 30, 2027.",
    sources: [
      { id: "import", label: "Todoist: import your tasks from Microsoft To Do", url: "https://www.todoist.com/help/todoist/get-started/import-your-tasks-from-microsoft-to-do-to-todoist-X3sj3sRcO" },
      { id: "versus", label: "Todoist's own comparison with Microsoft To Do", url: "https://www.todoist.com/inspiration/todoist-vs-microsoft-to-do" },
    ],
  },
];

/** @type {Index} */
export const INDEX = {
  title: "Alternatives to TickTick, Todoist, Sunsama and others",
  description:
    "Nine planners side by side, with prices from their makers' own pages, and a plain answer for who should pick which. By the makers of todopia, one of the nine.",
  h1: ["Switching planners?", "See how todopia compares"],
  lead: "We make todopia, which puts your tasks on an hourly calendar. A year of it is one payment of $29. For some people another planner is the better choice, and these pages say when.",
  scenes: ["plan", "goals", "covers", "shortcuts"],
  picks: [
      { title: "You want it free", text: "TickTick's free plan has nine lists and Todoist's has five projects. Here is [TickTick against Todoist](/vs/ticktick-vs-todoist)." },
      { title: "You only use Apple devices", text: "[Things 3](/vs/things-3) is bought once and is hard to beat as a list. It has no hourly calendar." },
      { title: "Your tasks come from work tools", text: "Sunsama and Akiflow collect them from Jira, Slack and email. [They differ](/vs/sunsama-vs-akiflow) in how they plan the day." },
      { title: "You want the plan made for you", text: "[Motion](/vs/motion) places your tasks with AI and moves them when the day changes." },
      { title: "You manage many calendars", text: "[Morgen](/vs/morgen) shows and edits them all in one place, and has booking links." },
      { title: "You use Microsoft To Do", text: "Its apps retire on June 30, 2027. [Todoist can import it](/vs/todoist-vs-microsoft-to-do), and todopia [can't yet](/vs/microsoft-to-do)." },
    ],
  columns: ["price", "lifetime", "openSource"],
  end: ["Try it on your own week", "Five minutes, and next week has a plan."],
};
