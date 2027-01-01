import { create } from "@bufbuild/protobuf";
import { AppIcon, CompletionSound, CursorSize, EntityKind, LifePages, MascotLighting, Op, TemperatureUnit, TimeFormat, UserSettingsSchema, WeatherMode, type UserSettings } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { languageChoice, type LangChoice, t } from "../core/i18n";
import { site } from "../core/site";
import { isZoneName, localeWeekStart } from "../core/time";
import type { AppIconStyle } from "../ui/theme-icon";
import type { ThemeChoice } from "../ui/themes/catalog";
import type { SyncEngine } from "../sync";
import { validNight } from "./time-axis";
import { canonical, remindersOf, sameReminders, toPb, type Reminder, type ReminderKind } from "./reminders";

// Synced preferences (M3a spec §5.3, ADR 0011): the `user_settings` row of the signed-in user
// with the locale defaults filling what it leaves unspecified. Builders mirror
// `server/internal/planner/settings` (bounds) and `server/internal/sync/entity/user_settings.go`
// (mask paths `week_start, time_format, default_duration_min, title_case, hide_completed, completion_sound, highlight_weekends, celebrations_off, day_progress_today_only, motto, motto_hidden, hide_notes, hide_completed_subtasks, theme, theme_light, theme_dark, cursor_size, sidebar_covers, app_icon, mascot_off, mascot_sounds_off, mascot_lighting, night_hidden, night_start_min, night_end_min, weather, weather_place, weather_lat, weather_lon, temperature_unit, onboarding_pending, done_keeps_date, delete_needs_mod, weekly_report_off`,
// then M5c's `timezone, default_reminders_timed, default_reminders_all_day` the goals' `pinned_goal_id` and the grid's `stronger_grid`, `tab_navigation_off`, `lifetime_offer_seen` and `language`; the row is created by the server
// and only updated by clients) and leave `clientMutId` empty for the command runner.

export interface Preferences {
  /** ISO weekday, 1 Monday … 7 Sunday. */
  weekStart: number;
  hour12: boolean;
  defaultDurationMin: number;
  /** Display task titles in Title Case (CSS only; the stored title is never rewritten). */
  titleCase: boolean;
  /** Hide the sidebar lists' completed tasks (their "Completed" block). */
  hideCompleted: boolean;
  /** The sound a completed task plays; `"off"` is silent. */
  completionSound: CompletionSoundChoice;
  /** Shade Saturday and Sunday in the calendar (off by default). */
  highlightWeekends: boolean;
  /** Celebrations (gamification): the day-closed fanfare and the subtask rings; on by default (the row stores `celebrations_off`). */
  celebrations: boolean;
  /** UX polish 3: the day progress ring on today only (other days: a closed day's check); off by default (a ring on every day with tasks). */
  dayProgressTodayOnly: boolean;
  /** The user's motto, one line always in view in the top bar (Motto 2026-11-20); "" = none. */
  motto: string;
  /** The motto line in the top bar (top bar polish 2026-11-20); shown by default (the row stores `motto_hidden`). */
  showMotto: boolean;
  /** Hide the notes in the sidebar, each with its subtree (notes 2026-11-21); off by default. Search still finds them. */
  hideNotes: boolean;
  /** Hide the closed subtasks under an open parent in the sidebar (owner 2026-11-24); off by default, so a parent's progress shows. */
  hideCompletedSubtasks: boolean;
  /** The theme (themes 2026-11-21): the three synced values, raw; all empty (Match system with the Defaults) without a row. */
  theme: ThemeChoice;
  /** How big a theme's own pointer shows (themes spec, Cursor size); medium by default. */
  cursorSize: CursorSizeChoice;
  /** The app icon's style (app icons spec 2026-11-29); plastic by default. */
  appIcon: AppIconStyle;
  /** The 3D theme mascot in the top bar (app mascot spec); on by default (the row stores `mascot_off`). */
  mascot: boolean;
  /** The mascot's sounds; on by default (the row stores `mascot_sounds_off`). */
  mascotSounds: boolean;
  /** The mascot's lighting: the panel studio (Classic, the default) or the soft HDRI studio. */
  mascotLighting: MascotLightingChoice;
  /** Hide the night (spec 2026-11-30): the synced switch and the sleep range in minutes of day, wrapping midnight allowed; off, 23:00-07:00 by default. */
  night: { hidden: boolean; start: number; end: number };
  /** The forecast on the calendar (weather spec): off, per day, or per day and hour; off by default. */
  weather: WeatherChoice;
  /** The forecast's place, `null` until one is chosen (the row stores "", 0, 0). */
  weatherPlace: WeatherPlace | null;
  /** Temperatures in °C, °F, or from the locale (Auto, the default). */
  temperatureUnit: TemperatureUnitChoice;
  /**
   * The welcome tour needs no showing (onboarding spec §5): false only while the row is `onboarding_pending` (a new
   * account's row); no row, or a cached row from before the field, reads true (no tour).
   */
  onboardingDone: boolean;
  /** The key that deletes a selected task (owner 2026-12-11): the bare Delete / Backspace (the default), or with mod (`delete_needs_mod`). */
  deleteKey: DeleteKeyChoice;
  /** The weekly report e-mail is sent (retention e-mail spec); on by default (the row stores `weekly_report_off`). */
  weeklyReport: boolean;
  /** The calendar's grid lines drawn clearly (owner 2026-12-20); off by default, the quiet look every theme is tuned for. */
  strongerGrid: boolean;
  /** `Tab` moves the focus around the main screen (owner 2026-12-23); on by default (the row stores `tab_navigation_off`). */
  tabNavigation: boolean;
  /** The UI's language (ADR 0098): one of the 29; `""` (Auto, the default; also a code this client does not know) this device's. */
  language: LangChoice;
  /** The side menu with the life pages is hidden (ADR 0097); shown by default. */
  navHidden: boolean;
  /** The pages AI assistants see only once the person opens each (ADR 0101); both closed by default. */
  assistantsSee: Record<PrivatePage, boolean>;
}

