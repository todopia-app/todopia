import { describe, expect, it } from "vitest";
import { AppIcon, CompletionSound, CursorSize, EntityKind, MascotLighting, Op, TemperatureUnit, TimeFormat, WeatherMode, type UserSettings } from "../core/pb/todopia/sync/v1/entities_pb";
import { localeWeekStart } from "../core/time";
import {
  DEFAULT_DURATION_MIN,
  durationLabel,
  isCompletionSoundChoice,
  isDefaultDuration,
  isTimeFormatChoice,
  preferences,
  setDefaultDuration,
  setLanguage,
  setDefaultReminders,
  setTimeFormat,
  setTimeZone,
  setCompletionSound,
  setAppIcon,
  setCursorSize,
  setHideCompleted,
  setHideNotes,
  setNightHidden,
  setNightHours,
  setHideCompletedSubtasks,
  setHighlightWeekends,
  setStrongerGrid,
  setLifetimeOfferSeen,
  setTabNavigation,
  setAssistantsSee,
  setCelebrations,
  setMascot,
  setOnboardingDone,
  setMascotSounds,
  setMascotLighting,
  setWeather,
  setWeatherPlace,
  setTemperatureUnit,
  isMascotLightingChoice,
  setShowMotto,
  setDayProgressTodayOnly,
  setMotto,
  pinnedGoalIds,
  setPinnedGoals,
  normalizeMotto,
  MOTTO_MAX,
  setTitleCase,
  setWeekStart,
  isThemeIdSyntax,
  setTheme,
  setThemeMatchSystem,
  setThemePick,
} from "./settings";
import { fakeEngine } from "../../../test/commands-fixtures";
import { reminder, reminders, settings } from "../../../test/sync-fixtures";
import { remindersOf } from "./reminders";

const paths = (m: { mask?: { paths: string[] } }) => [...(m.mask?.paths ?? [])].sort();

describe("preferences", () => {
  it("is the locale defaults while no row is loaded", () => {
    const e = fakeEngine();
    expect(preferences(e, "u1")).toEqual({
      weekStart: localeWeekStart(),
      hour12: false,
      defaultDurationMin: DEFAULT_DURATION_MIN,
      titleCase: false,
      hideCompleted: true,
      completionSound: "bubble",
      highlightWeekends: false,
      celebrations: true,
      dayProgressTodayOnly: false,
      motto: "",
      showMotto: true,
      hideNotes: false,
      hideCompletedSubtasks: false,
      theme: { theme: "", light: "", dark: "" },
      cursorSize: "medium",
      appIcon: "plastic",
      assistantsSee: { money: false, journal: false },
      mascot: true,
      mascotSounds: true,
      mascotLighting: "soft",
      night: { hidden: false, start: 1380, end: 420 },
      weather: "off",
      weatherPlace: null,
      temperatureUnit: "auto",
      onboardingDone: true,
      deleteKey: "plain",
      weeklyReport: true,
      strongerGrid: false,
      tabNavigation: true,
      language: "",
      navHidden: false,
    });
    expect(preferences(e, undefined).weekStart).toBe(localeWeekStart());
  });

  it("lets an explicit row win", () => {
    const e = fakeEngine({
      settings: [settings("s1", "u1", { weekStart: 7, timeFormat: TimeFormat.H12, defaultDurationMin: 90 })],
    });
    expect(preferences(e, "u1")).toEqual({ weekStart: 7, hour12: true, defaultDurationMin: 90, titleCase: false, hideCompleted: false, completionSound: "bubble", highlightWeekends: false, celebrations: true, dayProgressTodayOnly: false, motto: "", showMotto: true, hideNotes: false, hideCompletedSubtasks: false, theme: { theme: "", light: "", dark: "" }, cursorSize: "medium", appIcon: "plastic", mascot: true, mascotSounds: true, mascotLighting: "soft", night: { hidden: false, start: 1380, end: 420 }, weather: "off", weatherPlace: null, temperatureUnit: "auto", onboardingDone: true, deleteKey: "plain", weeklyReport: true, strongerGrid: false, tabNavigation: true, language: "", navHidden: false, assistantsSee: { money: false, journal: false } });
    const h24 = fakeEngine({ settings: [settings("s1", "u1", { weekStart: 3, timeFormat: TimeFormat.H24 })] });
    expect(preferences(h24, "u1")).toMatchObject({ weekStart: 3, hour12: false });
  });

  it("fills an unspecified week start from the locale; an unspecified time format is 24-hour", () => {
    const e = fakeEngine({ settings: [settings("s1", "u1", { weekStart: 0, timeFormat: TimeFormat.UNSPECIFIED })] });
    expect(preferences(e, "u1")).toMatchObject({ weekStart: localeWeekStart(), hour12: false });
  });

  it("uses the default duration for a row whose value is not valid", () => {
    for (const bad of [0, 7, 1445]) {
      const e = fakeEngine({ settings: [settings("s1", "u1", { defaultDurationMin: bad })] });
      expect(preferences(e, "u1").defaultDurationMin).toBe(DEFAULT_DURATION_MIN);
    }
  });

  it("reads title case from the row; off without one", () => {
    expect(preferences(fakeEngine(), "u1").titleCase).toBe(false);
    const on = fakeEngine({ settings: [settings("s1", "u1", { titleCase: true })] });
    expect(preferences(on, "u1").titleCase).toBe(true);
    expect(preferences(on, "u2").titleCase).toBe(false);
  });

  it("reads hide completed from the row; on without one (a new user's default)", () => {
    expect(preferences(fakeEngine(), "u1").hideCompleted).toBe(true);
    const off = fakeEngine({ settings: [settings("s1", "u1", { hideCompleted: false })] });
    expect(preferences(off, "u1").hideCompleted).toBe(false);
    expect(preferences(off, "u2").hideCompleted).toBe(true);
  });

  it("reads the completion sound from the row; Bubble without one or when unspecified", () => {
    expect(preferences(fakeEngine(), "u1").completionSound).toBe("bubble");
    const read = (completionSound: CompletionSound) =>
      preferences(fakeEngine({ settings: [settings("s1", "u1", { completionSound })] }), "u1").completionSound;
    expect(read(CompletionSound.BUBBLE)).toBe("bubble");
    expect(read(CompletionSound.GLASS)).toBe("glass");
    expect(read(CompletionSound.OFF)).toBe("off");
    expect(read(CompletionSound.UNSPECIFIED)).toBe("bubble");
    expect(preferences(fakeEngine({ settings: [settings("s1", "u1", { completionSound: CompletionSound.OFF })] }), "u2").completionSound).toBe("bubble");
  });

  it("ignores another user's row", () => {
    const e = fakeEngine({ settings: [settings("s1", "u2", { weekStart: 7 })] });
    expect(preferences(e, "u1").weekStart).toBe(localeWeekStart());
  });
});

