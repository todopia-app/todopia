import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "../../model/account.svelte";
import { resetUuidv7ForTest } from "../../core/id";
import { LifePages, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { CURRENCY_IDS } from "../../life/domain/currencies";
import { createRecord, purgeRecord, updateRecord } from "../../life/mutations";
import { LIFE_AREAS, LIFE_PAGES } from "../../life/pages";
import { lifePreferences } from "../../life/preferences";
import type { UserSettings } from "../../sync";
import { installation } from "../../ui/install.svelte";
import { createCommands, createRegistry, type CommandArgs } from "..";
import type { LifeRecord } from "../../core/pb/todopia/sync/v1/entities_pb";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { lifeRecord, settings, task } from "../../../../test/sync-fixtures";
import { commandDefs } from ".";

// The commands of the life pages (ADR 0096, 0097): going to one, quick add, their data's one command and their settings.

const USER = "u1";

function setup(o: { records?: LifeRecord[]; settings?: UserSettings[] } = {}) {
  const engine = fakeEngine({ tasks: [task("a", { title: "A", status: TaskStatus.TODO })], lifeRecords: o.records, settings: o.settings ?? [settings("s1", USER)] });
  const ctx = fakeContext(engine, { account: { account: { userId: USER } } as unknown as Account });
  return { engine, ctx, ui: ctx.ui, cmds: createCommands(ctx, createRegistry(commandDefs), { apple: false }) };
}
const dataOf = (engine: ReturnType<typeof setup>["engine"]) => Object.fromEntries([...engine.lifeRecords.values()].map((r) => [`${r.collection}/${r.key}`, JSON.parse(r.data) as unknown]));

beforeEach(() => resetUuidv7ForTest());

describe("the live demo", () => {
  it("has no pages, no quick add and no language of its own: they would reach this device's storage", () => {
    const engine = fakeEngine({ settings: [settings("s1", USER)] });
    const cmds = createCommands(fakeContext(engine, { demo: true, account: { account: { userId: USER } } as unknown as Account }), createRegistry(commandDefs), { apple: false });
    const asked = [cmds.available("nav.page", { page: "today" }), cmds.available("life.quickAdd"), cmds.available("life.addAccount"), cmds.available("life.transfer"), cmds.available("settings.sideMenu"), cmds.available("life.livingSky"), cmds.available("life.setCurrency", { currency: "EUR" }), cmds.available("settings.language", { language: "de" })];
    expect(asked).toEqual(asked.map(() => false));
  });
});

describe("nav.page", () => {
  it("offers every page and every life area, each with its own words", () => {
    const { cmds } = setup();
    const variants = cmds.variants("nav.page") as CommandArgs["nav.page"][];
    expect(variants).toEqual([...LIFE_PAGES.map((page) => ({ page })), ...LIFE_AREAS.map((area) => ({ page: "area", area }))]);
    const titles = variants.map((a) => cmds.title("nav.page", a));
    expect(new Set(titles).size).toBe(variants.length);
    expect(cmds.title("nav.page", { page: "journal" })).toBe("Go to journal");
    expect(cmds.keywords("nav.page", { page: "money" })).toContain("spending");
    expect(cmds.keywords("nav.page", { page: "area", area: "body" })).toEqual([]);
  });

  it("goes there, and closes an open goal, which lies over the page", () => {
    const { cmds, ui } = setup();
    ui.openGoal("g1");
    expect(cmds.run("nav.page", { page: "journal" })).toBe("ran");
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "page", page: "journal" });
    expect(ui.goal()).toBeUndefined();
    cmds.run("nav.page", { page: "area", area: "mind" });
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "page", page: "area", area: "mind" });
    // An area belongs to the page of the areas only.
    cmds.run("nav.page", { page: "today", area: "mind" });
    expect(ui.navigate).toHaveBeenLastCalledWith({ name: "page", page: "today" });
  });

  it("knows no other page, and no area without a name", () => {
    const { cmds, ui } = setup();
    for (const a of [{ page: "nowhere" as "today" }, { page: "area" as const }, { page: "area" as const, area: "soul" as "mind" }]) expect(cmds.run("nav.page", a)).toBe("unavailable");
    expect(ui.navigate).not.toHaveBeenCalled();
  });
});

