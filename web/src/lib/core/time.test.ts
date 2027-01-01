import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { afterEach, describe, expect, it, vi } from "vitest";
import { __setCatalogForTests } from "./i18n";
import { LANGUAGES, type LangCode } from "./i18n/languages";
import {
  atWallTime,
  civilOfEpochDay,
  dateOfEpochDay,
  daysInMonth,
  deviceZone,
  epochDayOf,
  epochDayOfCivil,
  epochDayOfIso,
  formatDate,
  formatDay,
  formatDayOfYear,
  formatDaySpan,
  formatMonth,
  formatMonthSpan,
  formatMonthSpanShort,
  formatHour,
  formatTime,
  formatTimeRange,
  formatWeekday,
  formatWeekdayLong,
  weekdayHeads,
  instantOf,
  instantOfMs,
  isoDate,
  isZoneName,
  isoOfEpochDay,
  localDay,
  localeWeekStart,
  minuteOfDay,
  nowInstant,
  parseIsoDate,
  parseTime,
  timestampOf,
  wallClock,
  weekdayOfEpochDay,
} from "./time";

describe("parseTime", () => {
  it.each([
    ["9", 540],
    ["930", 570],
    ["0930", 570],
    ["9:30", 570],
    ["09:30", 570],
    ["9:30pm", 1290],
    ["9:30 PM", 1290],
    ["12am", 0],
    ["12:15am", 15],
    ["12pm", 720],
    ["1pm", 780],
    ["21:30", 1290],
    ["0:00", 0],
    ["23:59", 1439],
    ["  9:30  ", 570],
  ])("%s -> %i", (s, minute) => {
    expect(parseTime(s)).toBe(minute);
  });

  it.each(["24:00", "abc", "", "9:60", "25", "13pm", "0am", "9:3", "9:30:00", "-1", "9.5"])(
    "%s -> null",
    (s) => {
      expect(parseTime(s)).toBeNull();
    },
  );
});

describe("formatHour", () => {
  it("12 hour: the hour and AM / PM, no minutes", () => {
    expect(formatHour(1, true)).toBe("1 AM");
    expect(formatHour(0, true)).toBe("12 AM");
    expect(formatHour(12, true)).toBe("12 PM");
    expect(formatHour(23, true)).toBe("11 PM");
  });

  it("24 hour: two figures, no minutes (owner 2026-11-30: no \":00\", a leading zero before 1-9)", () => {
    expect(formatHour(0, false)).toBe("00");
    expect(formatHour(1, false)).toBe("01");
    expect(formatHour(9, false)).toBe("09");
    expect(formatHour(13, false)).toBe("13");
    expect(formatHour(23, false)).toBe("23");
  });

  it("rejects what is not an hour of the day", () => {
    expect(() => formatHour(25, true)).toThrow(RangeError);
    expect(() => formatHour(1.5, false)).toThrow(RangeError);
  });
});

describe("formatTimeRange", () => {
  it("drops the start's AM / PM when the end has the same one", () => {
    expect(formatTimeRange(120, 615, true)).toEqual({ start: "2:00", end: "10:15 AM" });
    expect(formatTimeRange(825, 1095, true)).toEqual({ start: "1:45", end: "6:15 PM" });
  });

  it("keeps both across noon or midnight", () => {
    expect(formatTimeRange(660, 780, true)).toEqual({ start: "11:00 AM", end: "1:00 PM" });
    expect(formatTimeRange(1380, 1440, true)).toEqual({ start: "11:00 PM", end: "12:00 AM" });
  });

  it("a 24-hour clock keeps both ends", () => {
    expect(formatTimeRange(120, 615, false)).toEqual({ start: "02:00", end: "10:15" });
  });
});