describe("builders", () => {
  const row = settings("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H24, defaultDurationMin: 60 });

  it("setWeekStart is a one-field UPDATE", () => {
    const m = setWeekStart(row, 7)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.USER_SETTINGS);
    expect(m.id).toBe("s1");
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["week_start"]);
    expect(m.patch.case === "userSettings" && m.patch.value.weekStart).toBe(7);
    expect(setWeekStart(row, 0)).not.toBeNull();
  });

  it("setWeekStart is nothing when unchanged or invalid", () => {
    expect(setWeekStart(row, 1)).toBeNull();
    for (const bad of [-1, 8, 1.5, Number.NaN]) expect(setWeekStart(row, bad)).toBeNull();
  });

  it("setTimeFormat maps the choice and is nothing when unchanged", () => {
    const m = setTimeFormat(row, "12h")!;
    expect(paths(m)).toEqual(["time_format"]);
    expect(m.patch.case === "userSettings" && m.patch.value.timeFormat).toBe(TimeFormat.H12);
    expect(setTimeFormat(row, "24h")).toBeNull();
    expect(setTimeFormat(settings("s2", "u1"), "24h")).toBeNull(); // UNSPECIFIED is already 24-hour
    const back = setTimeFormat(settings("s3", "u1", { timeFormat: TimeFormat.H12 }), "24h")!;
    expect(back.patch.case === "userSettings" && back.patch.value.timeFormat).toBe(TimeFormat.H24);
  });

  it("setTimeFormat rejects a value that is not a choice", () => {
    for (const bad of ["toString", "constructor", "bogus", "", "locale"]) expect(setTimeFormat(row, bad as "24h")).toBeNull();
    expect(isTimeFormatChoice("12h") && isTimeFormatChoice("24h")).toBe(true);
    expect(isTimeFormatChoice("locale") || isTimeFormatChoice("toString") || isTimeFormatChoice(undefined) || isTimeFormatChoice(2)).toBe(false);
  });

  it("setDefaultDuration needs 5-1440 in steps of 5", () => {
    const m = setDefaultDuration(row, 90)!;
    expect(paths(m)).toEqual(["default_duration_min"]);
    expect(m.patch.case === "userSettings" && m.patch.value.defaultDurationMin).toBe(90);
    expect(setDefaultDuration(row, 60)).toBeNull();
    for (const bad of [0, 4, 7, 1445, 1.5, Number.NaN, -5]) expect(setDefaultDuration(row, bad)).toBeNull();
    expect(setDefaultDuration(row, 5)).not.toBeNull();
    expect(setDefaultDuration(row, 1440)).not.toBeNull();
  });

  it("setTitleCase is a one-field UPDATE and nothing when unchanged", () => {
    const m = setTitleCase(row, true)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.USER_SETTINGS);
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["title_case"]);
    expect(m.patch.case === "userSettings" && m.patch.value.titleCase).toBe(true);
    expect(setTitleCase(row, false)).toBeNull();
    const on = settings("s2", "u1", { titleCase: true });
    expect(setTitleCase(on, true)).toBeNull();
    const off = setTitleCase(on, false)!;
    expect(off.patch.case === "userSettings" && off.patch.value.titleCase).toBe(false);
    expect(paths(off)).toEqual(["title_case"]);
    expect(setTitleCase(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("setHideCompleted is a one-field UPDATE and nothing when unchanged", () => {
    const m = setHideCompleted(row, true)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.USER_SETTINGS);
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["hide_completed"]);
    expect(m.patch.case === "userSettings" && m.patch.value.hideCompleted).toBe(true);
    expect(setHideCompleted(row, false)).toBeNull();
    const on = settings("s2", "u1", { hideCompleted: true });
    expect(setHideCompleted(on, true)).toBeNull();
    const off = setHideCompleted(on, false)!;
    expect(off.patch.case === "userSettings" && off.patch.value.hideCompleted).toBe(false);
    expect(setHideCompleted(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("night: defaults without a row, follows the row, and falls back to the default range when the stored one is invalid", () => {
    expect(preferences(fakeEngine(), "u1").night).toEqual({ hidden: false, start: 1380, end: 420 });
    const on = settings("s2", "u1", { nightHidden: true, nightStartMin: 60, nightEndMin: 420 });
    expect(preferences(fakeEngine({ settings: [on] }), "u1").night).toEqual({ hidden: true, start: 60, end: 420 });
    for (const [a, b] of [[0, 0], [60, 60], [60, 90], [1380, 400]]) {
      const bad = settings("s3", "u1", { nightHidden: true, nightStartMin: a, nightEndMin: b });
      expect(preferences(fakeEngine({ settings: [bad] }), "u1").night).toEqual({ hidden: true, start: 1380, end: 420 });
    }
  });

  it("setNightHidden is a one-field UPDATE and nothing when unchanged", () => {
    const m = setNightHidden(row, true)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["night_hidden"]);
    expect(m.patch.case === "userSettings" && m.patch.value.nightHidden).toBe(true);
    expect(setNightHidden(row, false)).toBeNull();
    expect(setNightHidden(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("setNightHours always writes both ends; nothing when unchanged or invalid", () => {
    const m = setNightHours(row, 60, 420)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["night_end_min", "night_start_min"]);
    expect(m.patch.case === "userSettings" && [m.patch.value.nightStartMin, m.patch.value.nightEndMin]).toEqual([60, 420]);
    const same = settings("s2", "u1", { nightStartMin: 60, nightEndMin: 420 });
    expect(setNightHours(same, 60, 420)).toBeNull();
    // One end changed still writes both.
    expect(paths(setNightHours(same, 60, 480)!)).toEqual(["night_end_min", "night_start_min"]);
    for (const [a, b] of [[60, 60], [60, 90], [61, 420], [-15, 420], [60, 1440], [0, 1100]]) {
      expect(setNightHours(row, a!, b!)).toBeNull();
    }
    expect(setNightHours(row, "1" as unknown as number, 420)).toBeNull();
  });

  it("hideNotes is off without a row and follows it; setHideNotes is a one-field UPDATE and nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").hideNotes).toBe(false);
    const m = setHideNotes(row, true)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["hide_notes"]);
    expect(m.patch.case === "userSettings" && m.patch.value.hideNotes).toBe(true);
    expect(setHideNotes(row, false)).toBeNull();
    const on = settings("s2", "u1", { hideNotes: true });
    expect(preferences(fakeEngine({ settings: [on] }), "u1").hideNotes).toBe(true);
    expect(setHideNotes(on, true)).toBeNull();
    expect(setHideNotes(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("hideCompletedSubtasks is off (closed subtasks shown) without a row and follows it; its setter is a one-field UPDATE", () => {
    expect(preferences(fakeEngine(), "u1").hideCompletedSubtasks).toBe(false);
    const m = setHideCompletedSubtasks(row, true)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["hide_completed_subtasks"]);
    expect(m.patch.case === "userSettings" && m.patch.value.hideCompletedSubtasks).toBe(true);
    expect(setHideCompletedSubtasks(row, false)).toBeNull();
    const on = settings("s2", "u1", { hideCompletedSubtasks: true });
    expect(preferences(fakeEngine({ settings: [on] }), "u1").hideCompletedSubtasks).toBe(true);
    expect(setHideCompletedSubtasks(on, true)).toBeNull();
    expect(setHideCompletedSubtasks(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("highlightWeekends is off without a row and follows the row; setHighlightWeekends is a one-field UPDATE and nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").highlightWeekends).toBe(false);
    const on = settings("s2", "u1", { highlightWeekends: true });
    expect(preferences(fakeEngine({ settings: [on] }), "u1").highlightWeekends).toBe(true);
    const m = setHighlightWeekends(row, true)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["highlight_weekends"]);
    expect(m.patch.case === "userSettings" && m.patch.value.highlightWeekends).toBe(true);
    expect(setHighlightWeekends(row, false)).toBeNull();
    expect(setHighlightWeekends(on, true)).toBeNull();
    const off = setHighlightWeekends(on, false)!;
    expect(off.patch.case === "userSettings" && off.patch.value.highlightWeekends).toBe(false);
    expect(setHighlightWeekends(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("strongerGrid is off without a row and follows the row; setStrongerGrid is a one-field UPDATE and nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").strongerGrid).toBe(false);
    const on = settings("s2", "u1", { strongerGrid: true });
    expect(preferences(fakeEngine({ settings: [on] }), "u1").strongerGrid).toBe(true);
    const m = setStrongerGrid(row, true)!;
    expect(m.op).toBe(Op.UPDATE);
    expect(paths(m)).toEqual(["stronger_grid"]);
    expect(m.patch.case === "userSettings" && m.patch.value.strongerGrid).toBe(true);
    expect(setStrongerGrid(row, false)).toBeNull();
    expect(setStrongerGrid(on, true)).toBeNull();
    const off = setStrongerGrid(on, false)!;
    expect(off.patch.case === "userSettings" && off.patch.value.strongerGrid).toBe(false);
    expect(setStrongerGrid(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("day progress rings every day without a row and follows day_progress_today_only; setDayProgressTodayOnly writes it, nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").dayProgressTodayOnly).toBe(false);
    const only = settings("s2", "u1", { dayProgressTodayOnly: true });
    expect(preferences(fakeEngine({ settings: [only] }), "u1").dayProgressTodayOnly).toBe(true);
    const m = setDayProgressTodayOnly(row, true)!;
    expect(paths(m)).toEqual(["day_progress_today_only"]);
    expect(m.patch.case === "userSettings" && m.patch.value.dayProgressTodayOnly).toBe(true);
    expect(setDayProgressTodayOnly(row, false)).toBeNull();
    expect(setDayProgressTodayOnly(only, true)).toBeNull();
    const back = setDayProgressTodayOnly(only, false)!;
    expect(back.patch.case === "userSettings" && back.patch.value.dayProgressTodayOnly).toBe(false);
    expect(setDayProgressTodayOnly(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("normalizeMotto joins lines with one space, trims, and cuts to MOTTO_MAX code points", () => {
    expect(MOTTO_MAX).toBe(120);
    expect(normalizeMotto("  a\nb\r\nc\rd  ")).toBe("a b c d");
    const emoji = normalizeMotto("🙂".repeat(130));
    expect([...emoji].length).toBe(120);
    expect(emoji).toBe("🙂".repeat(120));
    expect(normalizeMotto("x".repeat(119) + " yz")).toBe("x".repeat(119));
    expect(normalizeMotto("   ")).toBe("");
  });

  it("the motto is empty without a row and the row's otherwise; setMotto writes it normalised, nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").motto).toBe("");
    const a = settings("s2", "u1", { motto: "a" });
    expect(preferences(fakeEngine({ settings: [a] }), "u1").motto).toBe("a");
    expect(setMotto(a, " a ")).toBeNull();
    const m = setMotto(row, "  not to win\nbut not to lose ")!;
    expect(paths(m)).toEqual(["motto"]);
    expect(m.patch.case === "userSettings" && m.patch.value.motto).toBe("not to win but not to lose");
    const cleared = setMotto(a, "")!;
    expect(cleared.patch.case === "userSettings" && cleared.patch.value.motto).toBe("");
    expect(setMotto(row, 7 as unknown as string)).toBeNull();
  });

  it("setPinnedGoals writes the list and its first goal, the two fields together (ADR 0090); none unpins", () => {
    const s = settings("s2", "u1", { pinnedGoalId: "g1", pinnedGoalIds: ["g1"] });
    const m = setPinnedGoals(s, ["g2", "g1"]);
    expect(m.mask?.paths).toEqual(["pinned_goal_id", "pinned_goal_ids"]);
    expect(m.patch.case === "userSettings" && [m.patch.value.pinnedGoalId, m.patch.value.pinnedGoalIds]).toEqual(["g2", ["g2", "g1"]]);
    const none = setPinnedGoals(s, []);
    expect(none.patch.case === "userSettings" && [none.patch.value.pinnedGoalId, none.patch.value.pinnedGoalIds]).toEqual(["", []]);
  });

  it("pinnedGoalIds: the list, unless pinned_goal_id was written alone by an older client", () => {
    const read = (pinnedGoalId: string, pinnedGoalIds_: string[]) => pinnedGoalIds(settings("s", "u1", { pinnedGoalId, pinnedGoalIds: pinnedGoalIds_ }));
    expect(pinnedGoalIds(undefined)).toEqual([]);
    expect(read("", [])).toEqual([]);
    expect(read("a", ["a", "b"])).toEqual(["a", "b"]);
    expect(read("a", [])).toEqual(["a"]); // a row older than the list
    expect(read("c", ["a", "b"])).toEqual(["c"]); // pinned another goal
    expect(read("", ["a", "b"])).toEqual([]); // unpinned
  });


  it("language: one of ours or Auto, one masked UPDATE, nothing when unchanged; an unknown code reads as Auto", () => {
    expect(preferences(fakeEngine(), "u1").language).toBe("");
    const s = settings("s1", "u1", { language: "xx" });
    expect(preferences(fakeEngine({ settings: [s] }), "u1").language).toBe("");
    const m = setLanguage(s, "ru")!;
    expect(m.mask?.paths).toEqual(["language"]);
    expect(m.patch.case === "userSettings" && m.patch.value.language).toBe("ru");
    const ru = settings("s1", "u1", { language: "ru" });
    expect(setLanguage(ru, "ru")).toBeNull();
    expect(setLanguage(ru, "xx" as "ru")).toBeNull();
    expect(setLanguage(ru, "")!.mask?.paths).toEqual(["language"]);
  });

  it("assistants see neither Money nor the Journal without a row; setAssistantsSee opens one page, nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").assistantsSee).toEqual({ money: false, journal: false });
    const s = settings("s1", "u1", { assistantsJournal: true });
    expect(preferences(fakeEngine({ settings: [s] }), "u1").assistantsSee).toEqual({ money: false, journal: true });
    const m = setAssistantsSee(s, "money", true)!;
    expect(paths(m)).toEqual(["assistants_money"]);
    expect(m.patch.case === "userSettings" && m.patch.value.assistantsMoney).toBe(true);
    expect(paths(setAssistantsSee(s, "journal", false)!)).toEqual(["assistants_journal"]);
    expect(setAssistantsSee(s, "journal", true)).toBeNull();
    expect(setAssistantsSee(s, "books" as never, true)).toBeNull();
  });

  it("Tab navigation is on without a row and follows tab_navigation_off inverted; setTabNavigation writes it, nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").tabNavigation).toBe(true);
    const off = settings("s2", "u1", { tabNavigationOff: true });
    expect(preferences(fakeEngine({ settings: [off] }), "u1").tabNavigation).toBe(false);
    const m = setTabNavigation(row, false)!;
    expect(paths(m)).toEqual(["tab_navigation_off"]);
    expect(m.patch.case === "userSettings" && m.patch.value.tabNavigationOff).toBe(true);
    expect(setTabNavigation(row, true)).toBeNull();
    expect(setTabNavigation(off, false)).toBeNull();
    const on = setTabNavigation(off, true)!;
    expect(on.patch.case === "userSettings" && on.patch.value.tabNavigationOff).toBe(false);
    expect(setTabNavigation(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("setLifetimeOfferSeen sets lifetime_offer_seen once, nothing when it is set", () => {
    const m = setLifetimeOfferSeen(row)!;
    expect(paths(m)).toEqual(["lifetime_offer_seen"]);
    expect(m.patch.case === "userSettings" && m.patch.value.lifetimeOfferSeen).toBe(true);
    expect(setLifetimeOfferSeen(settings("s2", "u1", { lifetimeOfferSeen: true }))).toBeNull();
  });

  it("celebrations are on without a row and follow celebrations_off inverted; setCelebrations writes it, nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").celebrations).toBe(true);
    const off = settings("s2", "u1", { celebrationsOff: true });
    expect(preferences(fakeEngine({ settings: [off] }), "u1").celebrations).toBe(false);
    const m = setCelebrations(row, false)!;
    expect(paths(m)).toEqual(["celebrations_off"]);
    expect(m.patch.case === "userSettings" && m.patch.value.celebrationsOff).toBe(true);
    expect(setCelebrations(row, true)).toBeNull();
    expect(setCelebrations(off, false)).toBeNull();
    const on = setCelebrations(off, true)!;
    expect(on.patch.case === "userSettings" && on.patch.value.celebrationsOff).toBe(false);
    expect(setCelebrations(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("onboardingDone is true without a row and on a row without the pending flag (a cache from before it), false only while pending; setOnboardingDone clears onboarding_pending, nothing when not pending", () => {
    expect(preferences(fakeEngine(), "u1").onboardingDone).toBe(true);
    expect(preferences(fakeEngine({ settings: [row] }), "u1").onboardingDone).toBe(true);
    const pending = settings("s2", "u1", { onboardingPending: true });
    expect(preferences(fakeEngine({ settings: [pending] }), "u1").onboardingDone).toBe(false);
    const m = setOnboardingDone(pending, true)!;
    expect(paths(m)).toEqual(["onboarding_pending"]);
    expect(m.patch.case === "userSettings" && m.patch.value.onboardingPending).toBe(false);
    expect(setOnboardingDone(row, true)).toBeNull();
    expect(setOnboardingDone(pending, false)).toBeNull();
  });

  it("the mascot and its sounds are on without a row and follow their _off fields inverted; one-field UPDATEs, nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").mascot).toBe(true);
    expect(preferences(fakeEngine(), "u1").mascotSounds).toBe(true);
    const off = settings("s2", "u1", { mascotOff: true, mascotSoundsOff: true });
    expect(preferences(fakeEngine({ settings: [off] }), "u1").mascot).toBe(false);
    expect(preferences(fakeEngine({ settings: [off] }), "u1").mascotSounds).toBe(false);
    const m = setMascot(row, false)!;
    expect(paths(m)).toEqual(["mascot_off"]);
    expect(m.patch.case === "userSettings" && m.patch.value.mascotOff).toBe(true);
    expect(setMascot(row, true)).toBeNull();
    expect(setMascot(off, false)).toBeNull();
    const s = setMascotSounds(row, false)!;
    expect(paths(s)).toEqual(["mascot_sounds_off"]);
    expect(s.patch.case === "userSettings" && s.patch.value.mascotSoundsOff).toBe(true);
    expect(setMascotSounds(off, false)).toBeNull();
    expect(setMascot(row, "yes" as unknown as boolean)).toBeNull();
    expect(setMascotSounds(row, 1 as unknown as boolean)).toBeNull();
  });

  it("reads mascot_lighting: Classic only when CLASSIC, Soft by default (owner 2026-11-30); setMascotLighting is a one-field UPDATE, nothing when unchanged or invalid", () => {
    const read = (mascotLighting: MascotLighting) => preferences(fakeEngine({ settings: [settings("s1", "u1", { mascotLighting })] }), "u1").mascotLighting;
    expect(preferences(fakeEngine(), "u1").mascotLighting).toBe("soft");
    expect(read(MascotLighting.UNSPECIFIED)).toBe("soft");
    expect(read(MascotLighting.CLASSIC)).toBe("classic");
    expect(read(MascotLighting.SOFT)).toBe("soft");
    expect(read(7 as MascotLighting)).toBe("soft");
    const m = setMascotLighting(row, "soft")!;
    expect(paths(m)).toEqual(["mascot_lighting"]);
    expect(m.patch.case === "userSettings" && m.patch.value.mascotLighting).toBe(MascotLighting.SOFT);
    // A row with no stored value reads Classic, yet choosing Classic still writes it (as the cursor size).
    const classic = setMascotLighting(row, "classic")!;
    expect(classic.patch.case === "userSettings" && classic.patch.value.mascotLighting).toBe(MascotLighting.CLASSIC);
    expect(setMascotLighting(settings("s2", "u1", { mascotLighting: MascotLighting.SOFT }), "soft")).toBeNull();
    expect(setMascotLighting(row, "neon" as "soft")).toBeNull();
    expect(isMascotLightingChoice("soft")).toBe(true);
    expect(isMascotLightingChoice("bright")).toBe(false);
  });

  it("weather reads Off, no place and Auto by default and for UNSPECIFIED; the setters are masked UPDATEs, nothing when unchanged", () => {
    const read = (init: Partial<UserSettings>) => preferences(fakeEngine({ settings: [settings("s1", "u1", init)] }), "u1");
    expect(read({ weather: WeatherMode.UNSPECIFIED, temperatureUnit: TemperatureUnit.UNSPECIFIED })).toMatchObject({ weather: "off", weatherPlace: null, temperatureUnit: "auto" });
    expect(read({ weather: WeatherMode.DAY }).weather).toBe("day");
    expect(read({ weather: WeatherMode.DAY_AND_HOUR }).weather).toBe("hours");
    expect(read({ temperatureUnit: TemperatureUnit.CELSIUS }).temperatureUnit).toBe("c");
    expect(read({ temperatureUnit: TemperatureUnit.FAHRENHEIT }).temperatureUnit).toBe("f");
    expect(read({ weatherPlace: "Oslo, Norway", weatherLat: 59.91, weatherLon: 10.75 }).weatherPlace).toEqual({ name: "Oslo, Norway", lat: 59.91, lon: 10.75 });
    const w = setWeather(row, "day")!;
    expect(paths(w)).toEqual(["weather"]);
    expect(w.patch.case === "userSettings" && w.patch.value.weather).toBe(WeatherMode.DAY);
    expect(setWeather(settings("s2", "u1", { weather: WeatherMode.DAY }), "day")).toBeNull();
    expect(setWeather(row, "rain" as "day")).toBeNull();
    const u = setTemperatureUnit(row, "f")!;
    expect(paths(u)).toEqual(["temperature_unit"]);
    expect(setTemperatureUnit(settings("s2", "u1", { temperatureUnit: TemperatureUnit.FAHRENHEIT }), "f")).toBeNull();
    expect(setTemperatureUnit(row, "k" as "f")).toBeNull();
  });

  it("setWeatherPlace masks exactly the place and its coordinates, rounds to 2 decimals, null clears, invalid and unchanged are nothing", () => {
    const m = setWeatherPlace(row, { name: "Oslo, Norway", lat: 59.9139, lon: 10.7522 })!;
    expect(paths(m)).toEqual(["weather_lat", "weather_lon", "weather_place"]);
    expect(m.patch.case === "userSettings" && m.patch.value).toMatchObject({ weatherPlace: "Oslo, Norway", weatherLat: 59.91, weatherLon: 10.75 });
    const set = settings("s2", "u1", { weatherPlace: "Oslo, Norway", weatherLat: 59.91, weatherLon: 10.75 });
    expect(setWeatherPlace(set, { name: "Oslo, Norway", lat: 59.9139, lon: 10.7522 })).toBeNull();
    const c = setWeatherPlace(set, null)!;
    expect(paths(c)).toEqual(["weather_lat", "weather_lon", "weather_place"]);
    expect(c.patch.case === "userSettings" && c.patch.value).toMatchObject({ weatherPlace: "", weatherLat: 0, weatherLon: 0 });
    expect(setWeatherPlace(row, null)).toBeNull();
    expect(setWeatherPlace(row, { name: "", lat: 1, lon: 1 })).toBeNull();
    expect(setWeatherPlace(row, { name: "x".repeat(101), lat: 1, lon: 1 })).toBeNull();
    expect(setWeatherPlace(row, { name: "Nowhere", lat: 91, lon: 0 })).toBeNull();
    expect(setWeatherPlace(row, { name: "Nowhere", lat: 0, lon: -181 })).toBeNull();
    expect(setWeatherPlace(row, { name: "Nowhere", lat: Number.NaN, lon: 0 })).toBeNull();
  });

  it("the motto line is shown without a row and follows motto_hidden inverted; setShowMotto writes it, nothing when unchanged", () => {
    expect(preferences(fakeEngine(), "u1").showMotto).toBe(true);
    const hidden = settings("s2", "u1", { mottoHidden: true });
    expect(preferences(fakeEngine({ settings: [hidden] }), "u1").showMotto).toBe(false);
    const m = setShowMotto(row, false)!;
    expect(paths(m)).toEqual(["motto_hidden"]);
    expect(m.patch.case === "userSettings" && m.patch.value.mottoHidden).toBe(true);
    expect(setShowMotto(row, true)).toBeNull();
    expect(setShowMotto(hidden, false)).toBeNull();
    expect(setShowMotto(row, "yes" as unknown as boolean)).toBeNull();
  });

  it("the theme choice is all empty without a row (Match system with the Defaults) and copies the row's three values", () => {
    expect(preferences(fakeEngine(), "u1").theme).toEqual({ theme: "", light: "", dark: "" });
    const themed = settings("s2", "u1", { theme: "dark", themeLight: "paper", themeDark: "midnight" });
    expect(preferences(fakeEngine({ settings: [themed] }), "u1").theme).toEqual({ theme: "dark", light: "paper", dark: "midnight" });
  });

  it("setTheme writes the Single theme, nothing when unchanged, empty or malformed", () => {
    const m = setTheme(row, "dark")!;
    expect(paths(m)).toEqual(["theme"]);
    expect(m.patch.case === "userSettings" && m.patch.value.theme).toBe("dark");
    expect(setTheme(settings("s2", "u1", { theme: "dark" }), "dark")).toBeNull();
    expect(setTheme(row, "")).toBeNull();
    expect(setTheme(row, "Bad Id")).toBeNull();
  });

  it("setThemeMatchSystem clears the Single theme, nothing when already Match system", () => {
    const m = setThemeMatchSystem(settings("s2", "u1", { theme: "dark" }))!;
    expect(paths(m)).toEqual(["theme"]);
    expect(m.patch.case === "userSettings" && m.patch.value.theme).toBe("");
    expect(setThemeMatchSystem(row)).toBeNull();
  });

  it("setThemePick writes Match system's pick, and switches a Single theme to Match system in the same mutation", () => {
    expect(paths(setThemePick(row, "dark", "dark")!)).toEqual(["theme_dark"]);
    const single = settings("s2", "u1", { theme: "light" });
    const m = setThemePick(single, "light", "light")!;
    expect(paths(m)).toEqual(["theme", "theme_light"]);
    expect(m.patch.case === "userSettings" && m.patch.value.theme).toBe("");
    expect(m.patch.case === "userSettings" && m.patch.value.themeLight).toBe("light");
    expect(setThemePick(settings("s3", "u1", { themeDark: "dark" }), "dark", "dark")).toBeNull();
    expect(setThemePick(row, "dark", "Bad Id")).toBeNull();
  });

  it("isThemeIdSyntax: 1-32 characters of a-z, 0-9 and -", () => {
    expect(isThemeIdSyntax("paper") && isThemeIdSyntax("bullet-journal") && isThemeIdSyntax("a".repeat(32))).toBe(true);
    expect(isThemeIdSyntax("") || isThemeIdSyntax("a".repeat(33)) || isThemeIdSyntax("Paper") || isThemeIdSyntax(7)).toBe(false);
  });

  it("reads cursor_size: UNSPECIFIED and unknown values as Medium", () => {
    expect(preferences(fakeEngine(), "u1").cursorSize).toBe("medium");
    const read = (cursorSize: CursorSize) => preferences(fakeEngine({ settings: [settings("s1", "u1", { cursorSize })] }), "u1").cursorSize;
    expect(read(CursorSize.UNSPECIFIED)).toBe("medium");
    expect(read(CursorSize.SMALL)).toBe("small");
    expect(read(CursorSize.MEDIUM)).toBe("medium");
    expect(read(CursorSize.BIG)).toBe("big");
    expect(read(CursorSize.OFF)).toBe("off");
    expect(read(9 as CursorSize)).toBe("medium");
  });

  it("setCursorSize is a one-field UPDATE, nothing when unchanged or invalid", () => {
    const m = setCursorSize(row, "big")!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.USER_SETTINGS);
    expect(paths(m)).toEqual(["cursor_size"]);
    expect(m.patch.case === "userSettings" && m.patch.value.cursorSize).toBe(CursorSize.BIG);
    const off = setCursorSize(row, "off")!;
    expect(off.patch.case === "userSettings" && off.patch.value.cursorSize).toBe(CursorSize.OFF);
    expect(setCursorSize(settings("s2", "u1", { cursorSize: CursorSize.OFF }), "off")).toBeNull();
    // A row with no stored value reads Medium, yet choosing Medium still writes it.
    const medium = setCursorSize(row, "medium")!;
    expect(medium.patch.case === "userSettings" && medium.patch.value.cursorSize).toBe(CursorSize.MEDIUM);
    expect(setCursorSize(settings("s2", "u1", { cursorSize: CursorSize.SMALL }), "small")).toBeNull();
    expect(setCursorSize(row, "huge" as "big")).toBeNull();
  });

  it("reads app_icon: UNSPECIFIED and unknown values as Plastic", () => {
    expect(preferences(fakeEngine(), "u1").appIcon).toBe("plastic");
    const read = (appIcon: AppIcon) => preferences(fakeEngine({ settings: [settings("s1", "u1", { appIcon })] }), "u1").appIcon;
    expect(read(AppIcon.UNSPECIFIED)).toBe("plastic");
    expect(read(AppIcon.PLASTIC)).toBe("plastic");
    expect(read(AppIcon.REALISTIC)).toBe("realistic");
    expect(read(AppIcon.STANDARD)).toBe("standard");
    expect(read(9 as AppIcon)).toBe("plastic");
  });

  it("setAppIcon is a one-field UPDATE, nothing when unchanged or invalid", () => {
    const m = setAppIcon(row, "realistic")!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.USER_SETTINGS);
    expect(paths(m)).toEqual(["app_icon"]);
    expect(m.patch.case === "userSettings" && m.patch.value.appIcon).toBe(AppIcon.REALISTIC);
    // A row with no stored value reads Plastic, yet choosing Plastic still writes it.
    const plastic = setAppIcon(row, "plastic")!;
    expect(plastic.patch.case === "userSettings" && plastic.patch.value.appIcon).toBe(AppIcon.PLASTIC);
    expect(setAppIcon(settings("s2", "u1", { appIcon: AppIcon.STANDARD }), "standard")).toBeNull();
    expect(setAppIcon(row, "glossy" as "plastic")).toBeNull();
  });

  it("setCompletionSound is a one-field UPDATE, nothing when unchanged or invalid", () => {
    const m = setCompletionSound(row, "glass")!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.USER_SETTINGS);
    expect(m.clientMutId).toBe("");
    expect(paths(m)).toEqual(["completion_sound"]);
    expect(m.patch.case === "userSettings" && m.patch.value.completionSound).toBe(CompletionSound.GLASS);
    const off = setCompletionSound(row, "off")!;
    expect(off.patch.case === "userSettings" && off.patch.value.completionSound).toBe(CompletionSound.OFF);
    // A row with no stored value (UNSPECIFIED) plays Bubble, yet choosing Bubble still writes it.
    const bubble = setCompletionSound(row, "bubble")!;
    expect(bubble.patch.case === "userSettings" && bubble.patch.value.completionSound).toBe(CompletionSound.BUBBLE);
    const glass = settings("s2", "u1", { completionSound: CompletionSound.GLASS });
    expect(setCompletionSound(glass, "glass")).toBeNull();
    expect(setCompletionSound(row, "loud" as "glass")).toBeNull();
  });

  it("isCompletionSoundChoice", () => {
    expect(isCompletionSoundChoice("bubble") && isCompletionSoundChoice("glass") && isCompletionSoundChoice("off")).toBe(true);
    expect(isCompletionSoundChoice("loud") || isCompletionSoundChoice("toString") || isCompletionSoundChoice(1)).toBe(false);
  });

  it("isDefaultDuration", () => {
    expect(isDefaultDuration(5) && isDefaultDuration(1440) && isDefaultDuration(45)).toBe(true);
    expect(isDefaultDuration(0) || isDefaultDuration(1445) || isDefaultDuration(12)).toBe(false);
  });
});

