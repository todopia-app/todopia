import { describe, expect, it, vi } from "vitest";
import { LIFE_AREAS, LIFE_PAGES } from "../lib/life/pages";
import { isBareStart, isWide, lastPage, rememberPage, rememberWide, tabThenDevice } from "./last-page";

// What this device remembers of the side menu (ADR 0097).

function memory(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), kept };
}
/** A browser that keeps nothing: every access throws, as Safari's blocked storage does. */
const blocked = {
  getItem: vi.fn(() => {
    throw new DOMException("blocked", "SecurityError");
  }),
  setItem: vi.fn(() => {
    throw new DOMException("full", "QuotaExceededError");
  }),
};

describe("the page used last", () => {
  it("is this tab's own on a reload, the device's in a new tab", () => {
    const [device, one] = [memory(), memory()];
    rememberPage(tabThenDevice(one, device), { name: "home" });
    rememberPage(tabThenDevice(memory(), device), { name: "page", page: "journal" });
    expect(lastPage(tabThenDevice(one, device))).toBeUndefined();
    expect(lastPage(tabThenDevice(memory(), device))).toEqual({ name: "page", page: "journal" });
    expect(lastPage(tabThenDevice(null, device))).toEqual({ name: "page", page: "journal" });
  });

  it("is asked for by the bare address alone", () => {
    const at = (href: string) => isBareStart(new URL(href, "https://todopia.app"));
    expect(["/app", "/app/"].map(at)).toEqual([true, true]);
    expect(["/app/calendar", "/app/?task=t1", "/app/#calendars=ok", "/app/today", "/app/demo"].map(at)).toEqual([false, false, false, false, false]);
  });

  it("is asked for after a sign-in too on a site that opens on a page (ADR 0111)", () => {
    const at = (path: string, start: string) => isBareStart(new URL(path, "https://x.app"), start);
    expect([at("/app/signin", "today"), at("/app/signin/", "today"), at("/app/", "today"), at("/app/signin?plan=chill", "today"), at("/app/calendar", "today")]).toEqual([true, true, true, false, false]);
    expect(at("/app/signin", "calendar")).toBe(false);
  });

  it("is the one remembered, with its area", () => {
    const store = memory();
    expect(lastPage(store)).toBeUndefined();
    for (const page of LIFE_PAGES) {
      rememberPage(store, { name: "page", page });
      expect(lastPage(store)).toEqual({ name: "page", page });
    }
    for (const area of LIFE_AREAS) {
      rememberPage(store, { name: "page", page: "area", area });
      expect(lastPage(store)).toEqual({ name: "page", page: "area", area });
    }
  });

  it("is the calendar after the calendar; the settings and an assistant's request change nothing", () => {
    const store = memory();
    rememberPage(store, { name: "page", page: "money" });
    rememberPage(store, { name: "settings" });
    rememberPage(store, { name: "connect", request: "r" });
    expect(lastPage(store)).toEqual({ name: "page", page: "money" });
    rememberPage(store, { name: "home" });
    expect(lastPage(store)).toBeUndefined();
  });

  it("is the site's first screen on a new device alone (ADR 0111)", () => {
    const store = memory();
    expect(lastPage(store, "today")).toEqual({ name: "page", page: "today" });
    expect(lastPage(store, "calendar")).toBeUndefined();
    rememberPage(store, { name: "home" });
    expect(lastPage(store, "today")).toBeUndefined();
  });

  it("is the calendar for anything that is no page", () => {
    for (const odd of ["", "calendar", "nowhere", "area", "area/soul", "../settings"]) expect(lastPage(memory({ "tp.page": odd })), odd).toBeUndefined();
  });
});

it("remembers the width", () => {
  const store = memory();
  expect(isWide(store)).toBe(false);
  rememberWide(store, true);
  expect(isWide(store)).toBe(true);
  rememberWide(store, false);
  expect(isWide(store)).toBe(false);
});

it.each([["blocked", blocked], ["none", null]])("works without a memory (%s)", (_name, store) => {
  rememberPage(store, { name: "page", page: "today" });
  rememberWide(store, true);
  expect([lastPage(store), isWide(store)]).toEqual([undefined, false]);
});
