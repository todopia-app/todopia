import type { UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import { deviceZone, isZoneName } from "../../core/time";
import { canonical, presets, reminderLabel, type Reminder, type ReminderKind } from "../../model/reminders";
import {
  isAppIconStyle,
  durationLabel,
  isCompletionSoundChoice,
  isDeleteKeyChoice,
  isCursorSizeChoice,
  isMascotLightingChoice,
  isTemperatureUnitChoice,
  isWeatherChoice,
  isSidebarCoversChoice,
  isDefaultDuration,
  isTimeFormatChoice,
  isWeekStart,
  preferences,
  setCelebrations,
  setDeleteKey,
  setMoveDoneToToday,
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
  setSidebarCovers,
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
  WEEKDAYS,
  type CompletionSoundChoice,
  type CursorSizeChoice,
  type SidebarCoversChoice,
  type TimeFormatChoice,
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
  "24h": "24-hour",
  "12h": "12-hour",
  locale: "locale default",
};

const SOUND_TITLES: Record<CompletionSoundChoice, string> = { bubble: "Bubble", glass: "Glass", off: "Off" };
const APP_ICON_TITLES: Record<AppIconStyle, string> = { plastic: "Plastic", realistic: "Realistic", standard: "Standard" };
const CURSOR_TITLES: Record<CursorSizeChoice, string> = { small: "Small", medium: "Medium", big: "Big" };

// The argument sets the palette offers (ADR 0013); `when` stays the authority for what is valid.
const WEEK_STARTS = [0, 1, 2, 3, 4, 5, 6, 7];
const FORMAT_CHOICES: readonly TimeFormatChoice[] = ["locale", "24h", "12h"];
const DURATIONS = [15, 30, 45, 60, 90, 120];
const SOUND_CHOICES: readonly CompletionSoundChoice[] = ["bubble", "glass", "off"];
const COVERS_TITLES: Record<SidebarCoversChoice, string> = { photo: "Photo", thumbnail: "Thumbnail" };
const COVERS_CHOICES: readonly SidebarCoversChoice[] = ["photo", "thumbnail"];
const APP_ICON_CHOICES: readonly AppIconStyle[] = ["plastic", "realistic", "standard"];
const CURSOR_CHOICES: readonly CursorSizeChoice[] = ["small", "medium", "big"];

/** The signed-in user's settings row, if it has arrived. */
export function row(ctx: CommandContext): UserSettings | undefined {
  const userId = ctx.account.account?.userId;
  return userId === undefined ? undefined : ctx.engine.settingsOf(userId);
}

export const weekStart: Command<"settings.weekStart"> = {
  id: "settings.weekStart",
  title: (_ctx, a) =>
    a === undefined || !isWeekStart(a.day)
      ? "Week start"
      : a.day === 0
        ? "Week start: locale default"
        : `Week starts on ${WEEKDAYS[a.day - 1]}`,
  keywords: ["first day", "monday", "sunday", "calendar"],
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
  title: (_ctx, a) =>
    a === undefined || !isTimeFormatChoice(a.format) ? "Time format" : `Time format: ${FORMAT_TITLES[a.format]}`,
  keywords: ["24 hour", "12 hour", "clock", "am pm", "calendar"],
  variants: () => FORMAT_CHOICES.map((format) => ({ format })),
  when: (ctx, a) => isTimeFormatChoice(a.format) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTimeFormat(row(ctx)!, a.format);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const defaultDuration: Command<"settings.defaultDuration"> = {
  id: "settings.defaultDuration",
  title: (_ctx, a) => (a === undefined || !isDefaultDuration(a.min) ? "Default duration" : `Default duration: ${durationLabel(a.min)}`),
  keywords: ["length", "new task", "calendar"],
  variants: () => DURATIONS.map((min) => ({ min })),
  when: (ctx, a) => isDefaultDuration(a.min) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setDefaultDuration(row(ctx)!, a.min);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// M5c: the default reminders (A4, A23, R21, R22) and the zone of all-day reminders (A5, A39).

const KIND_NAMES: Record<ReminderKind, string> = { timed: "timed", allDay: "all-day" };

const KINDS: readonly ReminderKind[] = ["timed", "allDay"];

/** The list as one kind's default: canonical and all of `kind`, else undefined (`[]` is "None"). */
function defaultList(kind: ReminderKind, list: readonly Reminder[] | undefined): Reminder[] | undefined {
  if (!Object.hasOwn(KIND_NAMES, kind) || !Array.isArray(list)) return undefined;
  const c = canonical(list);
  return c !== null && c.every((r) => r.kind === kind) ? c : undefined;
}

export const defaultReminders: Command<"settings.defaultReminders"> = {
  id: "settings.defaultReminders",
  title: (ctx, a) => {
    if (a === undefined || !Object.hasOwn(KIND_NAMES, a.kind)) return "Default reminder";
    const list = defaultList(a.kind, a.reminders) ?? a.reminders ?? [];
    const hour12 = preferences(ctx.engine, ctx.account.account?.userId).hour12;
    return `Default reminder for ${KIND_NAMES[a.kind]} tasks: ${list.length === 0 ? "None" : list.map((r) => reminderLabel(r, hour12)).join(", ")}`;
  },
  keywords: ["reminder", "notification", "alert", "default"],
  // Per kind "None" and each preset alone (A4): a multi-reminder default is set on the settings screen.
  variants: () => KINDS.flatMap((kind) => [{ kind, reminders: [] }, ...presets(kind).map((r) => ({ kind, reminders: [r] }))]),
  when: (ctx, a) => a !== undefined && defaultList(a.kind, a.reminders) !== undefined && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setDefaultReminders(row(ctx)!, a.kind, a.reminders);
    if (m === null) return null;
    // A23: the palette runs one command, so the prompt's gesture is the notice's button; the settings
    // screen's editor prompts in its own click and passes `quiet` (R21).
    if (!a.quiet && a.reminders.length > 0 && ctx.notifications.canPrompt) {
      ctx.ui.notify({ message: "Default reminder set", action: { label: "Turn on notifications", command: "notifications.enable" } });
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
  title: (_ctx, a) => (a === undefined ? "Reminder time zone" : `Reminder time zone: ${a.zone}`),
  keywords: ["time zone", "timezone", "reminder"],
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
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? "Title case" : `Title case: ${a.on ? "on" : "off"}`),
  keywords: ["capitalize", "capitalise", "uppercase", "title", "tasks"],
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setTitleCase(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const completionSound: Command<"settings.completionSound"> = {
  id: "settings.completionSound",
  title: (_ctx, a) =>
    a === undefined || !isCompletionSoundChoice(a.sound) ? "Completion sound" : `Completion sound: ${SOUND_TITLES[a.sound]}`,
  keywords: ["sound", "audio", "mute", "chime", "bubble", "glass", "celebrate", "complete"],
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
  title: (_ctx, a) => (a === undefined || !isCursorSizeChoice(a.size) ? "Cursor size" : `Cursor size: ${CURSOR_TITLES[a.size]}`),
  keywords: ["pointer", "mouse", "cursor", "size", "bigger", "smaller", "small", "medium", "big", "large", "theme"],
  variants: () => CURSOR_CHOICES.map((size) => ({ size })),
  when: (ctx, a) => isCursorSizeChoice(a.size) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setCursorSize(row(ctx)!, a.size);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// App icons per theme (spec 2026-11-29): the chosen theme's icon in Plastic or Realistic, or the Standard brand mark.
export const appIcon: Command<"settings.appIcon"> = {
  id: "settings.appIcon",
  title: (_ctx, a) => (a === undefined || !isAppIconStyle(a.style) ? "App icon" : `App icon: ${APP_ICON_TITLES[a.style]}`),
  keywords: ["icon", "home screen", "favicon"],
  variants: () => APP_ICON_CHOICES.map((style) => ({ style })),
  when: (ctx, a) => isAppIconStyle(a.style) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setAppIcon(row(ctx)!, a.style);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// List covers: how a cover shows on a sidebar row and a calendar card or bar (a photo behind it, or a thumbnail beside
// it; the calendar since 2026-12-11, the stored field keeps its `sidebar_covers` name).
export const sidebarCovers: Command<"settings.sidebarCovers"> = {
  id: "settings.sidebarCovers",
  title: (_ctx, a) => (a === undefined || !isSidebarCoversChoice(a.covers) ? "Covers" : `Covers: ${COVERS_TITLES[a.covers]}`),
  keywords: ["cover", "covers", "photo", "thumbnail", "list", "sidebar", "calendar", "background", "image"],
  variants: () => COVERS_CHOICES.map((covers) => ({ covers })),
  when: (ctx, a) => isSidebarCoversChoice(a.covers) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setSidebarCovers(row(ctx)!, a.covers);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// UX polish 2: one switch for the gamification (the owner's choice): the day-closed fanfare and the subtask rings.
export const celebrations: Command<"settings.celebrations"> = {
  id: "settings.celebrations",
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? "Celebrations" : `Celebrations: ${a.on ? "on" : "off"}`),
  keywords: ["gamification", "celebrate", "fanfare", "day closed", "ring", "progress", "subtasks", "fun"],
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setCelebrations(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// Completing a task moves it to the day it is completed (owner 2026-12-11: the week's done tasks show where they were
// done; `task.toggleDone` reads it), on by default; the row stores `done_keeps_date` (ADR 0011: not undoable).
export const moveDoneToToday: Command<"settings.moveDoneToToday"> = {
  id: "settings.moveDoneToToday",
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? "Move completed tasks to today" : `Move completed tasks to today: ${a.on ? "on" : "off"}`),
  keywords: ["done", "today", "date"],
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMoveDoneToToday(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// The weekly report e-mail (retention e-mail spec): on by default; the row stores `weekly_report_off` (ADR 0011: not
// undoable). The unsubscribe link in the mail writes the same field on the server.
export const weeklyReport: Command<"settings.weeklyReport"> = {
  id: "settings.weeklyReport",
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? "Weekly report e-mail" : `Weekly report e-mail: ${a.on ? "on" : "off"}`),
  keywords: ["email", "mail", "weekly", "report", "digest", "unsubscribe"],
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
  title: (_ctx, a) => (a === undefined || !isDeleteKeyChoice(a.key) ? "Delete tasks with" : `Delete tasks with ${a.key === "mod" ? (isApplePlatform() ? "⌘ Delete" : "Ctrl Delete") : "Delete"}`),
  keywords: ["backspace", "key", "cmd", "ctrl"],
  variants: () => [{ key: "plain" }, { key: "mod" }],
  when: (ctx, a) => isDeleteKeyChoice(a.key) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setDeleteKey(row(ctx)!, a.key);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

// The app mascot (spec, Settings): the 3D theme mascot in the top bar, its sounds and its lighting (ADR 0011: not
// undoable), and a command to play with it (it opens the big mode and focuses it).
const MASCOT_WORDS = ["mascot", "character", "buddy", "toy", "play", "fun", "3d", "logo"];

export const mascot: Command<"settings.mascot"> = {
  id: "settings.mascot",
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? "Mascot" : `Mascot: ${a.on ? "on" : "off"}`),
  keywords: MASCOT_WORDS,
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMascot(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const mascotSounds: Command<"settings.mascotSounds"> = {
  id: "settings.mascotSounds",
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? "Mascot sounds" : `Mascot sounds: ${a.on ? "on" : "off"}`),
  keywords: [...MASCOT_WORDS, "sound", "sounds", "audio", "music", "mute", "silent"],
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMascotSounds(row(ctx)!, a.on);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

const LIGHTING_TITLES = { classic: "Classic", soft: "Soft" } as const;

export const mascotLighting: Command<"settings.mascotLighting"> = {
  id: "settings.mascotLighting",
  title: (_ctx, a) => (a === undefined || !isMascotLightingChoice(a.lighting) ? "Mascot lighting" : `Mascot lighting: ${LIGHTING_TITLES[a.lighting]}`),
  keywords: [...MASCOT_WORDS, "light", "lighting", "soft", "shadow", "studio"],
  variants: () => [{ lighting: "classic" }, { lighting: "soft" }],
  when: (ctx, a) => isMascotLightingChoice(a.lighting) && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setMascotLighting(row(ctx)!, a.lighting);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

export const playMascot: Command<"mascot.play"> = {
  id: "mascot.play",
  title: "Play with mascot",
  keywords: [...MASCOT_WORDS, "bored", "game"],
  when: (ctx) => !(row(ctx)?.mascotOff ?? false),
  run(ctx) {
    ctx.ui.focus({ kind: "mascot" });
    return { kind: "effect" };
  },
};

// The forecast (weather spec §6; ADR 0011: not undoable). Server-only: the demo has no forecast, as it has no row to write.
const WEATHER_TITLES = { off: "Off", day: "By day", hours: "By day and hour" } as const;
const WEATHER_WORDS = ["weather", "forecast", "temperature", "rain", "sun", "climate"];

export const weather: Command<"settings.weather"> = {
  id: "settings.weather",
  server: true,
  title: (_ctx, a) => (a === undefined || !isWeatherChoice(a.weather) ? "Weather" : `Weather: ${WEATHER_TITLES[a.weather]}`),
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
  title: "Set weather place",
  internal: true,
  when: (ctx, a) => a !== undefined && a.place !== undefined && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setWeatherPlace(row(ctx)!, a.place);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

const UNIT_TITLES = { auto: "Auto", c: "°C", f: "°F" } as const;

export const temperatureUnit: Command<"settings.temperatureUnit"> = {
  id: "settings.temperatureUnit",
  server: true,
  title: (_ctx, a) => (a === undefined || !isTemperatureUnitChoice(a.unit) ? "Temperature" : `Temperature: ${UNIT_TITLES[a.unit]}`),
  keywords: [...WEATHER_WORDS, "celsius", "fahrenheit", "degrees", "unit"],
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
  title: "Weather: Set place…",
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
  title: "Set motto",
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
  title: "Edit motto",
  keywords: ["motto", "thought", "quote", "mantra", "focus", "week", "day"],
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
  title: (_ctx, a) => (a === undefined || typeof a.on !== "boolean" ? "Motto in the top bar" : a.on ? "Show motto" : "Hide motto"),
  keywords: ["motto", "top bar", "quote", "mantra", "line", "hide", "show"],
  variants: () => [{ on: true }, { on: false }],
  when: (ctx, a) => typeof a.on === "boolean" && row(ctx) !== undefined,
  run(ctx, a) {
    const m = setShowMotto(row(ctx)!, a.on);
    if (m === null) return null;
    if (!a.on && ctx.ui.route().name !== "settings") {
      ctx.ui.notify({ message: "Motto hidden. Show it again in Settings.", action: { label: "Undo", command: "app.undo" } });
    }
    return { kind: "data", mutations: [m] };
  },
};

// Themes spec, Commands: the Single theme, Match system and its two picks, search-only rows (the empty palette
// stays short; "Choose theme…" is the listed way in). Preferences: `undo: false` (ADR 0011).
const THEME_WORDS = ["theme", "appearance", "look", "colour", "color", "dark", "light", "mode"];
const themeWords = (id: string | undefined) => [...THEME_WORDS, ...(themeById(id ?? "")?.title.toLowerCase().split(" ") ?? [])];
const themeOf = (scheme: ThemeScheme) => THEMES.filter((t) => t.scheme === scheme).map((t) => ({ id: t.id }));
const isScheme = (id: unknown, scheme: ThemeScheme) => typeof id === "string" && themeById(id)?.scheme === scheme;

export const theme: Command<"settings.theme"> = {
  id: "settings.theme",
  title: (_ctx, a) => (themeById(a?.id ?? "") ? `Theme: ${themeById(a!.id)!.title}` : "Theme"),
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
  title: "Theme: Match system",
  keywords: [...THEME_WORDS, "system", "auto", "automatic", "os"],
  searchOnly: true,
  when: (ctx) => (row(ctx)?.theme ?? "") !== "",
  run(ctx) {
    const m = setThemeMatchSystem(row(ctx)!);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

function themePick(scheme: ThemeScheme): Command<"settings.themeLight" | "settings.themeDark"> {
  const label = scheme === "light" ? "Light mode theme" : "Dark mode theme";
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
  title: "Choose theme…",
  keywords: [...THEME_WORDS, "palette", "style"],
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