/** A life page that is closed to AI assistants until the person opens it to them (ADR 0101). */
export type PrivatePage = "money" | "journal";

export function isPrivatePage(v: unknown): v is PrivatePage {
  return v === "money" || v === "journal";
}

/** The row's `delete_needs_mod` as a choice: the bare key, or the key with mod (⌘ on Apple, Ctrl elsewhere). */
export type DeleteKeyChoice = "plain" | "mod";

export function isDeleteKeyChoice(v: unknown): v is DeleteKeyChoice {
  return v === "plain" || v === "mod";
}

/** The server's default night (`planner/settings.Defaults`), also what an invalid or missing stored range shows. */
export const DEFAULT_NIGHT_START = 1380;
export const DEFAULT_NIGHT_END = 420;

/** What a new member starts with (`planner/settings.Defaults`), also the value while no row is loaded. */
export const DEFAULT_DURATION_MIN = 60;

const MIN_DURATION = 5;
const MAX_DURATION = 1440;
const DURATION_STEP = 5;

/** The row's `time_format` as a choice: UNSPECIFIED reads as 24-hour, the default for everyone (owner 2026-12-15). */
export type TimeFormatChoice = "24h" | "12h";

const FORMATS: Record<TimeFormatChoice, TimeFormat> = {
  "24h": TimeFormat.H24,
  "12h": TimeFormat.H12,
};

/** The row's `completion_sound` as a choice. */
export type CompletionSoundChoice = "bubble" | "glass" | "off";

const SOUNDS: Record<CompletionSoundChoice, CompletionSound> = {
  bubble: CompletionSound.BUBBLE,
  glass: CompletionSound.GLASS,
  off: CompletionSound.OFF,
};

export function isCompletionSoundChoice(v: unknown): v is CompletionSoundChoice {
  return typeof v === "string" && Object.hasOwn(SOUNDS, v);
}

/** UNSPECIFIED (and an unknown value) plays the default, Bubble. */
function completionSoundChoice(s: UserSettings | undefined): CompletionSoundChoice {
  return s?.completionSound === CompletionSound.GLASS ? "glass" : s?.completionSound === CompletionSound.OFF ? "off" : "bubble";
}

const APP_ICONS: Record<AppIconStyle, AppIcon> = {
  plastic: AppIcon.PLASTIC,
  realistic: AppIcon.REALISTIC,
  standard: AppIcon.STANDARD,
};

export function isAppIconStyle(v: unknown): v is AppIconStyle {
  return typeof v === "string" && Object.hasOwn(APP_ICONS, v);
}