describe("life.quickAdd", () => {
  it("opens over the calendar and the pages, not over another overlay, the settings or an assistant's request", () => {
    const { cmds, ui } = setup();
    for (const route of [{ name: "home" }, { name: "page", page: "money" }] as const) {
      ui.route.mockReturnValue(route);
      expect(cmds.available("life.quickAdd")).toBe(true);
    }
    for (const route of [{ name: "settings" }, { name: "connect", request: "r" }] as const) {
      ui.route.mockReturnValue(route);
      expect(cmds.available("life.quickAdd")).toBe(false);
    }
    ui.route.mockReturnValue({ name: "home" });
    cmds.run("life.quickAdd");
    expect(ui.showOverlay).toHaveBeenCalledWith("jot");
    expect(cmds.available("life.quickAdd")).toBe(false);
  });
});

describe("the money's forms", () => {
  const account = (id: string) => lifeRecord(`r-${id}`, "accounts", id, { name: id });

  it("open over the calendar and the pages, not over the settings or an assistant's request", () => {
    const { cmds, ui } = setup({ records: [account("card"), account("cash")] });
    for (const [id, overlay] of [["life.addAccount", "account"], ["life.transfer", "transfer"]] as const) {
      ui.route.mockReturnValue({ name: "home" });
      expect(cmds.run(id)).toBe("ran");
      expect(ui.showOverlay).toHaveBeenLastCalledWith(overlay);
      for (const route of [{ name: "settings" }, { name: "connect", request: "r" }] as const) {
        ui.route.mockReturnValue(route);
        expect(cmds.available(id)).toBe(false);
      }
    }
  });

  it("a transfer takes two accounts; two rows of one are one", () => {
    expect(setup().cmds.available("life.transfer")).toBe(false);
    expect(setup({ records: [account("card"), lifeRecord("twin", "accounts", "card", {})] }).cmds.available("life.transfer")).toBe(false);
    expect(setup({ records: [account("card"), account("cash")] }).cmds.available("life.transfer")).toBe(true);
  });
});

describe("life.change", () => {
  it("is one step whatever it writes: ⌘Z takes all of it back, ⇧⌘Z brings it again", () => {
    const { cmds, engine } = setup({ records: [lifeRecord("r1", "habits", "read", { val: 1 }), lifeRecord("r2", "notes", "n", { t: "Soup" })] });
    const before = dataOf(engine);
    cmds.run("life.change", { mutations: [updateRecord("r1", '{"val":2}'), purgeRecord("r2"), createRecord("doc", "petals:2027-01-04", '{"v":10}', "r3")] });
    const after = { "habits/read": { val: 2 }, "doc/petals:2027-01-04": { v: 10 } };
    expect(dataOf(engine)).toEqual(after);
    expect(cmds.run("app.undo")).toBe("ran");
    expect(dataOf(engine)).toEqual(before);
    expect([...engine.lifeRecords.keys()].sort()).toEqual(["r1", "r2"]);
    expect(cmds.available("app.undo")).toBe(false);
    cmds.run("app.redo");
    expect(dataOf(engine)).toEqual(after);
  });

  it("leaves no undo step for what the clock wrote", () => {
    const { cmds, engine } = setup();
    expect(cmds.run("life.change", { mutations: [createRecord("doc", "tasks:2027-01-04", '{"v":1}')], undo: false })).toBe("ran");
    expect(engine.lifeRecords.size).toBe(1);
    expect(cmds.available("app.undo")).toBe(false);
  });

  it("leaves a notice's Undo on the screen when a count wrote it, not when a person did", () => {
    const { cmds } = setup();
    const dismissed = vi.fn();
    cmds.onHistoryChange(dismissed);
    cmds.run("life.change", { mutations: [createRecord("doc", "tasks:2027-01-04", '{"v":1}')], undo: false });
    expect(dismissed).not.toHaveBeenCalled();
    cmds.run("life.change", { mutations: [createRecord("notes", "a", '{"t":"Soup"}')], undo: true });
    expect(dismissed).toHaveBeenCalledOnce();
  });

  it("joins the changes of one text into one step", () => {
    const { cmds, engine } = setup({ records: [lifeRecord("r1", "moods", "2027-01-04", { text: "R" })] });
    for (const text of ["Ra", "Rai", "Rain"]) cmds.run("life.change", { mutations: [updateRecord("r1", JSON.stringify({ text }))], undo: true, coalesce: "life:moods/2027-01-04" });
    cmds.run("app.undo");
    expect(dataOf(engine)).toEqual({ "moods/2027-01-04": { text: "R" } });
    expect(cmds.available("app.undo")).toBe(false);
  });

  it("does nothing without a mutation", () => {
    const { cmds, engine } = setup();
    cmds.run("life.change", { mutations: [] });
    expect(engine.calls).toEqual([]);
    expect(cmds.available("app.undo")).toBe(false);
  });
});

