import { describe, expect, it } from "vitest";
import type { Route } from "../lib/commands";
import { AUTH_PATHS } from "../lib/features/auth/routes";
import { LIFE_AREAS, LIFE_PAGES, pagePath } from "../lib/life/pages";
import { createRouter, parseRoute, routePath } from "./router.svelte";

/** A consent request's id, as `/oauth/authorize` names it in `/app/connect/<request>` (AI assistants spec §1.2). */
const REQUEST = "0193f5a2-7c1d-4b3e-9f00-1a2b3c4d5e6f";
const OTHER = "0193f5a2-7c1d-4b3e-9f00-6f5e4d3c2b1a";

describe("parseRoute", () => {
  it("maps /app/settings to settings and everything else to home", () => {
    expect(parseRoute("/app/settings")).toEqual({ name: "settings" });
    expect(parseRoute("/app/settings/")).toEqual({ name: "settings" });
    expect(parseRoute("/app/")).toEqual({ name: "home" });
    expect(parseRoute("/app")).toEqual({ name: "home" });
    expect(parseRoute("/app/xyz")).toEqual({ name: "home" });
    expect(parseRoute("/app/signin")).toEqual({ name: "home" });
  });

  it("maps every life page and every life area to itself (ADR 0097); an area needs its name, no other page takes one", () => {
    for (const page of LIFE_PAGES) {
      expect(parseRoute(pagePath(page))).toEqual({ name: "page", page });
      expect(parseRoute(`${pagePath(page)}/`)).toEqual({ name: "page", page });
    }
    for (const area of LIFE_AREAS) expect(parseRoute(`/app/area/${area}`)).toEqual({ name: "page", page: "area", area });
    for (const path of ["/app/area", "/app/area/", "/app/area/soul", "/app/today/body", "/app/Today", "/app/calendar", "/today", "/app/area/body/more"]) expect(parseRoute(path), path).toEqual({ name: "home" });
  });

  it("no page has an address of the sign-in: a password set at /app/reset leads to the calendar", () => {
    const pages: string[] = LIFE_PAGES.map((page) => pagePath(page));
    for (const path of Object.values(AUTH_PATHS)) {
      expect(pages).not.toContain(path);
      expect(parseRoute(path), path).toEqual({ name: "home" });
    }
  });

  it("maps /app/goals/<goal uuid> to that goal's page among the life pages; any other id is home (ADR 0100)", () => {
    expect(parseRoute(`/app/goals/${REQUEST}`)).toEqual({ name: "page", page: "goals", goal: REQUEST });
    expect(parseRoute(`/app/goals/${REQUEST}/`)).toEqual({ name: "page", page: "goals", goal: REQUEST });
    expect(parseRoute(`/app/goals/${REQUEST.toUpperCase()}`)).toEqual({ name: "page", page: "goals", goal: REQUEST });
    for (const path of ["/app/goals/studio", `/app/goals/${REQUEST}0`, `/app/goals/${REQUEST}/steps`, `/app/books/${REQUEST}`]) expect(parseRoute(path), path).toEqual({ name: "home" });
  });

  it("maps /app/connect/<request uuid> to the consent route; any other id is home", () => {
    expect(parseRoute(`/app/connect/${REQUEST}`)).toEqual({ name: "connect", request: REQUEST });
    expect(parseRoute(`/app/connect/${REQUEST}/`)).toEqual({ name: "connect", request: REQUEST });
    expect(parseRoute(`/app/connect/${REQUEST.toUpperCase()}`)).toEqual({ name: "connect", request: REQUEST.toUpperCase() });
    expect(parseRoute("/app/connect")).toEqual({ name: "home" });
    expect(parseRoute("/app/connect/")).toEqual({ name: "home" });
    expect(parseRoute("/app/connect/not-a-request")).toEqual({ name: "home" });
    expect(parseRoute(`/app/connect/${REQUEST}0`)).toEqual({ name: "home" });
    expect(parseRoute(`/app/connect/${REQUEST}/more`)).toEqual({ name: "home" });
    expect(parseRoute(`/app/connect/${REQUEST.replaceAll("-", "")}`)).toEqual({ name: "home" });
  });
});

describe("routePath", () => {
  it("round-trips through parseRoute; the dialog is not part of the path", () => {
    const routes: Route[] = [{ name: "home" }, { name: "settings" }, { name: "connect", request: REQUEST }, { name: "page", page: "money" }, { name: "page", page: "area", area: "mind" }, { name: "page", page: "goals", goal: REQUEST }, { name: "page", page: "library", book: "b_1-x" }];
    for (const r of routes) expect(parseRoute(routePath(r))).toEqual(r);
    expect(routePath({ name: "settings", dialog: "deleteAccount" })).toBe("/app/settings");
    expect(routePath({ name: "connect", request: REQUEST })).toBe(`/app/connect/${REQUEST}`);
  });
});

