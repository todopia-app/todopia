import { afterEach, describe, expect, it, vi } from "vitest";
import { __setCatalogForTests, englishOf, formatList, formatNumber, inEnglish, lang, locale, mirrorLanguage, regionalLocale, setMissingReporter, switchLanguage, t, tc, tk, tn, tx } from "./index";

// A text without its placeholders' values is a type error, so the cases that lack them call the API through loose views.
type Vars = Record<string, string | number>;
const T = t as unknown as (text: string, params?: Vars) => string;
const TC = tc as unknown as (context: string, text: string, params?: Vars) => string;
const TN = tn as unknown as (n: number, one: string, other: string, params?: Vars) => string;

const RU = {
  "Add a task to {list}": "Добавить задачу в {list}",
  Undo: "Отменить",
  "menu|Open": "Открыть",
  "bin, remove": "корзина, убрать, выбросить",
  "{n} task|{n} tasks": { one: "{n} задача", few: "{n} задачи", many: "{n} задач", other: "{n} задачи" },
  "{n} task in {list}|{n} tasks in {list}": {
    one: "{n} задача в {list}",
    few: "{n} задачи в {list}",
    many: "{n} задач в {list}",
    other: "{n} задачи в {list}",
  },
};

afterEach(() => {
  __setCatalogForTests("en", null);
  setMissingReporter(() => {});
});

describe("English (no catalogue)", () => {
  it("is the running language in a test environment without localStorage", () => {
    expect(lang()).toBe("en");
    expect(locale()).toBe("en");
  });

  it("returns the text with its placeholders filled", () => {
    expect(T("Add a task to {list}", { list: "Work" })).toBe("Add a task to Work");
    expect(T("Undo")).toBe("Undo");
    expect(T("{a} and {b}", { a: 1, b: "two" })).toBe("1 and two");
  });

  it("leaves a placeholder without a value as it is", () => {
    expect(T("Hello {name}")).toBe("Hello {name}");
  });

  it("chooses one for 1 and other for the rest, the count as it is", () => {
    expect(TN(1, "{n} task", "{n} tasks")).toBe("1 task");
    expect(TN(2, "{n} task", "{n} tasks")).toBe("2 tasks");
    expect(TN(0, "{n} task", "{n} tasks")).toBe("0 tasks");
    expect(TN(1000, "{n} task", "{n} tasks")).toBe("1000 tasks");
    expect(TN(2, "{n} task in {list}", "{n} tasks in {list}", { list: "Work" })).toBe("2 tasks in Work");
  });

  it("gives a text in pieces, a placeholder by its name", () => {
    expect(tx("or press {key} to jot one down")).toEqual(["or press ", { slot: "key" }, " to jot one down"]);
    expect(tx("{a}{b}")).toEqual([{ slot: "a" }, { slot: "b" }]);
    expect(tx("Undo")).toEqual(["Undo"]);
  });

  it("splits search words", () => {
    expect(tk("bin, remove")).toEqual(["bin", "remove"]);
  });

  it("knows no other English for a text", () => {
    expect(englishOf("Undo")).toBeUndefined();
  });

  it("reads a context's text", () => {
    expect(TC("menu", "Open")).toBe("Open");
  });

  it("reports nothing", () => {
    const reporter = vi.fn();
    setMissingReporter(reporter);
    T("Not in any catalogue");
    expect(reporter).not.toHaveBeenCalled();
  });
});

