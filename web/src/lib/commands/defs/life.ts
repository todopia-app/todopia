import { t, tk } from "../../core/i18n";
import { CURRENCY_IDS } from "../../life/domain/currencies";
import { lifePreferences, setCurrency as writeCurrency, setLifeName, setLivingSky } from "../../life/preferences";
import { installation } from "../../ui/install.svelte";
import { isLifeArea, isLifePage, LIFE_AREAS, LIFE_PAGES, type LifeArea, type LifePage } from "../../life/pages";
import { preferences, setNavHidden } from "../../model/settings";
import type { Command, CommandArgs, CommandContext } from "../types";
import { leaveGoal } from "./goal";
import { row } from "./settings";

// The life pages (ADR 0096, 0097): going to one, quick add, the side menu, and the one command their data goes through.

const PAGE_TITLES: Record<Exclude<LifePage, "area">, string> = {
  today: t("Go to Today"),
  goals: t("Go to goals"),
  journal: t("Go to journal"),
  library: t("Go to books"),
  money: t("Go to money"),
  vision: t("Go to pinboard"),
  notes: t("Go to notes"),
  reset: t("Go to weekly check-in"),
  trophies: t("Go to keepsakes"),
};
const PAGE_WORDS: Record<Exclude<LifePage, "area">, readonly string[]> = {
  today: tk("home, habits, water, sleep, mood, breathe"),
  goals: tk("dreams, steps"),
  journal: tk("diary, mood, gratitude"),
  library: tk("library, shelf, reading, read"),
  money: tk("budget, spending, expenses"),
  vision: tk("vision, pinboard, photos, dreams"),
  notes: tk("note, write"),
  reset: tk("review, week, check-in"),
  trophies: tk("trophies, awards, streak"),
};
const AREA_TITLES: Record<LifeArea, string> = {
  body: t("Life area: Body"),
  mind: t("Life area: Mind"),
  work: t("Life area: Craft"),
  money: t("Life area: Money"),
  home: t("Life area: Home"),
  social: t("Life area: People"),
  growth: t("Life area: Play"),
};

type PageArgs = CommandArgs["nav.page"];
const isPage = (a: PageArgs | undefined): a is PageArgs => a !== undefined && isLifePage(a.page) && (a.page !== "area" || isLifeArea(a.area));

export const page: Command<"nav.page"> = {
  id: "nav.page",
  server: true, // the demo has no pages
  title: (_ctx, a) => (!isPage(a) ? t("Go to page") : a.page === "area" ? AREA_TITLES[a.area!] : PAGE_TITLES[a.page]),
  keywords: (a) => (isPage(a) && a.page !== "area" ? PAGE_WORDS[a.page] : []),
  searchOnly: true,
  variants: () => [...LIFE_PAGES.map((page) => ({ page })), ...LIFE_AREAS.map((area) => ({ page: "area" as const, area }))],
  keys: [{ shortcut: "h", title: t("Go to Today"), args: () => ({ page: "today" }) }],
  when: (_ctx, a) => isPage(a),
  run(ctx, a) {
    leaveGoal(ctx);
    ctx.ui.navigate({ name: "page", page: a.page, ...(a.page === "area" && { area: a.area }), ...(a.page === "library" && a.book !== undefined && { book: a.book }) });
    return { kind: "effect" };
  },
};

/** Settings and an assistant's request fill the window themselves. */
const hasRoom = (ctx: CommandContext): boolean => ctx.ui.route().name !== "connect" && ctx.ui.route().name !== "settings";

export const quickAdd: Command<"life.quickAdd"> = {
  id: "life.quickAdd",
  server: true,
  title: t("Jot it down"),
  shortcut: "q",
  input: true,
  keywords: tk("quick add, habit, expense, note, event, capture"),
  when: (ctx) => ctx.ui.overlay() === null && hasRoom(ctx),
  run(ctx) {
    ctx.ui.showOverlay("jot");
    return { kind: "effect" };
  },
};