/** A browser history of entries {state, path}; `back()` fires popstate like a browser. */
function fakeWindow(path: string, state: unknown = null, search = "", hash = "") {
  const entries = [{ state, path, search }];
  let at = 0;
  const listeners: Array<() => void> = [];
  const location = {
    get pathname() {
      return entries[at]!.path;
    },
    get search() {
      return entries[at]!.search;
    },
    hash,
  };
  const split = (url: string) => {
    const i = url.indexOf("?");
    return i < 0 ? { path: url, search: "" } : { path: url.slice(0, i), search: url.slice(i) };
  };
  const history = {
    get state() {
      return entries[at]!.state;
    },
    get length() {
      return entries.length;
    },
    pushState(s: unknown, _t: string, url: string) {
      entries.splice(at + 1);
      entries.push({ state: s, ...split(url) });
      at++;
    },
    replaceState(s: unknown, _t: string, url: string) {
      entries[at] = { state: s, ...split(url) };
    },
    back: () => go(-1),
  };
  const win = {
    history,
    location,
    addEventListener(type: string, cb: () => void, o?: { signal?: AbortSignal }) {
      if (type !== "popstate") return;
      listeners.push(cb);
      o?.signal?.addEventListener("abort", () => listeners.splice(listeners.indexOf(cb), 1));
    },
  };
  const go = (delta: number) => {
    at += delta;
    for (const cb of listeners) cb();
  };
  return { win: win as unknown as Pick<Window, "history" | "addEventListener" | "location">, entries, go, listeners, at: () => at };
}

describe("createRouter", () => {
  it("starts from the path and replaces an unknown /app/* path by /app/ (query kept)", () => {
    const f = fakeWindow("/app/calendar", null, "?linked=github");
    const r = createRouter(f.win);
    expect(r.route).toEqual({ name: "home" });
    expect(f.entries).toEqual([{ state: null, path: "/app/", search: "?linked=github" }]);
  });

  it("navigate pushes a new path and updates the route", () => {
    const f = fakeWindow("/app/");
    const r = createRouter(f.win);
    r.navigate({ name: "settings" });
    expect(r.route).toEqual({ name: "settings" });
    expect(f.entries.map((e) => e.path)).toEqual(["/app/", "/app/settings"]);
  });

  it("keeps the dialog in history.state, not in the URL, and replaces the entry for it", () => {
    const f = fakeWindow("/app/settings");
    const r = createRouter(f.win);
    r.navigate({ name: "settings", dialog: "deleteAccount" });
    expect(r.route).toEqual({ name: "settings", dialog: "deleteAccount" });
    expect(f.entries).toEqual([{ state: { dialog: "deleteAccount" }, path: "/app/settings", search: "" }]);
    r.navigate({ name: "settings" });
    expect(r.route).toEqual({ name: "settings" });
    expect(f.entries).toEqual([{ state: null, path: "/app/settings", search: "" }]);
  });

  it("a reload never reopens the dialog: a stale dialog state is ignored and cleared", () => {
    // Browsers keep history.state across a reload; reopening the dialog would mail another code.
    const f = fakeWindow("/app/settings", { dialog: "deleteAccount" });
    const r = createRouter(f.win);
    expect(r.route).toEqual({ name: "settings" });
    expect(f.entries).toEqual([{ state: null, path: "/app/settings", search: "" }]);
  });

  it("popstate follows the path but never reopens a dialog", () => {
    const f = fakeWindow("/app/");
    const r = createRouter(f.win);
    r.navigate({ name: "settings", dialog: "deleteAccount" });
    expect(f.entries.map((e) => e.path)).toEqual(["/app/", "/app/settings"]);
    f.go(-1);
    expect(r.route).toEqual({ name: "home" });
    f.go(1); // forward into the entry whose state still names the dialog
    expect(r.route).toEqual({ name: "settings" });
    expect(f.entries[1]).toEqual({ state: null, path: "/app/settings", search: "" });
  });

  it("popstate to another /app/* path (an auth path) lands on /app/", () => {
    const f = fakeWindow("/app/");
    const r = createRouter(f.win);
    f.win.history.pushState(null, "", "/app/signup");
    f.go(0);
    expect(r.route).toEqual({ name: "home" });
    expect(f.entries[1]).toEqual({ state: null, path: "/app/", search: "" });
  });

  it("the settings section is part of the route, not of the URL or the state: switching it replaces the entry", () => {
    const f = fakeWindow("/app/");
    const r = createRouter(f.win);
    r.navigate({ name: "settings", section: "reminders" });
    expect(r.route).toEqual({ name: "settings", section: "reminders" });
    r.navigate({ name: "settings", section: "account" });
    expect(r.route).toEqual({ name: "settings", section: "account" });
    expect(f.entries).toEqual([
      { state: null, path: "/app/", search: "" },
      { state: null, path: "/app/settings", search: "" },
    ]);
  });

  it("starts on a consent path and keeps it; an invalid request id lands on /app/", () => {
    const f = fakeWindow(`/app/connect/${REQUEST}/`);
    const r = createRouter(f.win);
    expect(r.route).toEqual({ name: "connect", request: REQUEST });
    expect(f.entries).toEqual([{ state: null, path: `/app/connect/${REQUEST}`, search: "" }]);

    const bad = fakeWindow("/app/connect/nope");
    expect(createRouter(bad.win).route).toEqual({ name: "home" });
    expect(bad.entries).toEqual([{ state: null, path: "/app/", search: "" }]);
  });

  it("navigate to a consent route pushes its path; the same request adds no entry, another one does", () => {
    const f = fakeWindow("/app/");
    const r = createRouter(f.win);
    r.navigate({ name: "connect", request: REQUEST });
    r.navigate({ name: "connect", request: REQUEST });
    expect(r.route).toEqual({ name: "connect", request: REQUEST });
    r.navigate({ name: "connect", request: OTHER });
    expect(r.route).toEqual({ name: "connect", request: OTHER });
    expect(f.entries.map((e) => e.path)).toEqual(["/app/", `/app/connect/${REQUEST}`, `/app/connect/${OTHER}`]);
    f.go(-1);
    expect(r.route).toEqual({ name: "connect", request: REQUEST });
    f.go(-1);
    expect(r.route).toEqual({ name: "home" });
  });

  it("navigate to the current route adds no history entry", () => {
    const f = fakeWindow("/app/");
    const r = createRouter(f.win);
    r.navigate({ name: "home" });
    expect(f.entries).toHaveLength(1);
  });

  it("dispose stops listening to popstate", () => {
    const f = fakeWindow("/app/");
    const r = createRouter(f.win);
    expect(f.listeners).toHaveLength(1);
    r.dispose();
    expect(f.listeners).toHaveLength(0);
  });
});