/** UNSPECIFIED (and an unknown value) reads as the default, Plastic. */
function appIconStyle(s: UserSettings | undefined): AppIconStyle {
  return s?.appIcon === AppIcon.REALISTIC ? "realistic" : s?.appIcon === AppIcon.STANDARD ? "standard" : "plastic";
}

/** The row's `cursor_size` as a choice. */
export type MascotLightingChoice = "classic" | "soft";

const MASCOT_LIGHTINGS: Record<MascotLightingChoice, MascotLighting> = {
  classic: MascotLighting.CLASSIC,
  soft: MascotLighting.SOFT,
};

export function isMascotLightingChoice(v: unknown): v is MascotLightingChoice {
  return v === "classic" || v === "soft";
}

/** The row's `weather`: Off (also UNSPECIFIED), By day, By day and hour. */
export type WeatherChoice = "off" | "day" | "hours";

const WEATHERS: Record<WeatherChoice, WeatherMode> = {
  off: WeatherMode.OFF,
  day: WeatherMode.DAY,
  hours: WeatherMode.DAY_AND_HOUR,
};

export function isWeatherChoice(v: unknown): v is WeatherChoice {
  return typeof v === "string" && Object.hasOwn(WEATHERS, v);
}

/** The row's `temperature_unit`: Auto (also UNSPECIFIED) follows the locale. */
export type TemperatureUnitChoice = "auto" | "c" | "f";

const TEMPERATURE_UNITS: Record<TemperatureUnitChoice, TemperatureUnit> = {
  auto: TemperatureUnit.AUTO,
  c: TemperatureUnit.CELSIUS,
  f: TemperatureUnit.FAHRENHEIT,
};

export function isTemperatureUnitChoice(v: unknown): v is TemperatureUnitChoice {
  return typeof v === "string" && Object.hasOwn(TEMPERATURE_UNITS, v);
}

/** The forecast's place: a display name and where (about 1 km: two decimals, as the server stores it). */
export interface WeatherPlace {
  name: string;
  lat: number;
  lon: number;
}

/** The longest place name, in code points (the server's limit). */
export const WEATHER_PLACE_MAX = 100;

export type CursorSizeChoice = "off" | "small" | "medium" | "big";

const CURSOR_SIZES: Record<CursorSizeChoice, CursorSize> = {
  off: CursorSize.OFF,
  small: CursorSize.SMALL,
  medium: CursorSize.MEDIUM,
  big: CursorSize.BIG,
};

export function isCursorSizeChoice(v: unknown): v is CursorSizeChoice {
  return typeof v === "string" && Object.hasOwn(CURSOR_SIZES, v);
}

/** UNSPECIFIED (and an unknown value) reads as the default, Medium. */
function cursorSizeChoice(s: UserSettings | undefined): CursorSizeChoice {
  return s?.cursorSize === CursorSize.OFF
    ? "off"
    : s?.cursorSize === CursorSize.SMALL
      ? "small"
      : s?.cursorSize === CursorSize.BIG
        ? "big"
        : "medium";
}

export function isTimeFormatChoice(v: unknown): v is TimeFormatChoice {
  return typeof v === "string" && Object.hasOwn(FORMATS, v);
}

