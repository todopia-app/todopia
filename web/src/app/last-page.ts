import type { Route } from "../lib/commands";
import { site } from "../lib/core/site";
import { isLifeArea, isLifePage } from "../lib/life/pages";

// What this device remembers of the side menu (ADR 0097 §1, §4): the page used last, which `/app/` opens again and its width. Not synced: a phone and a laptop are used differently.

const PAGE_KEY = "tp.page";
const WIDE_KEY = "tp.nav.wide";

type Store = Pick<Storage, "getItem" | "setItem"> | null;

/** A blocked or full storage remembers nothing; the app works all the same. */
function read(storage: Store, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function write(storage: Store, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // As above.
  }
}

/** `/app/` with nothing behind it opens the page used last; `/app/calendar`, a question or a fragment (a notification's task) means the calendar. */
export const isBareStart = ({ pathname, search, hash }: Pick<Location, "pathname" | "search" | "hash">, start: string = site.start): boolean =>
  (/^\/app\/*$/.test(pathname) || (start !== "calendar" && AFTER_SIGN_IN.test(pathname))) && search === "" && hash === "";
/** Where a person stands right after signing in: on a site that opens on a page that is a start like any other (ADR 0111). */
const AFTER_SIGN_IN = /^\/app\/(signin|signup|reset)\/*$/;

/** This tab's own page first, so that a reload stays where it was whatever another tab has opened since; a new tab opens the device's. */
export const tabThenDevice = (tab: Store, device: Store): NonNullable<Store> => ({
  getItem: (key) => read(tab, key) ?? read(device, key),
  setItem(key, value) {
    write(tab, key, value);
    write(device, key, value);
  },
});

/** The page used last, and on a new device the one the site opens on (`start`, ADR 0111); undefined for the calendar. */
export function lastPage(storage: Store, start: string = site.start): Extract<Route, { name: "page" }> | undefined {
  const [page = "", area] = (read(storage, PAGE_KEY) ?? start).split("/");
  if (!isLifePage(page)) return undefined;
  if (page !== "area") return { name: "page", page };
  return isLifeArea(area) ? { name: "page", page, area } : undefined;
}
export function rememberPage(storage: Store, route: Route): void {
  if (route.name === "home") write(storage, PAGE_KEY, "calendar");
  else if (route.name === "page") write(storage, PAGE_KEY, route.page === "area" ? `area/${route.area}` : route.page);
}

export const isWide = (storage: Store): boolean => read(storage, WIDE_KEY) === "1";
export const rememberWide = (storage: Store, wide: boolean): void => write(storage, WIDE_KEY, wide ? "1" : "0");
