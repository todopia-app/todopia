// Which end-to-end specs a change of a source directory runs in `make check`, besides the smoke set (`@smoke`), most
// telling first: scenarios are taken in this order up to the cap. The longest matching key wins. GitHub runs them all.
// select.test.ts fails when a feature directory or a spec is missing here, or a listed spec is gone.
const auth = (/** @type {string[]} */ ...names) => names.map((n) => `e2e-auth/${n}.spec.ts`);
const open = (/** @type {string[]} */ ...names) => names.map((n) => `e2e/${n}.spec.ts`);

const ACCOUNT = auth("auth", "account");
const PLANNER = auth("planner", "lists", "tags", "editor", "subtasks");
const SIDEBAR = auth("dnd", "lists", "add-task", "sidebar-search", "tags", "subtasks", "dnd-nest", "sidebar-scheduled", "hide-completed", "complete-in-place", "selection", "wont-do", "notes");
const CALENDAR = auth("calendar-gestures", "calendar", "calendar-drop", "calendar-keys", "calendar-night", "calendar-settings", "weather", "calendar-touch");
const EDITOR = auth("editor", "schedule", "repeat", "reminders", "attachments", "covers", "title-case", "attachments-store");
const SHELL = auth("navigation", "phone", "sidebar-resize", "focus-ring", "motion", "motto", "touch", "theme", "completion-sound", "menu");
const LANDING = open("landing", "compare", "ai");

/** @type {Record<string, string[]>} */
export const E2E_MAP = {
  "web/src/app": [...auth("reload", "work"), ...SHELL, ...auth("palette", "selection-touch", "funnel-touch")],
  "web/src/app/demo": open("demo"),
  "web/src/app/nav": auth("life", "navigation", "phone"),
  "web/src/landing": LANDING,
  "web/src/landing-chill": open("chill"),
  "web/src/sw": [...open("pwa"), ...auth("reminders")],
  "web/src/lib/features/account": [...auth("account", "import", "themes", "calendar-settings"), ...ACCOUNT],
  "web/src/lib/features/assistants": auth("assistants"),
  "web/src/lib/features/auth": [...open("sign-in"), ...ACCOUNT, ...open("smoke"), ...auth("sites")],
  "web/src/lib/features/billing": auth("billing", "sites"),
  "web/src/lib/features/calendar": [...CALENDAR, ...auth("calendars", "calendar-links", "work")],
  "web/src/lib/features/goals": auth("goals"),
  "web/src/lib/features/life": auth("life"),
  "web/src/lib/features/onboarding": auth("onboarding"),
  "web/src/lib/features/palette": auth("palette", "duplicate", "work"),
  "web/src/lib/features/sidebar": [...SIDEBAR, ...auth("work")],
  "web/src/lib/features/trash": auth("trash", "backlog"),
  "web/src/lib/assistants": auth("assistants"),
  "web/src/lib/auth": ACCOUNT,
  "web/src/lib/billing": auth("billing", "sites"),
  "web/src/lib/blob": auth("attachments", "attachments-store", "covers"),
  "web/src/lib/calendars": auth("calendars", "calendar-links"),
  "web/src/lib/commands": auth("planner", "selection", "multi-select", "duplicate", "palette", "wont-do", "menu"),
  "web/src/lib/core": [...PLANNER, ...open("temporal-polyfill")],
  "web/src/lib/imports": auth("import"),
  "web/src/lib/life": auth("life"),
  "web/src/lib/mascot": auth("mascot"),
  "web/src/lib/model": [...PLANNER, ...auth("calendar", "repeat")],
  "web/src/lib/push": auth("reminders"),
  "web/src/lib/search": auth("sidebar-search", "palette", "archive"),
  "web/src/lib/stats": auth("funnel-touch"),
  "web/src/lib/sync": auth("planner", "archive", "attachments", "auth"),
  "web/src/lib/ui": [...auth("menu", "focus-ring", "themes", "motion", "schedule"), ...open("tooltip", "theme", "fonts")],
  "web/src/lib/weather": auth("weather"),
  "web/src/lib/widgets": [...EDITOR, ...SIDEBAR.slice(0, 2)],
  "web/src/lib/widgets/cover": auth("covers"),
  "web/src/lib/widgets/drag": auth("dnd", "calendar-drop", "dnd-nest"),
  "web/src/lib/widgets/editor": auth("editor", "attachments"),
  "web/src/lib/widgets/schedule": auth("schedule", "repeat", "reminders"),
  // The pages outside src/, and what they load.
  "web/index.html": LANDING,
  "web/ai": open("ai"),
  "web/alternatives": open("compare"),
  "web/chill": open("chill"),
  "web/vs": open("compare"),
  "web/guides": open("compare"),
  "web/help": open("landing"),
  "web/privacy": open("landing"),
  "web/refund": open("landing"),
  "web/terms": open("landing"),
  "web/app": open("smoke", "pwa"),
  "web/public": open("landing", "pwa", "fonts"),
  "server/internal/api": ACCOUNT,
  "server/internal/api/attachmentapi": auth("attachments"),
  "server/internal/api/billingapi": auth("billing"),
  "server/internal/api/calendarapi": auth("calendars", "calendar-links"),
  "server/internal/api/coverapi": auth("covers"),
  "server/internal/api/importapi": auth("import"),
  "server/internal/api/lifeapi": auth("life"),
  "server/internal/api/mcpapi": auth("assistants"),
  "server/internal/api/pushapi": auth("reminders"),
  "server/internal/api/weatherapi": auth("weather"),
  "server/internal/assistants": auth("assistants"),
  "server/internal/billing": auth("billing"),
  "server/internal/calendars": auth("calendars", "calendar-links"),
  "server/internal/growth": auth("funnel-touch"),
  "server/internal/identity": ACCOUNT,
  "server/internal/imports": auth("import"),
  "server/internal/notify": auth("reminders"),
  "server/internal/planner": auth("planner", "lists", "repeat", "trash"),
  "server/internal/sync": auth("planner", "archive", "trash", "goals"),
};