describe("formatTime", () => {
  it("12 hour", () => {
    expect(formatTime(570, true)).toBe("9:30 AM");
    expect(formatTime(0, true)).toBe("12:00 AM");
    expect(formatTime(720, true)).toBe("12:00 PM");
    expect(formatTime(1290, true)).toBe("9:30 PM");
  });

  it("24 hour", () => {
    expect(formatTime(570, false)).toBe("09:30");
    expect(formatTime(0, false)).toBe("00:00");
    expect(formatTime(1439, false)).toBe("23:59");
  });

  it("1440 is the end of the day: 24:00, or 12:00 AM on a 12-hour clock", () => {
    expect(formatTime(1440, false)).toBe("24:00");
    expect(formatTime(1440, true)).toBe("12:00 AM");
  });

  it.each([-1, 1441, 570.5, Number.NaN])("throws RangeError for %s", (m) => {
    expect(() => formatTime(m, false)).toThrow(RangeError);
    expect(() => formatTime(m, true)).toThrow(RangeError);
  });

  it("round trips through parseTime", () => {
    for (const m of [0, 5, 570, 720, 1290, 1439]) {
      expect(parseTime(formatTime(m, true))).toBe(m);
      expect(parseTime(formatTime(m, false))).toBe(m);
    }
  });
});