describe("labels", () => {
  it("durationLabel", () => {
    expect(durationLabel(15)).toBe("15 min");
    expect(durationLabel(60)).toBe("1 h");
    expect(durationLabel(90)).toBe("1 h 30 min");
    expect(durationLabel(120)).toBe("2 h");
  });
});

describe("reminder settings (M5c A4, A5)", () => {
  const row = settings("s1", "u1", { timezone: "Europe/Berlin", defaultRemindersTimed: reminders("b15") });

  it("setTimeZone masks timezone alone; null when unchanged or not a zone the server accepts", () => {
    const m = setTimeZone(row, "America/New_York")!;
    expect(m.op).toBe(Op.UPDATE);
    expect(m.entity).toBe(EntityKind.USER_SETTINGS);
    expect(paths(m)).toEqual(["timezone"]);
    expect(m.patch.case === "userSettings" && m.patch.value.timezone).toBe("America/New_York");
    expect(setTimeZone(settings("s2", "u1"), "Europe/Berlin")).not.toBeNull();
    expect(setTimeZone(row, "Europe/Berlin")).toBeNull();
    for (const bad of ["", "Local", "+01:00", "Mars/Olympus"]) expect(setTimeZone(row, bad)).toBeNull();
  });

  it("setDefaultReminders masks the kind's list alone, canonical", () => {
    const t = setDefaultReminders(row, "timed", [reminder("b0"), reminder("b60")])!;
    expect(paths(t)).toEqual(["default_reminders_timed"]);
    expect(t.patch.case === "userSettings" && remindersOf(t.patch.value.defaultRemindersTimed)).toEqual([reminder("b60"), reminder("b0")]);
    const a = setDefaultReminders(row, "allDay", [reminder("d1m540")])!;
    expect(paths(a)).toEqual(["default_reminders_all_day"]);
    expect(a.patch.case === "userSettings" && remindersOf(a.patch.value.defaultRemindersAllDay)).toEqual([reminder("d1m540")]);
    expect(paths(setDefaultReminders(row, "timed", [])!)).toEqual(["default_reminders_timed"]);
  });

  it("setDefaultReminders is null when unchanged, invalid or of the other kind", () => {
    expect(setDefaultReminders(row, "timed", [reminder("b15")])).toBeNull();
    expect(setDefaultReminders(row, "allDay", [])).toBeNull();
    expect(setDefaultReminders(row, "timed", [reminder("b15"), reminder("b15")])).toBeNull();
    expect(setDefaultReminders(row, "timed", ["b0", "b5", "b10", "b15", "b30", "b60"].map(reminder))).toBeNull();
    expect(setDefaultReminders(row, "timed", [reminder("d1m540")])).toBeNull();
    expect(setDefaultReminders(row, "allDay", [reminder("b15")])).toBeNull();
  });
});
