import type { UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import { isLangCode, languageName, LANGUAGES, switchLanguage, t, tk, type LangChoice, tc } from "../../core/i18n";
import { site } from "../../core/site";
import { deviceZone, formatWeekdayLong, isZoneName } from "../../core/time";
import { canonical, presets, reminderLabel, type Reminder, type ReminderKind } from "../../model/reminders";
import {
  isAppIconStyle,
  durationLabel,
  isCompletionSoundChoice,
  isDeleteKeyChoice,
  isCursorSizeChoice,
  isMascotLightingChoice,
  isPrivatePage,
  isTemperatureUnitChoice,
  isWeatherChoice,
  isDefaultDuration,
  isTimeFormatChoice,
  isWeekStart,
  preferences,
  setAssistantsSee,
  setCelebrations,
  setDeleteKey,
  setLanguage,
  setTabNavigation,
  setMascot,
  setMascotLighting,
  setMascotSounds,
  setWeeklyReport,
  setTemperatureUnit,
  setWeather,
  setWeatherPlace,
  setCompletionSound,
  setAppIcon,
  setCursorSize,
  setMotto,
  setShowMotto,
  setTheme,
  setThemeMatchSystem,
  setThemePick,
  setDefaultDuration,
  setDefaultReminders,
  setTimeFormat,
  setTimeZone,
  setTitleCase,
  setWeekStart,
  type CompletionSoundChoice,
  type CursorSizeChoice,
  type TimeFormatChoice,
  type PrivatePage,
} from "../../model/settings";
import type { AppIconStyle } from "../../ui/theme-icon";
import { THEMES, themeById, type ThemeScheme } from "../../ui/themes/catalog";
import { isApplePlatform } from "../keymap";
import type { Command, CommandContext } from "../types";

// Preference commands (M3a spec §6.6, ADR 0011): one-field UPDATEs of the user's `user_settings`
// row. They are data commands that return `undo: false`: sent through the runner like any step,
// never on the undo stack. Unavailable while the row is not loaded yet (the server creates it with
// the workspace; the settings screen shows the defaults disabled until it arrives).

const FORMAT_TITLES: Record<TimeFormatChoice, string> = {
  "24h": t("24-hour"),
  "12h": t("12-hour"),
};

const SOUND_TITLES: Record<CompletionSoundChoice, string> = { bubble: t("Bubble"), glass: t("Glass"), off: t("Off") };
const APP_ICON_TITLES: Record<AppIconStyle, string> = { plastic: t("Minimal"), realistic: t("Realistic"), standard: t("Standard") };
const CURSOR_TITLES: Record<CursorSizeChoice, string> = { off: t("Off"), small: t("Small"), medium: tc("size", "Medium"), big: t("Big") };

// The argument sets the palette offers (ADR 0013); `when` stays the authority for what is valid.
const WEEK_STARTS = [0, 1, 2, 3, 4, 5, 6, 7];
const FORMAT_CHOICES: readonly TimeFormatChoice[] = ["24h", "12h"];
const DURATIONS = [15, 30, 45, 60, 90, 120];
const SOUND_CHOICES: readonly CompletionSoundChoice[] = ["bubble", "glass", "off"];
const APP_ICON_CHOICES: readonly AppIconStyle[] = ["plastic", "realistic", "standard"];
const CURSOR_CHOICES: readonly CursorSizeChoice[] = ["off", "small", "medium", "big"];

/** The signed-in user's settings row, if it has arrived. */
export function row(ctx: CommandContext): UserSettings | undefined {
  const userId = ctx.account.account?.userId;
  return userId === undefined ? undefined : ctx.engine.settingsOf(userId);
}

export const weekStart: Command<"settings.weekStart"> = {
  id: "settings.weekStart",
  searchOnly: true,
  title: (_ctx, a) =>
    a === undefined || !isWeekStart(a.day)
      ? t("Week start")
      : a.day === 0
        ? t("Week start: locale default")
        : t("Week starts on {weekday}", { weekday: formatWeekdayLong(a.day) }),
  keywords: tk("first day, monday, sunday, calendar"),
  variants: () => WEEK_STARTS.map((day) => ({ day })),
  // The current value stays available (a menu keeps all its rows); `run` then does nothing.
  when: (ctx, a) => isWeekStart(a.day) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setWeekStart(row(ctx)!, a.day);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const timeFormat: Command<"settings.timeFormat"> = {
  id: "settings.timeFormat",
  searchOnly: true,
  title: (_ctx, a) =>
    a === undefined || !isTimeFormatChoice(a.format) ? t("Time format") : t("Time format: {format}", { format: FORMAT_TITLES[a.format] }),
  keywords: tk("24 hour, 12 hour, clock, am pm, calendar"),
  variants: () => FORMAT_CHOICES.map((format) => ({ format })),
  when: (ctx, a) => isTimeFormatChoice(a.format) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTimeFormat(row(ctx)!, a.format);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const defaultDuration: Command<"settings.defaultDuration"> = {
  id: "settings.defaultDuration",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || !isDefaultDuration(a.min) ? t("Default duration") : t("Default duration: {duration}", { duration: durationLabel(a.min) })),
  keywords: tk("length, new task, calendar"),
  variants: () => DURATIONS.map((min) => ({ min })),
  when: (ctx, a) => isDefaultDuration(a.min) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setDefaultDuration(row(ctx)!, a.min);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// M5c: the default reminders (A4, A23, R21, R22) and the zone of all-day reminders (A5, A39).

const KINDS: readonly ReminderKind[] = ["timed", "allDay"];

/** The list as one kind's default: canonical and all of `kind`, else undefined (`[]` is "None"). */
function defaultList(kind: ReminderKind, list: readonly Reminder[] | undefined): Reminder[] | undefined {
  if (!KINDS.includes(kind) || !Array.isArray(list)) return undefined;
  const c = canonical(list);
  return c !== null && c.every((r) => r.kind === kind) ? c : undefined;
}

export const defaultReminders: Command<"settings.defaultReminders"> = {
  id: "settings.defaultReminders",
  searchOnly: true,
  title: (ctx, a) => {
    if (a === undefined || !KINDS.includes(a.kind)) return t("Default reminder");
    const list = defaultList(a.kind, a.reminders) ?? a.reminders ?? [];
    const hour12 = preferences(ctx.engine, ctx.account.account?.userId).hour12;
    const reminders = list.length === 0 ? tc("reminders", "None") : list.map((r) => reminderLabel(r, hour12)).join(", ");
    return a.kind === "timed" ? t("Default reminder for timed tasks: {reminders}", { reminders }) : t("Default reminder for all-day tasks: {reminders}", { reminders });
  },
  keywords: tk("reminder, notification, alert, default"),
  // Per kind "None" and each preset alone (A4): a multi-reminder default is set on the settings screen.
  variants: () => KINDS.flatMap((kind) => [{ kind, reminders: [] }, ...presets(kind).map((r) => ({ kind, reminders: [r] }))]),
  when: (ctx, a) => a !== undefined && defaultList(a.kind, a.reminders) !== undefined && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setDefaultReminders(row(ctx)!, a.kind, a.reminders);
    if (m === null) return null;
    // A23: the palette runs one command, so the prompt's gesture is the notice's button; the settings
    // screen's editor prompts in its own click and passes `quiet` (R21).
    if (!a.quiet && a.reminders.length > 0 && ctx.notifications.canPrompt) {
      ctx.ui.notify({ message: t("Default reminder set"), action: { label: t("Turn on notifications"), command: "notifications.enable" } });
    }
    return { kind: "data", mutations: [m], undo: false };
  },
};

/** `isZoneName` builds an `Intl.DateTimeFormat`: the last answer is kept, since the palette asks on every render. */
let lastZone: { zone: string; ok: boolean } | undefined;
function zoneOk(zone: unknown): boolean {
  if (typeof zone !== "string") return false;
  if (lastZone?.zone !== zone) lastZone = { zone, ok: isZoneName(zone) };
  return lastZone.ok;
}

export const timeZone: Command<"settings.timeZone"> = {
  id: "settings.timeZone",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined ? t("Reminder time zone") : t("Reminder time zone: {zone}", { zone: a.zone })),
  keywords: tk("time zone, timezone, reminder"),
  // Only "use this device's zone", and only when the stored one differs (A39).
  variants: (ctx) => {
    const r = row(ctx);
    const zone = deviceZone();
    return r === undefined || r.timezone === zone ? [] : [{ zone }];
  },
  when: (ctx, a) => a !== undefined && zoneOk(a.zone) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTimeZone(row(ctx)!, a.zone);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const titleCase: Command<"settings.titleCase"> = {
  id: "settings.titleCase",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? t("Title case") : a.on ? t("Title case: on") : t("Title case: off")),
  keywords: tk("capitalize, capitalise, uppercase, title, tasks"),
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTitleCase(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const completionSound: Command<"settings.completionSound"> = {
  id: "settings.completionSound",
  searchOnly: true,
  title: (_ctx, a) =>
    a === undefined || !isCompletionSoundChoice(a.sound) ? t("Completion sound") : t("Completion sound: {sound}", { sound: SOUND_TITLES[a.sound] }),
  keywords: tk("sound, audio, mute, chime, bubble, glass, celebrate, complete"),
  variants: () => SOUND_CHOICES.map((sound) => ({ sound })),
  when: (ctx, a) => isCompletionSoundChoice(a.sound) && row(ctx) !== undefined,
  run(ctx, a) {
    // Choosing a sound plays it, even the current one (the palette's way to hear it again); Off is silent.
    if (a.sound !== "off") ctx.ui.previewSound(a.sound);
    const m = setCompletionSound(row(ctx)!, a.sound);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// Themes spec, Cursor size: how big a theme's own pointer shows (the system's cursors keep their size).
export const cursorSize: Command<"settings.cursorSize"> = {
  id: "settings.cursorSize",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || !isCursorSizeChoice(a.size) ? t("Cursor") : t("Cursor: {size}", { size: CURSOR_TITLES[a.size] })),
  keywords: tk("pointer, mouse, cursor, size, off, system, small, medium, big"),
  variants: () => CURSOR_CHOICES.map((size) => ({ size })),
  when: (ctx, a) => isCursorSizeChoice(a.size) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setCursorSize(row(ctx)!, a.size);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

/** The app's icons and the mascot are todopia's: a site with a mark of its own (ADR 0111) has neither, nor a word of them in `⌘K`. */
const ownLooks = !site.mark;

// App icons per theme (spec 2026-11-29): the chosen theme's icon in Plastic or Realistic, or the Standard brand mark.
export const appIcon: Command<"settings.appIcon"> = {
  id: "settings.appIcon",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || !isAppIconStyle(a.style) ? t("App icon") : t("App icon: {style}", { style: APP_ICON_TITLES[a.style] })),
  keywords: tk("icon, home screen, favicon, minimal, plastic"),
  variants: () => APP_ICON_CHOICES.map((style) => ({ style })),
  when: (ctx, a) => ownLooks && isAppIconStyle(a.style) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setAppIcon(row(ctx)!, a.style);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// UX polish 2: one switch for the gamification (the owner's choice): the day-closed fanfare and the subtask rings.
export const celebrations: Command<"settings.celebrations"> = {
  id: "settings.celebrations",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? t("Celebrations") : a.on ? t("Celebrations: on") : t("Celebrations: off")),
  keywords: tk("gamification, celebrate, fanfare, day closed, ring, progress, subtasks, fun"),
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setCelebrations(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// The weekly report e-mail (retention e-mail spec): on by default; the row stores `weekly_report_off` (ADR 0011: not
// undoable). The unsubscribe link in the mail writes the same field on the server.
export const weeklyReport: Command<"settings.weeklyReport"> = {
  id: "settings.weeklyReport",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? t("Weekly report e-mail") : a.on ? t("Weekly report e-mail: on") : t("Weekly report e-mail: off")),
  keywords: tk("email, mail, weekly, report, digest, unsubscribe"),
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setWeeklyReport(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// The key that deletes a selected task (owner 2026-12-11): the bare Delete / Backspace (the default), or with mod, so a
// stray key never trashes a task; `task.delete`'s keys read it. The row stores `delete_needs_mod` (ADR 0011).
export const deleteKey: Command<"settings.deleteKey"> = {
  id: "settings.deleteKey",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || !isDeleteKeyChoice(a.key) ? t("Delete tasks with") : t("Delete tasks with {key}", { key: a.key === "mod" ? (isApplePlatform() ? "⌘ Delete" : "Ctrl Delete") : "Delete" })),
  keywords: tk("backspace, key, cmd, ctrl"),
  variants: () => [{ key: "plain" }, { key: "mod" }],
  when: (ctx, a) => isDeleteKeyChoice(a.key) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setDeleteKey(row(ctx)!, a.key);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// Tab navigation (owner 2026-12-23): off, a `Tab` pressed by accident moves neither the focus nor the selection on the
// main screen (`ui/tab-hold.ts`); on by default, the row stores `tab_navigation_off` (ADR 0011).
export const tabNavigation: Command<"settings.tabNavigation"> = {
  id: "settings.tabNavigation",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? t("Tab navigation") : a.on ? t("Tab navigation: on") : t("Tab navigation: off")),
  keywords: tk("focus, disable, key, keyboard, ring, accessibility"),
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTabNavigation(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// What AI assistants see (ADR 0101): Money and the Journal, each closed until the person opens it. The server's tools read the
// two settings; nothing an assistant can call writes them.
const PAGE_NAMES: Record<PrivatePage, string> = { money: t("Money"), journal: t("Journal") };

export const assistantsSee: Command<"settings.assistantsSee"> = {
  id: "settings.assistantsSee",
  server: true, // the demo has no assistants
  searchOnly: true,
  title: (_ctx, a) => {
    if (a === undefined || !isPrivatePage(a.page)) return t("What assistants may see");
    const page = PAGE_NAMES[a.page];
    return typeof a.on !== "boolean" ? t("{page} for assistants", { page }) : a.on ? t("{page} for assistants: on", { page }) : t("{page} for assistants: off", { page });
  },
  keywords: tk("ai, claude, chatgpt, privacy, access, spending, diary"),
  variants: () => (["money", "journal"] as const).flatMap((page) => [{ page, on: true }, { page, on: false }]),
  when: (ctx, a) => a !== undefined && isPrivatePage(a.page) && typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setAssistantsSee(row(ctx)!, a.page, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// The UI's language (ADR 0098): Auto (this device's) or one of the 29, each by its own name. The page starts again in the new
// one once this run's mutation is in the outbox (`core/i18n` `switchLanguage`).
const LANGUAGE_CHOICES: readonly LangChoice[] = ["", ...LANGUAGES.map((l) => l.code)];
const isLanguageChoice = (v: unknown): v is LangChoice => v === "" || isLangCode(v);

export const language: Command<"settings.language"> = {
  id: "settings.language",
  server: true, // the demo would write this device's language
  searchOnly: true,
  title: (_ctx, a) =>
    a === undefined || !isLanguageChoice(a.language) ? t("Language") : t("Language: {name}", { name: a.language === "" ? t("Auto") : languageName(a.language) }),
  keywords: tk("translation, locale, translate"),
  variants: () => LANGUAGE_CHOICES.map((language) => ({ language })),
  when: (ctx, a) => a !== undefined && isLanguageChoice(a.language) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setLanguage(row(ctx)!, a.language);
    if (m === null) return null;
    switchLanguage(a.language);
    return { kind: "data", mutations: [m], undo: false };
  },
};

// The app mascot (spec, Settings): the 3D theme mascot in the top bar, its sounds and its lighting (ADR 0011: not
// undoable), and a command to play with it (it opens the big mode and focuses it).
const MASCOT_WORDS = tk("mascot, character, buddy, toy, play, fun, 3d, logo");

export const mascot: Command<"settings.mascot"> = {
  id: "settings.mascot",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? t("Mascot") : a.on ? t("Mascot: on") : t("Mascot: off")),
  keywords: MASCOT_WORDS,
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => ownLooks && typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMascot(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const mascotSounds: Command<"settings.mascotSounds"> = {
  id: "settings.mascotSounds",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? t("Mascot sounds") : a.on ? t("Mascot sounds: on") : t("Mascot sounds: off")),
  keywords: [...MASCOT_WORDS, ...tk("sound, sounds, audio, music, mute, silent")],
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => ownLooks && typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMascotSounds(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

const LIGHTING_TITLES = { classic: t("Classic"), soft: t("Soft") } as const;

export const mascotLighting: Command<"settings.mascotLighting"> = {
  id: "settings.mascotLighting",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || !isMascotLightingChoice(a.lighting) ? t("Mascot lighting") : t("Mascot lighting: {lighting}", { lighting: LIGHTING_TITLES[a.lighting] })),
  keywords: [...MASCOT_WORDS, ...tk("light, lighting, soft, shadow, studio")],
  variants: () => [{ lighting: "classic" }, { lighting: "soft" }],
  when: (ctx, a) => ownLooks && isMascotLightingChoice(a.lighting) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMascotLighting(row(ctx)!, a.lighting);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const playMascot: Command<"mascot.play"> = {
  id: "mascot.play",
  searchOnly: true,
  title: t("Play with mascot"),
  keywords: [...MASCOT_WORDS, ...tk("bored, game")],
  when: (ctx) => ownLooks && !(row(ctx)?.mascotOff ?? false),
  run(ctx) {
    ctx.ui.focus({ kind: "mascot" });
    return { kind: "effect" };
  },
};

// The forecast (weather spec §6; ADR 0011: not undoable). Server-only: the demo has no forecast, as it has no row to write.
const WEATHER_TITLES = { off: t("Off"), day: t("By day"), hours: t("By day and hour") } as const;
const WEATHER_WORDS = tk("weather, forecast, temperature, rain, sun, climate");

export const weather: Command<"settings.weather"> = {
  id: "settings.weather",
  server: true,
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || !isWeatherChoice(a.weather) ? t("Weather") : t("Weather: {mode}", { mode: WEATHER_TITLES[a.weather] })),
  keywords: WEATHER_WORDS,
  variants: () => [{ weather: "off" }, { weather: "day" }, { weather: "hours" }],
  when: (ctx, a) => isWeatherChoice(a.weather) && row(ctx) !== undefined,
  run(ctx, a) {
    const s = row(ctx)!;
    const m = setWeather(s, a.weather);
    // Turning it on with no place opens the section to choose one; the write itself is the result.
    if (a.weather !== "off" && s.weatherPlace === "") ctx.ui.navigate({ name: "settings", section: "weather" });
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// Internal: the Weather section writes the chosen place (or clears it) only through this command.
export const weatherPlace: Command<"settings.weatherPlace"> = {
  id: "settings.weatherPlace",
  server: true,
  title: t("Set weather place"),
  internal: true,
  when: (ctx, a) => a !== undefined && a.place !== undefined && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setWeatherPlace(row(ctx)!, a.place);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

const UNIT_TITLES = { auto: t("Auto"), c: "°C", f: "°F" } as const;

export const temperatureUnit: Command<"settings.temperatureUnit"> = {
  id: "settings.temperatureUnit",
  server: true,
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || !isTemperatureUnitChoice(a.unit) ? t("Temperature") : t("Temperature: {unit}", { unit: UNIT_TITLES[a.unit] })),
  keywords: [...WEATHER_WORDS, ...tk("celsius, fahrenheit, degrees, unit")],
  variants: () => [{ unit: "auto" }, { unit: "c" }, { unit: "f" }],
  when: (ctx, a) => isTemperatureUnitChoice(a.unit) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTemperatureUnit(row(ctx)!, a.unit);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const setPlace: Command<"weather.setPlace"> = {
  id: "weather.setPlace",
  server: true,
  searchOnly: true,
  title: t("Weather: Set place…"),
  keywords: WEATHER_WORDS,
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    ctx.ui.navigate({ name: "settings", section: "weather" });
    return { kind: "effect" };
  },
};

// Motto 2026-11-20: the top bar's line saves its text here. Unlike the switches above it is undoable
// (text the user wrote, not a preference toggle): a data result without `undo: false`.
export const motto: Command<"settings.motto"> = {
  id: "settings.motto",
  title: t("Set motto"),
  internal: true,
  when: (ctx, a) => typeof a?.text === "string" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMotto(row(ctx)!, a.text);
    return m === null ? null : { kind: "data", mutations: [m] };
  },
};

// Opens the top bar's motto line for editing (the line is not shown on a narrow screen). A hidden line
// is shown first (top bar polish 2026-11-20): a preference change, not undoable (ADR 0011).
export const editMotto: Command<"motto.edit"> = {
  id: "motto.edit",
  title: t("Edit motto"),
  keywords: tk("motto, thought, quote, mantra, focus, week, day"),
  when: (ctx) => !ctx.ui.layout().narrow,
  run(ctx) {
    if (ctx.ui.route().name !== "home") ctx.ui.navigate({ name: "home" });
    ctx.ui.focus({ kind: "motto" });
    const s = row(ctx);
    const m = s === undefined ? null : setShowMotto(s, true);
    return m === null ? { kind: "effect" } : { kind: "data", mutations: [m], undo: false };
  },
};

// Top bar polish 2026-11-20: the motto line shown or hidden (the × of an empty line hides it); the text is kept.
// Owner, 2026-11-20: one undo step, unlike the switches above (ADR 0011): the line goes from under the pointer,
// so hiding it from the main screen says where it comes back, with an Undo (no notice on the settings screen,
// where the switch itself shows the change).
export const showMotto: Command<"settings.showMotto"> = {
  id: "settings.showMotto",
  searchOnly: true,
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? t("Motto in the top bar") : a.on ? t("Show motto") : t("Hide motto")),
  keywords: tk("motto, top bar, quote, mantra, line, hide, show"),
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setShowMotto(row(ctx)!, a.on);
    if (m === null) return null;
    if (!a.on && ctx.ui.route().name !== "settings") {
      ctx.ui.notify({ message: t("Motto hidden. Show it again in Settings."), action: { label: t("Undo"), command: "app.undo" } });
    }
    return { kind: "data", mutations: [m] };
  },
};

// Themes spec, Commands: the Single theme, Match system and its two picks, search-only rows (the empty palette
// stays short; "Choose theme…" is the listed way in). Preferences: `undo: false` (ADR 0011).
const THEME_WORDS = tk("theme, appearance, look, colour, color, dark, light, mode");
const themeWords = (id: string | undefined) => [
  ...THEME_WORDS,
  ...(id === "light" || id === "dark" ? ["default"] : []),
  ...(themeById(id ?? "")?.title.toLowerCase().split(" ") ?? []),
];
const themeOf = (scheme: ThemeScheme) => THEMES.filter((t) => t.scheme === scheme).map((t) => ({ id: t.id }));
const isScheme = (id: unknown, scheme: ThemeScheme) => typeof id === "string" && themeById(id)?.scheme === scheme;

export const theme: Command<"settings.theme"> = {
  id: "settings.theme",
  title: (_ctx, a) => (themeById(a?.id ?? "") ? t("Theme: {title}", { title: themeById(a!.id)!.title }) : t("Theme")),
  keywords: (a) => themeWords(a?.id),
  searchOnly: true,
  variants: () => THEMES.map((t) => ({ id: t.id })),
  when: (ctx, a) => typeof a?.id === "string" && themeById(a.id) !== undefined && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTheme(row(ctx)!, a.id);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const themeMatchSystem: Command<"settings.themeMatchSystem"> = {
  id: "settings.themeMatchSystem",
  title: t("Theme: Match system"),
  keywords: [...THEME_WORDS, ...tk("system, auto, automatic, os")],
  searchOnly: true,
  when: (ctx) => (row(ctx)?.theme ?? "") !== "",
  run(ctx) {
    const m = setThemeMatchSystem(row(ctx)!);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

function themePick(scheme: ThemeScheme): Command<"settings.themeLight" | "settings.themeDark"> {
  const label = scheme === "light" ? t("Light mode theme") : t("Dark mode theme");
  return {
    id: scheme === "light" ? "settings.themeLight" : "settings.themeDark",
    title: (_ctx, a) => (isScheme(a?.id, scheme) ? `${label}: ${themeById(a!.id)!.title}` : label),
    keywords: (a) => [...themeWords(a?.id), "system"],
    searchOnly: true,
    variants: () => themeOf(scheme),
    when: (ctx, a) => isScheme(a?.id, scheme) && row(ctx) !== undefined,
    run(ctx, a) {
      const m = setThemePick(row(ctx)!, scheme, a.id);
      return m === null ? null : { kind: "data", mutations: [m], undo: false };
    },
  };
}
export const themeLight = themePick("light") as Command<"settings.themeLight">;
export const themeDark = themePick("dark") as Command<"settings.themeDark">;

export const pickTheme: Command<"theme.pick"> = {
  id: "theme.pick",
  title: t("Choose theme…"),
  keywords: [...THEME_WORDS, ...tk("palette, style")],
  // The demo has no Settings (ADR 0042): a narrow demo, which has no Theme button either, keeps the "Theme: …" rows.
  when: (ctx) => !(ctx.demo && ctx.ui.layout().narrow),
  run(ctx) {
    // The window is a popover under the top bar's button: it would sit behind a modal. Over Settings (and on a narrow
    // screen, which has no button) the picker is Settings → Appearance; the full task editor closes first.
    if (ctx.ui.layout().narrow || ctx.ui.route().name === "settings") ctx.ui.navigate({ name: "settings", section: "appearance" });
    else {
      if (ctx.ui.editor()?.mode === "full") ctx.ui.closeEditor();
      ctx.ui.showOverlay("themes");
    }
    return { kind: "effect" };
  },
};