/** The user's preferences; the defaults (the week start from the locale) while there is no row (or no user) yet. */
export function preferences(engine: Pick<SyncEngine, "settingsOf">, userId: string | undefined): Preferences {
  const s = userId === undefined ? undefined : engine.settingsOf(userId);
  return {
    weekStart: s && s.weekStart > 0 ? s.weekStart : localeWeekStart(),
    hour12: s?.timeFormat === TimeFormat.H12, // 24-hour unless chosen otherwise
    defaultDurationMin: s && isDefaultDuration(s.defaultDurationMin) ? s.defaultDurationMin : DEFAULT_DURATION_MIN,
    titleCase: s?.titleCase ?? false,
    hideCompleted: s?.hideCompleted ?? true, // a new user's default, as the server's row (UX polish 4)
    completionSound: completionSoundChoice(s),
    highlightWeekends: s?.highlightWeekends ?? false,
    celebrations: !(s?.celebrationsOff ?? false),
    dayProgressTodayOnly: s?.dayProgressTodayOnly ?? false,
    motto: s?.motto ?? "",
    showMotto: !(s?.mottoHidden ?? false),
    hideNotes: s?.hideNotes ?? false,
    hideCompletedSubtasks: s?.hideCompletedSubtasks ?? false,
    theme: { theme: s?.theme ?? "", light: s?.themeLight ?? "", dark: s?.themeDark ?? "" },
    cursorSize: cursorSizeChoice(s),
    appIcon: appIconStyle(s),
    mascot: !(s?.mascotOff ?? false),
    mascotSounds: !(s?.mascotSoundsOff ?? false),
    mascotLighting: s?.mascotLighting === MascotLighting.CLASSIC ? "classic" : "soft",
    night: nightOf(s),
    weather: s?.weather === WeatherMode.DAY ? "day" : s?.weather === WeatherMode.DAY_AND_HOUR ? "hours" : "off",
    weatherPlace: s !== undefined && s.weatherPlace !== "" ? { name: s.weatherPlace, lat: s.weatherLat, lon: s.weatherLon } : null,
    temperatureUnit: s?.temperatureUnit === TemperatureUnit.CELSIUS ? "c" : s?.temperatureUnit === TemperatureUnit.FAHRENHEIT ? "f" : "auto",
    onboardingDone: !(s?.onboardingPending ?? false),
    deleteKey: s?.deleteNeedsMod ? "mod" : "plain",
    weeklyReport: !(s?.weeklyReportOff ?? false),
    strongerGrid: s?.strongerGrid ?? false,
    tabNavigation: !(s?.tabNavigationOff ?? false),
    language: languageChoice(s?.language),
    navHidden: !lifePagesOn(s),
    assistantsSee: { money: s?.assistantsMoney ?? false, journal: s?.assistantsJournal ?? false },
  };
}

/** The stored night; a range that breaks the rule (an unset or half-written one) shows the default. */
function nightOf(s: UserSettings | undefined): Preferences["night"] {
  const ok = s !== undefined && validNight(s.nightStartMin, s.nightEndMin);
  return { hidden: s?.nightHidden ?? false, start: ok ? s.nightStartMin : DEFAULT_NIGHT_START, end: ok ? s.nightEndMin : DEFAULT_NIGHT_END };
}

/** 0 = follow the locale, 1 Monday … 7 Sunday. */
export function isWeekStart(day: number): boolean {
  return Number.isInteger(day) && day >= 0 && day <= 7;
}

/** 5-1440 minutes in steps of 5, as the server validates. */
export function isDefaultDuration(min: number): boolean {
  return Number.isInteger(min) && min >= MIN_DURATION && min <= MAX_DURATION && min % DURATION_STEP === 0;
}

/** "15 min", "1 h", "1 h 30 min". */
export function durationLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return t("{m} min", { m });
  return m === 0 ? t("{h} h", { h }) : t("{h} h {m} min", { h, m });
}

type SettingsInit = Omit<Partial<UserSettings>, "$typeName" | "$unknown">;

function update(s: UserSettings, fields: SettingsInit, paths: string[]): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: s.id,
    entity: EntityKind.USER_SETTINGS,
    op: Op.UPDATE,
    patch: { case: "userSettings", value: create(UserSettingsSchema, { id: s.id, ...fields }) },
    mask: { paths },
  });
}

/** `day` 0 follows the locale. Nothing when unchanged or not 0-7. */
export function setWeekStart(s: UserSettings, day: number): Mutation | null {
  if (!isWeekStart(day) || s.weekStart === day) return null;
  return update(s, { weekStart: day }, ["week_start"]);
}

/** Nothing when unchanged (UNSPECIFIED is already 24-hour). */
export function setTimeFormat(s: UserSettings, choice: TimeFormatChoice): Mutation | null {
  if (!isTimeFormatChoice(choice)) return null;
  if ((s.timeFormat === TimeFormat.H12) === (choice === "12h")) return null;
  return update(s, { timeFormat: FORMATS[choice] }, ["time_format"]);
}

/** Nothing when unchanged or not 5-1440 in steps of 5. */
export function setDefaultDuration(s: UserSettings, min: number): Mutation | null {
  if (!isDefaultDuration(min) || s.defaultDurationMin === min) return null;
  return update(s, { defaultDurationMin: min }, ["default_duration_min"]);
}

/** M5c A5, A39: the zone all-day reminders fire on. Nothing when unchanged or not a name the server accepts (`isZoneName`). */
export function setTimeZone(s: UserSettings, zone: string): Mutation | null {
  if (!isZoneName(zone) || s.timezone === zone) return null;
  return update(s, { timezone: zone }, ["timezone"]);
}