describe("the settings of the pages", () => {
  it("the side menu is off until it is switched on, and hidden again, without an undo step (ADR 0111)", () => {
    const { cmds, engine } = setup();
    expect(cmds.title("settings.sideMenu")).toBe("Show the side menu");
    cmds.run("settings.sideMenu");
    expect(engine.settings.get("s1")!.lifePages).toBe(LifePages.ON);
    expect(cmds.title("settings.sideMenu")).toBe("Hide the side menu");
    cmds.run("settings.sideMenu");
    expect(engine.settings.get("s1")!.lifePages).toBe(LifePages.OFF);
    expect(cmds.available("app.undo")).toBe(false);
  });

  it("the side menu waits for the settings row", () => {
    expect(setup({ settings: [] }).cmds.available("settings.sideMenu")).toBe(false);
  });

  it("name, currency and sky are written to the pages' own records", () => {
    const { cmds, engine } = setup();
    cmds.run("life.setName", { name: "  Aria " });
    cmds.run("life.setCurrency", { currency: "EUR" });
    cmds.run("life.livingSky");
    expect(lifePreferences(engine)).toEqual({ name: "Aria", currency: "EUR", livingSky: false });
    expect([...engine.lifeRecords.values()].map((r) => `${r.collection}/${r.key}`).sort()).toEqual(["doc/profile", "doc/settings"]);
    expect(cmds.available("app.undo")).toBe(false);
    const calls = engine.calls.length;
    cmds.run("life.setCurrency", { currency: "EUR" });
    expect(engine.calls).toHaveLength(calls);
  });

  it("offers every currency, and no other", () => {
    const { cmds } = setup();
    expect((cmds.variants("life.setCurrency") as CommandArgs["life.setCurrency"][]).map((a) => a.currency)).toEqual([...CURRENCY_IDS]);
    expect(cmds.title("life.setCurrency", { currency: "PLN" })).toContain("PLN");
    expect(cmds.run("life.setCurrency", { currency: "XXX" as "EUR" })).toBe("unavailable");
  });
});

describe("app.install", () => {
  it("asks where the browser can ask, else shows the steps in the settings; hidden where neither helps", () => {
    const { cmds, ui } = setup();
    const way = vi.spyOn(installation, "way", "get");
    const ask = vi.spyOn(installation, "ask").mockResolvedValue();
    try {
      way.mockReturnValue(null);
      expect(cmds.available("app.install")).toBe(false);
      way.mockReturnValue("prompt");
      cmds.run("app.install");
      expect(ask).toHaveBeenCalledOnce();
      expect(ui.navigate).not.toHaveBeenCalled();
      way.mockReturnValue("share");
      cmds.run("app.install");
      expect(ui.navigate).toHaveBeenCalledWith({ name: "settings", section: "pages" });
      expect(ask).toHaveBeenCalledOnce();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