describe("Russian", () => {
  it("runs the language with its locale", () => {
    __setCatalogForTests("ru", RU);
    expect(lang()).toBe("ru");
    expect(locale()).toBe("ru");
  });

  it("returns the entry with its placeholders filled", () => {
    __setCatalogForTests("ru", RU);
    expect(T("Undo")).toBe("Отменить");
    expect(T("Add a task to {list}", { list: "Работа" })).toBe("Добавить задачу в Работа");
  });

  it("reads a context's entry under context|text", () => {
    __setCatalogForTests("ru", RU);
    expect(TC("menu", "Open")).toBe("Открыть");
  });

  it("chooses one / few / many by the Russian plural rules", () => {
    __setCatalogForTests("ru", RU);
    const forms = [1, 2, 5, 11, 21, 22, 25, 111].map((n) => TN(n, "{n} task", "{n} tasks"));
    expect(forms).toEqual(["1 задача", "2 задачи", "5 задач", "11 задач", "21 задача", "22 задачи", "25 задач", "111 задач"]);
    expect(TN(1.5, "{n} task", "{n} tasks")).toBe("1,5 задачи");
    expect(TN(3, "{n} task in {list}", "{n} tasks in {list}", { list: "Работа" })).toBe("3 задачи в Работа");
  });

  it("formats the count in the Russian way", () => {
    __setCatalogForTests("ru", RU);
    expect(TN(1000, "{n} task", "{n} tasks")).toBe(`${new Intl.NumberFormat("ru").format(1000)} задач`);
  });

  it("shows English for a missing entry and reports each key once", () => {
    const reporter = vi.fn();
    setMissingReporter(reporter);
    __setCatalogForTests("ru", RU);
    expect(T("Redo")).toBe("Redo");
    expect(T("Redo")).toBe("Redo");
    expect(T("Move to {list}", { list: "Работа" })).toBe("Move to Работа");
    expect(TC("state", "Open")).toBe("Open");
    expect(TN(5, "{n} day", "{n} days")).toBe("5 days");
    expect(TN(1, "{n} day", "{n} days")).toBe("1 day");
    expect(reporter.mock.calls).toEqual([["Redo"], ["Move to {list}"], ["state|Open"], ["{n} day|{n} days"]]);
  });

  it("treats an entry of the wrong shape as missing", () => {
    const reporter = vi.fn();
    setMissingReporter(reporter);
    __setCatalogForTests("ru", { Undo: { one: "a", few: "b", many: "c", other: "d" }, "{n} task|{n} tasks": "задачи" });
    expect(T("Undo")).toBe("Undo");
    expect(TN(2, "{n} task", "{n} tasks")).toBe("2 tasks");
    expect(reporter).toHaveBeenCalledTimes(2);
  });

  it("keeps the translation's order of the pieces", () => {
    __setCatalogForTests("ru", { "Photo by {name} on {site}": "{site}: фото {name}" });
    expect(tx("Photo by {name} on {site}")).toEqual([{ slot: "site" }, ": фото ", { slot: "name" }]);
  });

  it("puts its own search words before the English ones", () => {
    __setCatalogForTests("ru", RU);
    expect(tk("bin, remove")).toEqual(["корзина", "убрать", "выбросить", "bin", "remove"]);
    expect(tk("undo, back")).toEqual(["undo", "back"]);
  });

  it("formats a number among the placeholders", () => {
    __setCatalogForTests("ru", RU);
    expect(t("Add a task to {list}", { list: 1.5 })).toBe("Добавить задачу в 1,5");
  });

  it("gives the English of a text and of a whole computation, for the palette", () => {
    __setCatalogForTests("ru", RU);
    expect(englishOf("Отменить")).toBe("Undo");
    expect(englishOf("Открыть")).toBe("Open");
    expect(englishOf("Совсем другое")).toBeUndefined();
    expect(inEnglish(() => `${t("Undo")} ${TN(2, "{n} task", "{n} tasks")} ${lang()}`)).toBe("Undo 2 tasks en");
    expect(inEnglish(() => t("Add a task to {list}", { list: t("Undo") }))).toBe("Add a task to Undo");
    const made = t("Undo"); // a name made at module load, in the UI language
    expect(inEnglish(() => t("Add a task to {list}", { list: made }))).toBe("Add a task to Undo");
    expect(() =>
      inEnglish(() => {
        throw new Error("title");
      }),
    ).toThrow("title");
    expect(t("Undo")).toBe("Отменить");
    expect(lang()).toBe("ru");
  });

  it("does not take inherited properties for entries", () => {
    __setCatalogForTests("ru", RU);
    expect(T("constructor")).toBe("constructor");
    expect(T("toString")).toBe("toString");
  });
});

describe("numbers and regional formats", () => {
  it("prints a number as it is in English (ruling R3)", () => {
    expect([0, 12, 1.2, 0.98, 1000, -5].map(formatNumber)).toEqual(["0", "12", "1.2", "0.98", "1000", "-5"]);
  });

  it("formats a number in the UI language's way otherwise", () => {
    __setCatalogForTests("ru", RU);
    const ru = new Intl.NumberFormat("ru");
    expect([12, 1.2, 0.98, 1000, -5].map(formatNumber)).toEqual([12, 1.2, 0.98, 1000, -5].map((n) => ru.format(n)));
    expect(formatNumber(1.2)).toBe("1,2");
  });

  it("joins the parts of a sentence", () => {
    expect([[], ["a"], ["a", "b"], ["a", "b", "c"]].map(formatList)).toEqual(["", "a", "a and b", "a, b and c"]);
    __setCatalogForTests("ru", RU);
    expect(formatList(["а", "б", "в"])).toBe("а, б и в");
  });

  it("keeps the device's regional locale when it speaks the UI language, else the UI language's locale (spec §5)", () => {
    expect(regionalLocale("en-GB")).toBe("en-GB");
    expect(regionalLocale("ru-RU")).toBe("en");
    __setCatalogForTests("ru", RU);
    expect(regionalLocale("ru-RU")).toBe("ru-RU");
    expect(regionalLocale("en-US")).toBe("ru");
  });
});