/** M5c A4: the default reminders of one kind, canonical. Nothing when unchanged, invalid or of the other kind. */
export function setDefaultReminders(s: UserSettings, kind: ReminderKind, list: readonly Reminder[]): Mutation | null {
  const next = canonical(list);
  if (next === null || next.some((r) => r.kind !== kind)) return null;
  const timed = kind === "timed";
  if (sameReminders(next, remindersOf(timed ? s.defaultRemindersTimed : s.defaultRemindersAllDay))) return null;
  return timed
    ? update(s, { defaultRemindersTimed: toPb(next) }, ["default_reminders_timed"])
    : update(s, { defaultRemindersAllDay: toPb(next) }, ["default_reminders_all_day"]);
}

/** Nothing when unchanged. */
export function setTitleCase(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.titleCase === on) return null;
  return update(s, { titleCase: on }, ["title_case"]);
}

/** Nothing when unchanged. */
export function setHideCompleted(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.hideCompleted === on) return null;
  return update(s, { hideCompleted: on }, ["hide_completed"]);
}

/** Nothing when unchanged. */
export function setHighlightWeekends(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.highlightWeekends === on) return null;
  return update(s, { highlightWeekends: on }, ["highlight_weekends"]);
}

/** Nothing when unchanged. */
export function setStrongerGrid(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.strongerGrid === on) return null;
  return update(s, { strongerGrid: on }, ["stronger_grid"]);
}

/** Nothing when unchanged. */
export function setDayProgressTodayOnly(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.dayProgressTodayOnly === on) return null;
  return update(s, { dayProgressTodayOnly: on }, ["day_progress_today_only"]);
}

/** Nothing when unchanged. */
export function setCelebrations(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.celebrationsOff === !on) return null;
  return update(s, { celebrationsOff: !on }, ["celebrations_off"]);
}

/** Nothing when unchanged. */
export function setNightHidden(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.nightHidden === on) return null;
  return update(s, { nightHidden: on }, ["night_hidden"]);
}

/** Both ends in one mutation, never one alone, so no client makes a half range; nothing when unchanged or `!validNight`. */
export function setNightHours(s: UserSettings, start: number, end: number): Mutation | null {
  if (!validNight(start, end) || (s.nightStartMin === start && s.nightEndMin === end)) return null;
  return update(s, { nightStartMin: start, nightEndMin: end }, ["night_start_min", "night_end_min"]);
}

/** Nothing when unchanged. */
export function setHideNotes(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.hideNotes === on) return null;
  return update(s, { hideNotes: on }, ["hide_notes"]);
}

/** The weekly report e-mail on or off (the row stores `weekly_report_off`); nothing when unchanged. */
export function setWeeklyReport(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.weeklyReportOff === !on) return null;
  return update(s, { weeklyReportOff: !on }, ["weekly_report_off"]);
}

/** The UI's language, `""` for this device's; nothing when unchanged or not one of ours. */
export function setLanguage(s: UserSettings, language: LangChoice): Mutation | null {
  if (languageChoice(language) !== language || s.language === language) return null;
  return update(s, { language }, ["language"]);
}

/** `Tab` on the main screen on or off (the row stores `tab_navigation_off`); nothing when unchanged. */
export function setTabNavigation(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.tabNavigationOff === !on) return null;
  return update(s, { tabNavigationOff: !on }, ["tab_navigation_off"]);
}

/** Whether the life pages stand beside the calendar: the person's switch, and until it is touched the site's default (ADR 0111). */
const lifePagesOn = (s: UserSettings | undefined): boolean => (s === undefined || s.lifePages === LifePages.UNSPECIFIED ? site.lifePages : s.lifePages === LifePages.ON);

/** The life pages and their side menu hidden or shown; nothing when they are already. */
export function setNavHidden(s: UserSettings, hidden: boolean): Mutation | null {
  return lifePagesOn(s) !== hidden ? null : update(s, { lifePages: hidden ? LifePages.OFF : LifePages.ON }, ["life_pages"]);
}

/** Opens a page to AI assistants, or closes it; nothing when unchanged or not such a page. */
export function setAssistantsSee(s: UserSettings, page: PrivatePage, on: boolean): Mutation | null {
  if (!isPrivatePage(page) || typeof on !== "boolean") return null;
  if (page === "money") return s.assistantsMoney === on ? null : update(s, { assistantsMoney: on }, ["assistants_money"]);
  return s.assistantsJournal === on ? null : update(s, { assistantsJournal: on }, ["assistants_journal"]);
}

