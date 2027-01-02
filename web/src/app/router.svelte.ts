import { isBareStart } from "./last-page";
import type { Route } from "../lib/commands";
import { isLifeArea, pageOfPath, pagePath } from "../lib/life/pages";

// The signed-in app's router (spec M1c §4.4): `/app/` (home), `/app/settings` and the consent page of an assistant's
// request, `/app/connect/<request uuid>` (AI assistants spec §1.2), with `history.pushState` + `popstate`. The settings
// dialog is part of the route but not of the URL: it is written to the entry's `history.state` and never read back,
// because browsers keep `history.state` across a reload and on back/forward, and reopening the delete dialog would mail
// another code. A reload or a history step therefore always lands on the plain screen. The settings section
// (settings polish 2026-11-21) is part of the route only: switching it replaces the entry, and a reload or a
// history step shows the screen's own choice.

type Win = Pick<Window, "history" | "addEventListener" | "location">;

const SETTINGS = "/app/settings";
const CONNECT = /^\/app\/connect\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** A life page (ADR 0097): `/app/journal`, `/app/area/body`. */
const PAGE = /^\/app\/([a-z]+)(?:\/([a-z]+))?$/;

/** A goal's own page (ADR 0100). */
const GOAL = /^\/app\/goals\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** A book open for reading (ADR 0114). */
const BOOK = /^\/app\/library\/([\w-]{1,128})$/;

/**
 * `/app/settings` → settings; `/app/<page>` → that life page; `/app/goals/<uuid>` → that goal's page; `/app/connect/<uuid>` → the consent route of that request; any other path (`/app/`,
 * `/app/xyz`, a connect path without a request id, an auth path) → home.
 */
export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "");
  const request = CONNECT.exec(path)?.[1];
  const goal = GOAL.exec(path)?.[1]?.toLowerCase();
  if (goal !== undefined) return { name: "page", page: "goals", goal };
  const book = BOOK.exec(path)?.[1];
  if (book !== undefined) return { name: "page", page: "library", book };
  const [, part = "", area] = PAGE.exec(path) ?? [];
  const page = pageOfPath(part);
  if (page && (page === "area") === (area !== undefined)) {
    if (page !== "area") return { name: "page", page };
    if (isLifeArea(area)) return { name: "page", page, area };
  }
  return path === SETTINGS ? { name: "settings" } : request ? { name: "connect", request } : { name: "home" };
}

/** The canonical path of a route (the dialog is not part of it). */
export function routePath(r: Route): `/app/${string}` {
  if (r.name === "page") {
    const own = r.goal ?? r.book;
    return own === undefined ? pagePath(r.page, r.area) : `${pagePath(r.page)}/${own}`;
  }
  return r.name === "settings" ? SETTINGS : r.name === "connect" ? `/app/connect/${r.request}` : "/app/";
}

function stateOf(r: Route): { dialog: "deleteAccount" } | null {
  return r.name === "settings" && r.dialog ? { dialog: r.dialog } : null;
}

const bookOf = (r: Route) => (r.name === "page" ? r.book : undefined);
const sectionOf = (r: Route) => (r.name === "settings" ? r.section : undefined);
// The path tells the routes and the consent requests apart.
const same = (a: Route, b: Route) =>
  routePath(a) === routePath(b) && stateOf(a)?.dialog === stateOf(b)?.dialog && sectionOf(a) === sectionOf(b);

export interface Router {
  readonly route: Route;
  navigate(r: Route): void;
  dispose(): void;
}

/**
 * `home` is `/app/` for the app and `/app/demo` for the live demo (ADR 0042): the demo has one route, home, and
 * never writes a history entry, so its URL keeps the `#theme=` fragment the landing's swatches set. `pages`: a scene of it
 * shows another page (the settings); it is held in memory, with no entry either.
 * `last`: the page a start on the bare `/app/` opens (the one used last on this device, ADR 0097); asked once.
 */
export function createRouter(win: Win = window, home: "/app/" | "/app/demo" = "/app/", pages = false, last?: () => Route | undefined): Router {
  if (home === "/app/demo") {
    if (pages) {
      let shown = $state.raw<Route>({ name: "home" });
      return {
        get route() {
          return shown;
        },
        navigate: (r) => void (shown = r),
        dispose() {},
      };
    }
    const only: Route = { name: "home" };
    return { route: only, navigate() {}, dispose() {} };
  }
  let route = $state.raw<Route>(parseRoute(win.location.pathname));

  // Read the current entry from the URL alone and make it canonical: an unknown `/app/*` path
  // becomes `/app/` (the query stays for whoever reads it next) and a stale dialog state is dropped.
  function settle() {
    route = parseRoute(win.location.pathname);
    const path = routePath(route);
    if (win.location.pathname !== path || win.history.state !== null) {
      win.history.replaceState(null, "", path + win.location.search);
    }
  }
  const isBare = isBareStart(win.location);
  settle();
  const back = isBare ? last?.() : undefined;
  if (back) {
    route = back;
    win.history.replaceState(null, "", routePath(back));
  }

  /** The entry before the open book is the page it was opened from. */
  let isOpenedHere = false;

  const stop = new AbortController();
  win.addEventListener("popstate", settle, { signal: stop.signal });

  return {
    get route() {
      return route;
    },
    navigate(r) {
      if (same(r, route)) return;
      const path = routePath(r);
      // A closed book leaves no way forward into it on a phone's Back: closing is the step back to where it was opened.
      if (bookOf(route) !== undefined && r.name === "page" && r.page === "library" && r.book === undefined) {
        if (isOpenedHere) return win.history.back();
        win.history.replaceState(null, "", path);
        route = r;
        return;
      }
      isOpenedHere = bookOf(r) !== undefined;
      // Opening or closing the dialog replaces the entry: no history step reopens it.
      if (path === win.location.pathname) win.history.replaceState(stateOf(r), "", path);
      else win.history.pushState(stateOf(r), "", path);
      route = r;
    },
    dispose: () => stop.abort(),
  };
}
