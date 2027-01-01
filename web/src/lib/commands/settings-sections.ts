import { t, tk } from "../core/i18n";
import type { SettingsSection } from "./types";

/**
 * The settings dialog's sections in nav order (settings polish 2026-11-21): the one source of the dialog's nav and of
 * `⌘K`'s "Settings: …" rows. `account`: in the nav's Account group (else Preferences). `words`: for `⌘K` search, what
 * a section holds that no command runs ("password" finds Settings: Account); its preferences are commands of their own.
 */
export const SETTINGS_SECTIONS: readonly { id: SettingsSection; title: string; account?: true; words?: readonly string[] }[] = [
  { id: "appearance", title: t("Appearance"), words: tk("theme, dark, light, colours, colors, font, mode") },
  { id: "pages", title: t("Pages"), words: tk("side menu, today, name, currency, money, install, phone, home screen") },
  { id: "calendar", title: t("Calendar") },
  { id: "calendars", title: t("Connected calendars"), words: tk("google, google calendar, events, connect, accounts") },
  { id: "tasks", title: t("Tasks") },
  { id: "reminders", title: t("Reminders"), words: tk("notifications, push, time zone") },
  { id: "weather", title: t("Weather"), words: tk("forecast, temperature, rain, celsius, fahrenheit, place, city, location") },
  { id: "account", title: t("Account"), account: true, words: tk("email, password, sign-in, sessions, delete account") },
  { id: "storage", title: t("Storage"), account: true, words: tk("attachments, files, quota") },
  { id: "import", title: t("Import"), account: true, words: tk("ticktick, todoist, microsoft to do, import, backup, csv, zip, migrate") },
  { id: "assistants", title: t("AI assistants"), account: true, words: tk("claude, chatgpt, gemini, ai, agent, connect, mcp") },
  { id: "plan", title: t("Plan"), account: true, words: tk("billing, subscription, cancel, trial, pro, lifetime, export, payment") },
];

/** The sections an account has: Storage only where the server stores attachments, Plan only with billing on (billing spec §5.4). */
export const settingsSections = (attachments: boolean | undefined, billing = false) =>
  SETTINGS_SECTIONS.filter((s) => (attachments || s.id !== "storage") && (billing || s.id !== "plan"));