export function setDeleteKey(s: UserSettings, key: DeleteKeyChoice): Mutation | null {
  if (!isDeleteKeyChoice(key) || s.deleteNeedsMod === (key === "mod")) return null;
  return update(s, { deleteNeedsMod: key === "mod" }, ["delete_needs_mod"]);
}

/** Nothing when unchanged. */
export function setHideCompletedSubtasks(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.hideCompletedSubtasks === on) return null;
  return update(s, { hideCompletedSubtasks: on }, ["hide_completed_subtasks"]);
}

export function setShowMotto(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.mottoHidden === !on) return null;
  return update(s, { mottoHidden: !on }, ["motto_hidden"]);
}

/** The longest motto, in code points (the server's `maxMottoRunes`). */
export const MOTTO_MAX = 120;

/** A motto as stored: line breaks become one space, trimmed, cut to `MOTTO_MAX` code points (the end trimmed again). */
export function normalizeMotto(text: string): string {
  const line = text.replace(/\r\n|\r|\n/g, " ").trim();
  return [...line].slice(0, MOTTO_MAX).join("").trimEnd();
}

/** The normalised motto; nothing when unchanged. */
export function setMotto(s: UserSettings, text: string): Mutation | null {
  if (typeof text !== "string") return null;
  const motto = normalizeMotto(text);
  if (motto === s.motto) return null;
  return update(s, { motto }, ["motto"]);
}

/** How many goals the top bar holds (ADR 0090; the server's `maxPinnedGoals`). */
export const PINNED_GOALS_MAX = 3;

/**
 * The ids of the goals pinned to the top bar, in their order (goals spec §4.5, ADR 0090). `pinned_goal_id` is the first of
 * the list; when it is not, an older client wrote it alone (or the row is older than the list): then it alone counts.
 */
export function pinnedGoalIds(s: Pick<UserSettings, "pinnedGoalId" | "pinnedGoalIds"> | undefined): readonly string[] {
  if (s === undefined) return [];
  if ((s.pinnedGoalIds[0] ?? "") === s.pinnedGoalId) return s.pinnedGoalIds;
  return s.pinnedGoalId === "" ? [] : [s.pinnedGoalId];
}

/** The goals pinned to the top bar (a preference: `goal.pin` and `goal.unpin` are `undo: false`), both fields at once. */
export function setPinnedGoals(s: UserSettings, ids: readonly string[]): Mutation {
  return update(s, { pinnedGoalId: ids[0] ?? "", pinnedGoalIds: [...ids] }, ["pinned_goal_id", "pinned_goal_ids"]);
}

/** Nothing when unchanged or not a known sound. */
export function setCompletionSound(s: UserSettings, choice: CompletionSoundChoice): Mutation | null {
  if (!isCompletionSoundChoice(choice)) return null;
  const completionSound = SOUNDS[choice];
  if (s.completionSound === completionSound) return null;
  return update(s, { completionSound }, ["completion_sound"]);
}

/** Nothing when unchanged or not a known style. */
export function setAppIcon(s: UserSettings, style: AppIconStyle): Mutation | null {
  if (!isAppIconStyle(style)) return null;
  const appIcon = APP_ICONS[style];
  if (s.appIcon === appIcon) return null;
  return update(s, { appIcon }, ["app_icon"]);
}

/** Nothing when unchanged or not a known size. */
export function setCursorSize(s: UserSettings, choice: CursorSizeChoice): Mutation | null {
  if (!isCursorSizeChoice(choice)) return null;
  const cursorSize = CURSOR_SIZES[choice];
  if (s.cursorSize === cursorSize) return null;
  return update(s, { cursorSize }, ["cursor_size"]);
}

/** The mascot shown or not (the row stores `mascot_off`); nothing when unchanged. */
export function setMascot(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.mascotOff === !on) return null;
  return update(s, { mascotOff: !on }, ["mascot_off"]);
}

/** Marks the welcome tour closed (onboarding spec §5): clears `onboarding_pending`, never sets it; nothing when not pending. */
export function setOnboardingDone(s: UserSettings, done: boolean): Mutation | null {
  if (done !== true || !s.onboardingPending) return null;
  return update(s, { onboardingPending: false }, ["onboarding_pending"]);
}

