import type { SettingsSection } from "./types";

/**
 * The settings dialog's sections in nav order (settings polish 2026-11-21): the one source of the dialog's nav and of
 * `⌘K`'s "Settings: …" rows. `account`: in the nav's Account group (else Preferences). `words`: for `⌘K` search, what
 * a section holds that no command runs ("password" finds Settings: Account); its preferences are commands of their own.
 */
export const SETTINGS_SECTIONS: readonly { id: SettingsSection; title: string; account?: true; words?: readonly string[] }[] = [
  { id: "appearance", title: "Appearance", words: ["theme", "dark", "light", "colours", "colors", "font", "mode"] },
  { id: "calendar", title: "Calendar" },
  { id: "calendars", title: "Connected calendars", words: ["google", "google calendar", "events", "connect", "accounts"] },
  { id: "tasks", title: "Tasks" },
  { id: "reminders", title: "Reminders", words: ["notifications", "push", "time zone"] },
  { id: "weather", title: "Weather", words: ["forecast", "temperature", "rain", "celsius", "fahrenheit", "place", "city", "location"] },
  { id: "account", title: "Account", account: true, words: ["email", "password", "sign-in", "sessions", "delete account"] },
  { id: "storage", title: "Storage", account: true, words: ["attachments", "files", "quota"] },
  { id: "import", title: "Import", account: true, words: ["ticktick", "todoist", "microsoft to do", "import", "backup", "csv", "zip", "migrate"] },
  { id: "assistants", title: "AI assistants", account: true, words: ["claude", "chatgpt", "gemini", "ai", "agent", "connect", "mcp"] },
  { id: "plan", title: "Plan", account: true, words: ["billing", "subscription", "cancel", "trial", "pro", "lifetime", "export", "payment"] },
];

/** The sections an account has: Storage only where the server stores attachments, Plan only with billing on (billing spec §5.4). */
export const settingsSections = (attachments: boolean | undefined, billing = false) =>
  SETTINGS_SECTIONS.filter((s) => (attachments || s.id !== "storage") && (billing || s.id !== "plan"));