// The module resolves the language and awaits its catalogue at its own top level, so a module-level string of a module
// that imports it (a command title) is already in the UI language (spec §6.3). Each case starts a fresh module registry.
describe("start", () => {
  const FIXTURE = "../../../../test/fixtures/i18n/module-title";

  function storage(values: Record<string, string>): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
    return { getItem: (k) => values[k] ?? null, setItem() {}, removeItem() {} };
  }

  afterEach(() => {
    vi.doUnmock("./catalogs/ru");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("gives a module-level string of a dependent module the mirrored language's text", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", storage({ "tp.lang": "ru" }));
    vi.stubGlobal("navigator", { language: "en-US", languages: ["en-US"] });
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.doMock("./catalogs/ru", () => ({ default: { Undo: "Отменить" } }));
    const { TITLE } = (await import(FIXTURE)) as { TITLE: string };
    expect(TITLE).toBe("Отменить");
    const i18n = await import("./index");
    expect(i18n.lang()).toBe("ru");
    expect((globalThis.document as { documentElement: { lang: string } }).documentElement.lang).toBe("ru");
  });

  it("follows the browser without a mirror", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", storage({}));
    vi.stubGlobal("navigator", { language: "ru-RU", languages: ["zh-CN", "ru-RU"] });
    vi.doMock("./catalogs/ru", () => ({ default: { Undo: "Отменить" } }));
    const { TITLE } = (await import(FIXTURE)) as { TITLE: string };
    expect(TITLE).toBe("Отменить");
  });

  it("speaks English in the live demo unless its address names a language", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", storage({ "tp.lang": "ru" }));
    vi.stubGlobal("navigator", { language: "ru-RU", languages: ["ru-RU"] });
    vi.stubGlobal("location", { pathname: "/app/demo", search: "" });
    vi.doMock("./catalogs/ru", () => ({ default: { Undo: "Отменить" } }));
    expect((await import("./index")).lang()).toBe("en");
    vi.resetModules();
    vi.stubGlobal("location", { pathname: "/app/demo", search: "?lang=ru" });
    expect((await import("./index")).lang()).toBe("ru");
  });

  it("never loads the Russian catalogue on an English start", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", storage({}));
    vi.stubGlobal("navigator", { language: "en-US", languages: ["en-US"] });
    const factory = vi.fn(() => ({ default: { Undo: "Отменить" } }));
    vi.doMock("./catalogs/ru", factory);
    const i18n = await import("./index");
    expect(factory).not.toHaveBeenCalled();
    expect(i18n.lang()).toBe("en");
  });

  it("runs English where localStorage is missing, whatever the browser says", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("navigator", { language: "ru-RU", languages: ["ru-RU"] });
    const { TITLE } = (await import(FIXTURE)) as { TITLE: string };
    expect(TITLE).toBe("Undo");
  });

  it("follows the browser where reading localStorage throws (blocked site data)", async () => {
    vi.resetModules();
    vi.stubGlobal("navigator", { language: "ru-RU", languages: ["ru-RU"] });
    vi.doMock("./catalogs/ru", () => ({ default: { Undo: "Отменить" } }));
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      const i18n = await import("./index");
      expect(i18n.lang()).toBe("ru");
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it("runs English and reports once when the catalogue does not load", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", storage({ "tp.lang": "ru" }));
    vi.stubGlobal("navigator", { language: "ru-RU", languages: ["ru-RU"] });
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.doMock("./catalogs/ru", () => {
      throw new Error("offline");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { TITLE } = (await import(FIXTURE)) as { TITLE: string };
    expect(TITLE).toBe("Undo");
    const i18n = await import("./index");
    expect(i18n.lang()).toBe("en");
    expect(i18n.locale()).toBe("en");
    expect((globalThis.document as { documentElement: { lang: string } }).documentElement.lang).toBe("en");
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("a chosen language", () => {
  function device(values: Record<string, string> = {}) {
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => values[k] ?? null,
      setItem: (k: string, v: string) => void (values[k] = v),
      removeItem: (k: string) => void delete values[k],
    });
    vi.stubGlobal("navigator", { language: "de-CH", languages: ["de-CH"] });
    return values;
  }

  afterEach(() => vi.unstubAllGlobals());

  it("mirrors the synced choice and says whether the next start speaks another language", () => {
    const values = device();
    expect(mirrorLanguage("ru")).toBe(true);
    expect(values["tp.lang"]).toBe("ru");
    expect(mirrorLanguage("en")).toBe(false);
    expect(values["tp.lang"]).toBe("en");
    expect(mirrorLanguage("")).toBe(true); // Auto on a German browser
    expect("tp.lang" in values).toBe(false);
    expect(mirrorLanguage("klingon")).toBe(true); // a newer client's language reads as Auto
  });

  it("starts the app again in a task of its own, only for another language", async () => {
    vi.useFakeTimers();
    try {
      device();
      const reload = vi.fn();
      switchLanguage("en", reload);
      vi.runAllTimers();
      expect(reload).not.toHaveBeenCalled();
      switchLanguage("ru", reload);
      expect(reload).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