describe("the page used last (ADR 0097)", () => {
  const last = () => ({ name: "page", page: "journal" }) as const;

  it("opens on a bare start, in the address too, with no entry of its own", () => {
    const f = fakeWindow("/app/");
    expect(createRouter(f.win, "/app/", false, last).route).toEqual({ name: "page", page: "journal" });
    expect(f.entries).toEqual([{ state: null, path: "/app/journal", search: "" }]);
  });

  it("gives way to an address that asks for something: a page, the settings, a question, a fragment", () => {
    expect(createRouter(fakeWindow("/app/money").win, "/app/", false, last).route).toEqual({ name: "page", page: "money" });
    expect(createRouter(fakeWindow("/app/settings").win, "/app/", false, last).route).toEqual({ name: "settings" });
    // The menu's own link to the calendar, opened in a tab of its own.
    const f = fakeWindow("/app/calendar");
    expect(createRouter(f.win, "/app/", false, last).route).toEqual({ name: "home" });
    for (const f of [fakeWindow("/app/", null, "?task=t1"), fakeWindow("/app/", null, "", "#theme=dark")]) expect(createRouter(f.win, "/app/", false, last).route).toEqual({ name: "home" });
  });

  it("is the calendar when nothing is remembered, and is asked only once: going to the calendar stays there", () => {
    expect(createRouter(fakeWindow("/app/").win, "/app/", false, () => undefined).route).toEqual({ name: "home" });
    const f = fakeWindow("/app/");
    const r = createRouter(f.win, "/app/", false, last);
    r.navigate({ name: "home" });
    expect(r.route).toEqual({ name: "home" });
    f.go(-1);
    expect(r.route).toEqual({ name: "page", page: "journal" });
    f.go(1);
    expect(r.route).toEqual({ name: "home" });
  });
});

describe("createRouter on the demo (ADR 0042)", () => {
  it("shows a page for a scene that needs one, with no history entry", () => {
    const f = fakeWindow("/app/demo");
    const r = createRouter(f.win, "/app/demo", true);
    r.navigate({ name: "settings", section: "import" });
    expect(r.route).toEqual({ name: "settings", section: "import" });
    r.navigate({ name: "home" });
    expect(r.route).toEqual({ name: "home" });
    expect(f.entries).toEqual([{ state: null, path: "/app/demo", search: "" }]);
  });

  it("keeps /app/demo as its home and touches no history entry (the hash stays)", () => {
    const f = fakeWindow("/app/demo");
    const r = createRouter(f.win, "/app/demo");
    expect(r.route).toEqual({ name: "home" });
    expect(f.entries).toEqual([{ state: null, path: "/app/demo", search: "" }]);
  });

  it("has no settings route", () => {
    const f = fakeWindow("/app/demo");
    const r = createRouter(f.win, "/app/demo");
    r.navigate({ name: "settings" });
    expect(r.route).toEqual({ name: "home" });
    expect(f.entries).toHaveLength(1);
  });
});

describe("a book open for reading", () => {
  const shelf = { name: "page", page: "library" } as const;
  const book = { ...shelf, book: "b1" };
  it("is closed by the step back to where it was opened, so that Back does not open it again", () => {
    const f = fakeWindow("/app/today");
    const r = createRouter(f.win);
    r.navigate(book);
    expect(r.route).toEqual(book);
    r.navigate(shelf);
    expect(r.route).toEqual({ name: "page", page: "today" });
    expect(f.win.location.pathname).toBe("/app/today");
  });
  it("that the app started on gives its place to the shelf", () => {
    const f = fakeWindow("/app/library/b1");
    const r = createRouter(f.win);
    expect(r.route).toEqual(book);
    r.navigate(shelf);
    expect(r.route).toEqual(shelf);
    expect(f.win.history.length).toBe(1);
  });
});
