import { describe, expect, it } from "vitest";
import { THEMES } from "./themes/catalog";
import {
  APP_ICON_KEY,
  ICON_SETTLE_MS,
  ICON_UPDATE_HINT,
  appManifestUrl,
  applyAppIcon,
  appIconName,
  appIconUrl,
  installedDesktopWindow,
  linkAppManifest,
  tabIconName,
} from "./theme-icon";

describe("applyAppIcon", () => {
  it("points the tab icon and the touch icon at the icon, creating the links a document lacks", () => {
    const doc = document.implementation.createHTMLDocument("t");
    applyAppIcon(doc, "real-paper");
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/app-icons/real-paper-64.png");
    expect(doc.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/app-icons/real-paper-180.png");
    applyAppIcon(doc, "standard");
    expect(doc.head.querySelectorAll('link[rel="icon"]')).toHaveLength(1);
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe(appIconUrl("standard", 64));
  });

  it("can point the tab icon and the touch icon at different icons", () => {
    const doc = document.implementation.createHTMLDocument("t");
    applyAppIcon(doc, "plastic-neon", "plastic-sakura");
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/app-icons/plastic-neon-64.png");
    expect(doc.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe("/app-icons/plastic-sakura-180.png");
  });

  it("serves a file for the icon it names", async () => {
    for (const size of [64, 180] as const) {
      const res = await fetch(appIconUrl("plastic-sakura", size));
      expect(res.ok).toBe(true);
      expect(res.headers.get("content-type")).toContain("image/png");
    }
  });
});

describe("tabIconName", () => {
  // Owner 2026-11-30: under Match system on a dark Mac the tab showed the light pick's icon (Sakura) over Neon.
  const match = { theme: "", light: "blossom", dark: "neon" };
  it("follows the theme on screen under Match system; the home screen's icon stays the light pick", () => {
    expect(tabIconName("plastic", match, true)).toBe("plastic-neon");
    expect(tabIconName("plastic", match, false)).toBe("plastic-sakura");
    expect(tabIconName("realistic", { theme: "", light: "", dark: "" }, true)).toBe("real-default");
    expect(appIconName("plastic", match)).toBe("plastic-sakura");
  });
  it("is the Single theme whatever the OS's scheme, and Standard always", () => {
    expect(tabIconName("plastic", { theme: "paper", light: "blossom", dark: "neon" }, true)).toBe("plastic-paper");
    expect(tabIconName("standard", match, true)).toBe("standard");
  });
});

describe("linkAppManifest (ADR 0079)", () => {
  /** A document, a device store and timers run by hand. */
  function rig(stored: string | null = null, installed = false) {
    const doc = document.implementation.createHTMLDocument("t");
    const store = new Map<string, string>(stored === null ? [] : [[APP_ICON_KEY, stored]]);
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    let timers: { f: () => void; ms: number }[] = [];
    const notes: string[] = [];
    const ports = {
      storage,
      installed: () => installed,
      notify: (n: { message: string }) => void notes.push(n.message),
      setTimeout: (f: () => void, ms: number) => {
        const t = { f, ms };
        timers.push(t);
        return t;
      },
      clearTimeout: (t: unknown) => void (timers = timers.filter((x) => x !== t)),
    };
    const linked = () => doc.head.querySelector('link[rel="manifest"]')?.getAttribute("href");
    const settle = () => {
      const due = timers;
      timers = [];
      for (const t of due) {
        expect(t.ms).toBe(ICON_SETTLE_MS);
        t.f();
      }
    };
    return { doc, store, ports, linked, settle, notes, pending: () => timers.length };
  }

  it("links the icon's manifest once it has settled the first time on a device too, and remembers it for the boot", () => {
    const r = rig();
    // A first start: the defaults' icon, then the account's once its settings arrive. Only the account's is linked.
    linkAppManifest(r.doc, "plastic-default", r.ports);
    linkAppManifest(r.doc, "plastic-paper", r.ports);
    expect(r.linked()).toBeUndefined();
    r.settle();
    expect(r.linked()).toBe(appManifestUrl("plastic-paper"));
    expect(r.store.get(APP_ICON_KEY)).toBe("plastic-paper");
  });

  it("links a changed icon only once it has settled: a run of theme picks offers one update, the last", () => {
    const r = rig("plastic-default");
    r.doc.head.innerHTML = `<link rel="manifest" href="${appManifestUrl("plastic-default")}">`;
    for (const name of ["plastic-sakura", "plastic-mint", "plastic-midnight"]) linkAppManifest(r.doc, name, r.ports);
    expect(r.linked()).toBe(appManifestUrl("plastic-default"));
    expect(r.store.get(APP_ICON_KEY)).toBe("plastic-default");
    expect(r.pending()).toBe(1);
    r.settle();
    expect(r.linked()).toBe(appManifestUrl("plastic-midnight"));
    expect(r.store.get(APP_ICON_KEY)).toBe("plastic-midnight");
  });

  it("cancels a pending change when the icon goes back to the linked one", () => {
    const r = rig("plastic-default");
    r.doc.head.innerHTML = `<link rel="manifest" href="${appManifestUrl("plastic-default")}">`;
    linkAppManifest(r.doc, "plastic-sakura", r.ports);
    linkAppManifest(r.doc, "plastic-default", r.ports);
    expect(r.pending()).toBe(0);
    expect(r.linked()).toBe(appManifestUrl("plastic-default"));
  });

  it("links at once without a device store (the demo) and remembers nothing", () => {
    const doc = document.implementation.createHTMLDocument("t");
    linkAppManifest(doc, "real-forest", { storage: null });
    expect(doc.head.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(appManifestUrl("real-forest"));
  });

  it("says what Chrome will ask only in an installed window, and only when the linked manifest changed", () => {
    const tab = rig("plastic-default", false);
    tab.doc.head.innerHTML = `<link rel="manifest" href="${appManifestUrl("plastic-default")}">`;
    linkAppManifest(tab.doc, "plastic-sakura", tab.ports);
    tab.settle();
    expect(tab.notes).toEqual([]);

    const app = rig("plastic-default", true);
    app.doc.head.innerHTML = `<link rel="manifest" href="${appManifestUrl("plastic-default")}">`;
    linkAppManifest(app.doc, "plastic-default", app.ports);
    expect(app.notes).toEqual([]);
    linkAppManifest(app.doc, "plastic-sakura", app.ports);
    expect(app.notes).toEqual([]);
    app.settle();
    expect(app.notes).toEqual([ICON_UPDATE_HINT]);
  });

  it("is no installed window in a browser tab", () => {
    expect(installedDesktopWindow()).toBe(false);
  });

  it("serves a manifest of the same app for every icon a theme can wear", async () => {
    const names = new Set(["standard", ...THEMES.flatMap((t) => (["plastic", "realistic"] as const).map((s) => appIconName(s, { theme: t.id, light: "" })))]);
    for (const name of names) {
      const res = await fetch(appManifestUrl(name));
      expect(res.ok, name).toBe(true);
      const m = (await res.json()) as { id: string; start_url: string; scope: string; icons: { src: string; purpose: string }[] };
      expect(m, name).toMatchObject({ id: "/app/", start_url: "/app/", scope: "/app/" });
      expect(m.icons.filter((i) => i.purpose === "maskable").length, name).toBe(2);
      // Versioned by their bytes, so a redrawn icon reaches installed apps (Chrome 144+ keeps an unchanged URL's file).
      for (const i of m.icons) expect(i.src, name).toMatch(/\.png\?v=[0-9a-f]{8}$/);
    }
  });
});