describe("dates", () => {
  it("epoch day round trip", () => {
    for (const s of ["1970-01-01", "1969-12-31", "2026-11-16", "2024-02-29", "2100-03-01"]) {
      expect(isoDate(dateOfEpochDay(epochDayOf(parseIsoDate(s))))).toBe(s);
    }
    expect(epochDayOf(parseIsoDate("1970-01-01"))).toBe(0);
    expect(epochDayOf(parseIsoDate("1970-01-02"))).toBe(1);
    expect(epochDayOf(parseIsoDate("1969-12-31"))).toBe(-1);
    expect(epochDayOf(parseIsoDate("2026-11-16"))).toBe(20_773);
  });

  it("epoch day agrees with Temporal and round trips over leap years and before 1970", () => {
    const epoch = Temporal.PlainDate.from("1970-01-01");
    for (let n = -800_000; n <= 800_000; n += 37) {
      const d = dateOfEpochDay(n);
      expect(epochDayOf(d)).toBe(n);
      expect(d.since(epoch, { largestUnit: "days" }).days).toBe(n);
    }
    // Every day around century and leap boundaries, 1600–2400.
    for (const year of [1600, 1700, 1900, 1969, 1970, 2000, 2024, 2100, 2400]) {
      for (let n = epochDayOf(parseIsoDate(`${year}-02-27`)); n <= epochDayOf(parseIsoDate(`${year}-03-02`)); n++) {
        const d = dateOfEpochDay(n);
        expect(epochDayOf(d)).toBe(n);
        expect(d.since(epoch, { largestUnit: "days" }).days).toBe(n);
      }
    }
    expect(isoDate(dateOfEpochDay(epochDayOf(parseIsoDate("2024-02-29")) + 1))).toBe("2024-03-01");
    expect(isoDate(dateOfEpochDay(epochDayOf(parseIsoDate("1900-02-28")) + 1))).toBe("1900-03-01");
    expect(isoDate(dateOfEpochDay(epochDayOf(parseIsoDate("2000-02-28")) + 1))).toBe("2000-02-29");
    expect(isoDate(dateOfEpochDay(-1))).toBe("1969-12-31");
  });

  it("epochDayOfIso matches epochDayOf and rejects what is not a real date", () => {
    for (const s of ["1970-01-01", "1969-12-31", "2026-11-16", "2024-02-29", "2100-03-01", "0099-12-31"]) {
      expect(epochDayOfIso(s)).toBe(epochDayOf(parseIsoDate(s)));
    }
    for (const s of ["2026-02-31", "2026-13-01", "2026-00-10", "2023-02-29", "nope", "", "2026-1-1"]) {
      expect(epochDayOfIso(s)).toBeUndefined();
    }
  });

  it("the civil helpers agree with Temporal for every day within 10 000 days of 2026-01-01", () => {
    const first = epochDayOf(parseIsoDate("2026-01-01")) - 10_000;
    // Walk with Temporal's own arithmetic from a date Temporal parsed, not from the helpers.
    let d = parseIsoDate("2026-01-01").subtract({ days: 10_000 });
    expect(d.since(parseIsoDate("1970-01-01"), { largestUnit: "days" }).days).toBe(first);
    for (let n = first; n <= first + 20_000; n++, d = d.add({ days: 1 })) {
      expect(civilOfEpochDay(n)).toEqual({ year: d.year, month: d.month, day: d.day });
      expect(epochDayOfCivil(d.year, d.month, d.day)).toBe(n);
      expect(weekdayOfEpochDay(n)).toBe(d.dayOfWeek);
      expect(isoOfEpochDay(n)).toBe(d.toString());
      expect(daysInMonth(d.year, d.month)).toBe(d.daysInMonth);
    }
  });

  it("the civil helpers' fixed points", () => {
    expect(weekdayOfEpochDay(0)).toBe(4); // 1970-01-01, a Thursday
    expect(weekdayOfEpochDay(-1)).toBe(3);
    expect(isoOfEpochDay(0)).toBe("1970-01-01");
    expect(isoOfEpochDay(-1)).toBe("1969-12-31");
    expect(civilOfEpochDay(20_773)).toEqual({ year: 2026, month: 11, day: 16 });
    expect(epochDayOfCivil(2026, 11, 16)).toBe(20_773);
    // No validation: day 0 is the last day of the previous month.
    expect(epochDayOfCivil(2026, 3, 0)).toBe(epochDayOfCivil(2026, 2, 28));
    expect(epochDayOfCivil(2024, 3, 0)).toBe(epochDayOfCivil(2024, 2, 29));
    expect(epochDayOfCivil(2027, 1, 0)).toBe(epochDayOfCivil(2026, 12, 31));
    expect([daysInMonth(1900, 2), daysInMonth(2000, 2), daysInMonth(2024, 2), daysInMonth(2026, 2)]).toEqual([28, 29, 29, 28]);
    expect([1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => daysInMonth(2026, m))).toEqual([31, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
  });

  it("parseIsoDate rejects a malformed date", () => {
    expect(() => parseIsoDate("2026-13-01")).toThrow();
    expect(() => parseIsoDate("nope")).toThrow();
  });
});

describe("zones", () => {
  it("localDay of 2026-11-15T23:30Z", () => {
    const i = instantOf(create(TimestampSchema, { seconds: 1_794_785_400n }));
    expect(i.toString()).toBe("2026-11-15T23:30:00Z");
    expect(isoDate(localDay(i, "Europe/Berlin"))).toBe("2026-11-16");
    expect(isoDate(localDay(i, "America/New_York"))).toBe("2026-11-15");
  });

  it("wallClock agrees with localDay and minuteOfDay, also around the DST changes", () => {
    const from = Date.parse("2026-03-28T00:00:00Z");
    for (const zone of ["Europe/Berlin", "America/New_York", "Australia/Lord_Howe", "Asia/Kolkata"]) {
      for (const base of [from, Date.parse("2026-10-24T00:00:00Z"), Date.parse("2026-11-15T20:00:00Z")]) {
        for (let k = 0; k < 4 * 24 * 3; k++) {
          const ms = base + k * 15 * 60_000;
          const i = Temporal.Instant.fromEpochMilliseconds(ms);
          expect(wallClock(ms, zone)).toEqual({ day: epochDayOf(localDay(i, zone)), minute: minuteOfDay(i, zone) });
        }
      }
    }
  });

  it("atWallTime in the spring-forward gap resolves compatibly, without throwing", () => {
    const i = atWallTime(parseIsoDate("2026-03-29"), 150, "Europe/Berlin");
    // 02:30 does not exist; "compatible" moves it forward to 03:30 CEST.
    expect(i.toString()).toBe("2026-03-29T01:30:00Z");
    expect(minuteOfDay(i, "Europe/Berlin")).toBe(210);
  });

  it("atWallTime in the fall-back overlap takes the earlier instant", () => {
    const i = atWallTime(parseIsoDate("2026-10-25"), 150, "Europe/Berlin");
    expect(i.toString()).toBe("2026-10-25T00:30:00Z");
  });

  it("atWallTime of an ordinary time round trips through minuteOfDay", () => {
    const d = parseIsoDate("2026-11-16");
    const i = atWallTime(d, 570, "America/New_York");
    expect(i.toString()).toBe("2026-11-16T14:30:00Z");
    expect(minuteOfDay(i, "America/New_York")).toBe(570);
    expect(isoDate(localDay(i, "America/New_York"))).toBe("2026-11-16");
  });

  it("atWallTime at minute 1440 is the next local midnight", () => {
    const i = atWallTime(parseIsoDate("2026-11-16"), 1440, "Europe/Berlin");
    expect(isoDate(localDay(i, "Europe/Berlin"))).toBe("2026-11-17");
    expect(minuteOfDay(i, "Europe/Berlin")).toBe(0);
  });

  it("minuteOfDay is the wall clock across the fall-back night in Berlin", () => {
    const at = (iso: string) => minuteOfDay(instantOf(timestampOf(Temporal.Instant.from(iso))), "Europe/Berlin");
    expect(at("2026-10-24T22:30:00Z")).toBe(30); // 00:30 CEST on the 25th
    expect(at("2026-10-25T00:30:00Z")).toBe(2 * 60 + 30); // 02:30 CEST
    expect(at("2026-10-25T01:30:00Z")).toBe(2 * 60 + 30); // 02:30 CET, the repeated hour
    expect(at("2026-10-25T02:00:00Z")).toBe(3 * 60); // 03:00 CET
    expect(at("2026-10-25T22:59:00Z")).toBe(23 * 60 + 59);
  });

  it("deviceZone is an IANA id", () => {
    expect(deviceZone()).toMatch(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$|^UTC$/);
  });

  it("deviceZone is Intl's resolved zone and falls back to UTC for an id the server would refuse", () => {
    const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
    try {
      const reports = (timeZone: unknown) =>
        resolved.mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
      reports("America/Argentina/Buenos_Aires");
      expect(deviceZone()).toBe("America/Argentina/Buenos_Aires");
      reports("Etc/GMT+5");
      expect(deviceZone()).toBe("Etc/GMT+5");
      for (const bad of [undefined, "", "Local", "+01:00", "Europe/Berlin\n"]) {
        reports(bad);
        expect(deviceZone()).toBe("UTC");
      }
    } finally {
      resolved.mockRestore();
    }
  });

  it("isZoneName: an IANA name the server accepts (the pattern, not Local, known to Intl, spelled as Intl spells it)", () => {
    for (const ok of ["Europe/Berlin", "UTC", "America/Argentina/Buenos_Aires", "Etc/GMT+5", "Asia/Kolkata"]) expect(isZoneName(ok)).toBe(true);
    for (const bad of ["Local", "+01:00", "", "Mars/Olympus", "europe/berlin", "Europe/Berlin\n", "Europe//Berlin", "./Europe/Berlin", "Europe/../Berlin"]) {
      expect(isZoneName(bad)).toBe(false);
    }
  });

  it("nowInstant follows fake timers that fake Date and Temporal", () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: Date.UTC(2026, 10, 16, 10, 30) });
    try {
      expect(nowInstant().toString()).toBe("2026-11-16T10:30:00Z");
      vi.advanceTimersByTime(90_000);
      expect(nowInstant().toString()).toBe("2026-11-16T10:31:30Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("nowInstant is close to Date.now", () => {
    expect(Math.abs(nowInstant().epochMilliseconds - Date.now())).toBeLessThan(1000);
  });
});

describe("instantOfMs", () => {
  it("is the instant at the epoch milliseconds", () => {
    expect(instantOfMs(1_794_785_400_123).toString()).toBe(Temporal.Instant.fromEpochMilliseconds(1_794_785_400_123).toString());
    expect(instantOfMs(0).epochMilliseconds).toBe(0);
  });
});

describe("Timestamp conversion", () => {
  it("round trips, including sub-second and pre-epoch instants", () => {
    for (const iso of ["2026-11-16T10:30:00.123456789Z", "1969-12-31T23:59:59.5Z", "1970-01-01T00:00:00Z"]) {
      const i = Temporal.Instant.from(iso);
      const t = timestampOf(i);
      expect(instantOf(t).equals(i)).toBe(true);
    }
  });

  it("splits seconds and nanos with nanos in [0, 1e9)", () => {
    const t = timestampOf(Temporal.Instant.from("1969-12-31T23:59:59.5Z"));
    expect(t.seconds).toBe(-1n);
    expect(t.nanos).toBe(500_000_000);
  });
});

describe("locale", () => {
  it("week start", () => {
    expect(localeWeekStart("en-US")).toBe(7);
    expect(localeWeekStart("de-DE")).toBe(1);
  });

  it("week start falls back to Monday without getWeekInfo and weekInfo", () => {
    const real = Object.getOwnPropertyDescriptor(Intl, "Locale")!;
    Object.defineProperty(Intl, "Locale", { ...real, value: class {} });
    try {
      expect(localeWeekStart("en-US")).toBe(1);
    } finally {
      Object.defineProperty(Intl, "Locale", real);
    }
    expect(localeWeekStart("en-US")).toBe(7);
  });

  it("week start of the default locale is an ISO weekday", () => {
    expect(localeWeekStart()).toBeGreaterThanOrEqual(1);
    expect(localeWeekStart()).toBeLessThanOrEqual(7);
  });
});

describe("formatDay", () => {
  const d = parseIsoDate("2026-11-16");
  it("short is the day of the month", () => {
    expect(formatDay(d, "short")).toBe("16");
  });
  it("chip is weekday, day and month", () => {
    expect(formatDay(d, "chip")).toBe("Mon 16 Nov");
  });
  it("date is day and month", () => {
    expect(formatDay(d, "date")).toBe("16 Nov");
    expect(formatDay(parseIsoDate("2026-01-01"), "date")).toBe("1 Jan");
  });
  it("header is weekday and day", () => {
    expect(formatDay(d, "header")).toBe("Mon 16");
  });
  it("names every weekday and month", () => {
    expect(formatDay(parseIsoDate("2026-11-22"), "chip")).toBe("Sun 22 Nov");
    expect(formatDay(parseIsoDate("2026-01-01"), "chip")).toBe("Thu 1 Jan");
    expect(formatDay(parseIsoDate("2026-12-31"), "chip")).toBe("Thu 31 Dec");
    expect(formatDay(parseIsoDate("2026-06-09"), "header")).toBe("Tue 9");
  });
});

describe("dates in another language", () => {
  afterEach(() => __setCatalogForTests("en", null));

  it("keeps the language's order, cases and commas", () => {
    __setCatalogForTests("ru", {});
    const d = parseIsoDate("2026-11-16");
    expect(formatDay(d, "short")).toBe("16");
    expect(formatDay(d, "date")).toBe("16 нояб.");
    expect(formatDay(d, "chip")).toBe("пн, 16 нояб.");
    expect(formatDay(d, "header")).toBe("пн 16");
    expect(formatDaySpan(d, parseIsoDate("2026-11-18"))).toBe("16–18 нояб.");
    expect(formatDate(d)).toBe("16 нояб. 2026");
    expect(formatDayOfYear(2, 29)).toBe("29 февраля");
    expect(formatWeekday(7)).toBe("вс");
    expect(formatWeekdayLong(1)).toBe("понедельник");
    expect(formatMonth(2026, 11)).toBe("ноябрь 2026");
    const epoch = (iso: string) => epochDayOf(parseIsoDate(iso));
    for (const code of ["ru", "uk", "bg"] as const) {
      __setCatalogForTests(code, {});
      for (const [from, to] of [["2026-11-30", "2026-12-06"], ["2026-12-28", "2027-01-03"]] as const) expect(formatMonthSpan(epoch(from), epoch(to)), code).not.toMatch(/[гр]\./);
    }
    __setCatalogForTests("ja", {});
    expect(formatDay(d, "chip")).toBe("11月16日(月)");
    expect(formatDaySpan(d, parseIsoDate("2026-11-18"))).toBe("11/16～11/18");
    expect(formatMonth(2026, 11)).toBe("2026年11月");
  });

  it("tells the days of the week apart over a month, in as few letters as that takes", () => {
    const heads = (code: LangCode) => (__setCatalogForTests(code, {}), weekdayHeads().join(" "));
    expect(heads("en")).toBe("Mo Tu We Th Fr Sa Su");
    expect(heads("ru")).toBe("пн вт ср чт пт сб вс");
    expect(heads("pt")).toBe("seg ter qua qui sex sáb dom");
    expect(heads("lv")).toBe("Pr Ot Tr Ce Pk Se Sv");
    expect(heads("hi")).toBe("सोम मंगल बुध गुरु शुक्र शनि रवि");
    for (const { code } of LANGUAGES) expect(new Set(heads(code).split(" ")).size, code).toBe(7);
  });

  it("names a span of months", () => {
    const day = (s: string) => epochDayOf(parseIsoDate(s));
    __setCatalogForTests("sv", {});
    expect(formatMonthSpan(day("2026-11-30"), day("2026-12-06"))).toBe("november–december 2026");
    expect(formatMonthSpanShort(day("2026-12-30"), day("2027-01-01"), day("2026-12-24"))).toBe("dec. – jan.");
    __setCatalogForTests("bg", {}); // no short month names in Intl
    expect(formatMonthSpanShort(day("2026-12-23"), day("2026-12-25"), day("2026-12-24"))).toBe("декември");
  });
});

describe("formatMonth and formatWeekday", () => {
  it("names a day with its year, and a day of every year", () => {
    expect(formatDate(parseIsoDate("2026-11-16"))).toBe("16 Nov 2026");
    expect(formatDayOfYear(11, 16)).toBe("16 November");
    expect(formatDayOfYear(9, 1, "short")).toBe("1 Sep");
    expect(() => formatDayOfYear(13, 1)).toThrow(RangeError);
  });

  it("names a weekday in full", () => {
    expect(formatWeekdayLong(1)).toBe("Monday");
    expect(formatWeekdayLong(7)).toBe("Sunday");
    expect(() => formatWeekdayLong(0)).toThrow(RangeError);
  });


  it("names a month with its year", () => {
    expect(formatMonth(2026, 11)).toBe("November 2026");
    expect(formatMonth(2027, 1)).toBe("January 2027");
  });
  it("names an ISO weekday (1 Monday ... 7 Sunday)", () => {
    expect(formatWeekday(1)).toBe("Mon");
    expect(formatWeekday(7)).toBe("Sun");
  });
  it("names the months of a span of epoch days (the calendar toolbar)", () => {
    const day = (s: string) => epochDayOfIso(s)!;
    expect(formatMonthSpan(day("2026-11-16"), day("2026-11-22"))).toBe("November 2026");
    expect(formatMonthSpan(day("2026-11-30"), day("2026-11-30"))).toBe("November 2026");
    expect(formatMonthSpan(day("2026-11-30"), day("2026-12-06"))).toBe("November – December 2026");
    expect(formatMonthSpan(day("2026-12-28"), day("2027-01-03"))).toBe("December 2026 – January 2027");
    // Fourteen days cannot span three months, but a span names only its first and last month.
    expect(formatMonthSpan(day("2027-01-31"), day("2027-03-01"))).toBe("January – March 2027");
  });
  it("names them in short for a phone, the year only when it is not today's", () => {
    const day = (s: string) => epochDayOfIso(s)!;
    const now = day("2026-12-23");
    expect(formatMonthSpanShort(day("2026-12-23"), day("2026-12-25"), now)).toBe("Dec");
    expect(formatMonthSpanShort(day("2026-12-30"), day("2027-01-01"), now)).toBe("Dec – Jan");
    expect(formatMonthSpanShort(day("2027-03-01"), day("2027-03-03"), now)).toBe("Mar 2027");
  });
  it("rejects a weekday or month out of range", () => {
    expect(() => formatWeekday(0)).toThrow(RangeError);
    expect(() => formatWeekday(8)).toThrow(RangeError);
    expect(() => formatMonth(2026, 13)).toThrow(RangeError);
  });
});