export const addAccount: Command<"life.addAccount"> = {
  id: "life.addAccount",
  server: true,
  title: t("Add an account"),
  input: true,
  keywords: tk("money, cash, card, savings, balance"),
  searchOnly: true,
  when: (ctx) => hasRoom(ctx),
  run(ctx) {
    ctx.ui.showOverlay("account");
    return { kind: "effect" };
  },
};

export const transfer: Command<"life.transfer"> = {
  id: "life.transfer",
  server: true,
  title: t("Transfer money"),
  input: true,
  keywords: tk("money, accounts, exchange, withdraw"),
  searchOnly: true,
  // From one to another: it takes two.
  when: (ctx) => hasRoom(ctx) && new Set([...ctx.engine.lifeRecords.values()].filter((row) => row.collection === "accounts").map((row) => row.key)).size > 1,
  run(ctx) {
    ctx.ui.showOverlay("transfer");
    return { kind: "effect" };
  },
};

/**
 * The records a change on a life page wrote (`life/book.ts`): one step. `undo: false`: the clock or a count wrote them, not
 * the person. `coalesce`: one text while it is typed (ADR 0008).
 */
export const change: Command<"life.change"> = {
  id: "life.change",
  title: t("Change a life page"),
  internal: true,
  background: (a) => a.undo === false,
  when: (_ctx, a) => a !== undefined,
  run(_ctx, a) {
    if (!a.mutations.length) return null;
    return { kind: "data", mutations: [...a.mutations], ...(a.undo === false && { undo: false }), ...(a.coalesce && { coalesce: a.coalesce }) };
  },
};

export const sideMenu: Command<"settings.sideMenu"> = {
  id: "settings.sideMenu",
  server: true,
  title: (ctx) => (preferences(ctx.engine, ctx.account.account?.userId).navHidden ? t("Show the side menu") : t("Hide the side menu")),
  keywords: tk("navigation, rail, pages, habits, calendar only"),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const m = setNavHidden(row(ctx)!, !preferences(ctx.engine, ctx.account.account?.userId).navHidden);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};

const settingsStep = (m: ReturnType<typeof setLifeName>) => (m === null ? null : { kind: "data" as const, mutations: [m], undo: false as const });

export const setName: Command<"life.setName"> = {
  id: "life.setName",
  server: true,
  title: t("Your name on Today"),
  internal: true,
  when: (_ctx, a) => a !== undefined,
  run: (ctx, a) => settingsStep(setLifeName(ctx.engine, a.name)),
};

export const setCurrency: Command<"life.setCurrency"> = {
  id: "life.setCurrency",
  server: true,
  title: (_ctx, a) => (a === undefined ? t("Currency") : t("Currency: {code}", { code: a.currency })),
  keywords: tk("money, budget, spending"),
  searchOnly: true,
  variants: () => CURRENCY_IDS.map((currency) => ({ currency })),
  when: (_ctx, a) => CURRENCY_IDS.includes(a.currency),
  run: (ctx, a) => settingsStep(writeCurrency(ctx.engine, a.currency)),
};

export const livingSky: Command<"life.livingSky"> = {
  id: "life.livingSky",
  server: true,
  title: (ctx) => t("Today's sky: {mode}", { mode: lifePreferences(ctx.engine).livingSky ? t("My own hour") : t("As outside") }),
  keywords: tk("scene, day, night, light"),
  run: (ctx) => settingsStep(setLivingSky(ctx.engine, !lifePreferences(ctx.engine).livingSky)),
};

export const install: Command<"app.install"> = {
  id: "app.install",
  title: t("Install the app"),
  server: true,
  keywords: tk("home screen, phone, pwa, download, desktop"),
  when: () => installation.way !== null,
  run(ctx) {
    if (installation.way === "prompt") void installation.ask();
    else ctx.ui.navigate({ name: "settings", section: "pages" });
    return { kind: "effect" };
  },
};