/** The Lifetime offer has shown itself to the account (owner 2026-12-23): sets `lifetime_offer_seen`, never clears it; nothing when set. */
export function setLifetimeOfferSeen(s: UserSettings): Mutation | null {
  return s.lifetimeOfferSeen ? null : update(s, { lifetimeOfferSeen: true }, ["lifetime_offer_seen"]);
}

/** The mascot's sounds on or off (the row stores `mascot_sounds_off`); nothing when unchanged. */
export function setMascotSounds(s: UserSettings, on: boolean): Mutation | null {
  if (typeof on !== "boolean" || s.mascotSoundsOff === !on) return null;
  return update(s, { mascotSoundsOff: !on }, ["mascot_sounds_off"]);
}

/** Nothing when unchanged or not a known lighting. */
export function setMascotLighting(s: UserSettings, choice: MascotLightingChoice): Mutation | null {
  if (!isMascotLightingChoice(choice)) return null;
  const mascotLighting = MASCOT_LIGHTINGS[choice];
  if (s.mascotLighting === mascotLighting) return null;
  return update(s, { mascotLighting }, ["mascot_lighting"]);
}

/** Nothing when unchanged or not a known mode. */
export function setWeather(s: UserSettings, choice: WeatherChoice): Mutation | null {
  if (!isWeatherChoice(choice)) return null;
  const weather = WEATHERS[choice];
  // UNSPECIFIED reads as Off, yet choosing Off still writes it.
  if (s.weather === weather) return null;
  return update(s, { weather }, ["weather"]);
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Place, lat and lon in one masked UPDATE (lat and lon rounded to 2 decimals); `null` clears to "", 0, 0. Nothing when unchanged or out of range. */
export function setWeatherPlace(s: UserSettings, place: WeatherPlace | null): Mutation | null {
  let weatherPlace = "";
  let weatherLat = 0;
  let weatherLon = 0;
  if (place !== null) {
    const name = typeof place.name === "string" ? place.name.trim() : "";
    const lat = round2(place.lat);
    const lon = round2(place.lon);
    if (name === "" || [...name].length > WEATHER_PLACE_MAX) return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    weatherPlace = name;
    weatherLat = lat;
    weatherLon = lon;
  }
  if (s.weatherPlace === weatherPlace && s.weatherLat === weatherLat && s.weatherLon === weatherLon) return null;
  return update(s, { weatherPlace, weatherLat, weatherLon }, ["weather_place", "weather_lat", "weather_lon"]);
}

/** Nothing when unchanged or not a known unit. */
export function setTemperatureUnit(s: UserSettings, unit: TemperatureUnitChoice): Mutation | null {
  if (!isTemperatureUnitChoice(unit)) return null;
  const temperatureUnit = TEMPERATURE_UNITS[unit];
  if (s.temperatureUnit === temperatureUnit) return null;
  return update(s, { temperatureUnit }, ["temperature_unit"]);
}

/** A theme id as the server accepts it: 1-32 characters of a-z, 0-9 and - (no catalog check). */
export function isThemeIdSyntax(id: unknown): id is string {
  return typeof id === "string" && /^[a-z0-9-]{1,32}$/.test(id);
}

/** The Single theme; nothing when unchanged or malformed (`""`, Match system, is `setThemeMatchSystem`). */
export function setTheme(s: UserSettings, id: string): Mutation | null {
  if (!isThemeIdSyntax(id) || s.theme === id) return null;
  return update(s, { theme: id }, ["theme"]);
}

/** Match system (`theme = ""`), keeping its picks; nothing when already. */
export function setThemeMatchSystem(s: UserSettings): Mutation | null {
  if (s.theme === "") return null;
  return update(s, { theme: "" }, ["theme"]);
}

/**
 * Match system's pick for one scheme. On a Single theme it also switches to Match system in the same mutation:
 * a pick that changes nothing on screen would look broken (themes spec, Commands). Nothing when unchanged.
 */
export function setThemePick(s: UserSettings, scheme: "light" | "dark", id: string): Mutation | null {
  if (!isThemeIdSyntax(id)) return null;
  const field = scheme === "light" ? "themeLight" : "themeDark";
  const same = s[field] === id;
  if (same && s.theme === "") return null;
  const paths = same ? [] : [scheme === "light" ? "theme_light" : "theme_dark"];
  if (s.theme !== "") paths.push("theme");
  return update(s, { [field]: id, theme: "" }, paths);
}
