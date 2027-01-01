/**
 * App icons per theme (spec 2026-11-29): which icon the app wears for the synced style and theme choice, and the
 * document's tab icon and touch icon set to it. The files are `public/app-icons/<name>-64.png` (the favicon) and
 * `<name>-180.png` (the touch icon), written by `scripts/app-icons/generate.py`; the cases are
 * `proto/testdata/app-icons/cases.json`, shared with Android and iOS.
 */
import { t as tr } from "../core/i18n";
import { resolveTheme, themeIconId, type ThemeChoice } from "./themes/catalog";

export type AppIconStyle = "plastic" | "realistic" | "standard";

const PREFIX: Readonly<Record<Exclude<AppIconStyle, "standard">, string>> = { plastic: "plastic", realistic: "real" };

/** The icon's name: Standard is the brand mark; otherwise the chosen theme's icon (under Match system the light pick's). */
export function appIconName(style: AppIconStyle, choice: Pick<ThemeChoice, "theme" | "light">): string {
  if (style === "standard") return "standard";
  const theme = choice.theme || choice.light || "light";
  return `${PREFIX[style]}-${themeIconId(theme)}`;
}

/**
 * The browser tab's icon: as `appIconName`, but under Match system the theme on screen, since a tab's icon can follow
 * the OS's scheme (owner 2026-11-30: a dark Mac showed the light pick's icon). A home screen's icon cannot, so the
 * touch icon and the native clients keep `appIconName`.
 */
export function tabIconName(style: AppIconStyle, choice: ThemeChoice, systemDark: boolean): string {
  return appIconName(style, { theme: resolveTheme(choice, systemDark).id, light: choice.light });
}

/** The URL of an icon's file at `size` (64 the favicon, 180 the touch icon). */
export function appIconUrl(name: string, size: 64 | 180): string {
  return `/app-icons/${name}-${size}.png`;
}

/** The device key the boot script of `app/index.html` reads to link the settled icon's manifest before the first paint. */
export const APP_ICON_KEY = "tp.appIcon";

/** How long an icon stays the same before the installed app is offered it (ADR 0079): a run of theme picks offers one. */
export const ICON_SETTLE_MS = 4_000;

/** The web app manifest of an icon: the same app (`id`) wearing that icon, written by `scripts/app-icons/generate.py`. */
export function appManifestUrl(name: string): string {
  return `/app/manifest-${name}.webmanifest`;
}

/**
 * What to expect after the installed app's icon changes, shown in an installed desktop window (ADR 0079): Chrome asks
 * ("App update available") when the new icon differs by 10 % or more, else it swaps it silently (at most once a day).
 */
export const ICON_UPDATE_HINT =
  tr("New app icon: if Chrome shows “App update available” at the top right, click it, then Update. Your Dock shows it after you reopen todopia.");

export interface ManifestPorts {
  /** The device store (`null`: the demo, which keeps nothing and links at once). */
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** Shows the hint; none in tests that do not ask. */
  notify?: (n: { message: string; ms: number }) => void;
  /** True in an installed window of desktop Chromium, where Chrome offers the installed app the new icon. */
  installed?: () => boolean;
  setTimeout?: (f: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
}

let pending: unknown;

/**
 * Links `name`'s web app manifest (ADR 0079): Chrome then offers the installed app that icon ("App update available").
 * Only after the icon has stayed the same for `ICON_SETTLE_MS`: trying themes one after another offers one update, not
 * one per theme, and a first start links the account's icon once its settings arrive, not the defaults' on the way.
 * Without a device store (the demo) at once. The linked icon is remembered for the boot script; in an installed
 * desktop window the hint says what Chrome will ask.
 */
export function linkAppManifest(doc: Document, name: string, o: ManifestPorts = {}): void {
  const set = o.setTimeout ?? ((f, ms) => globalThis.setTimeout(f, ms));
  const clear = o.clearTimeout ?? ((t) => globalThis.clearTimeout(t as number));
  clear(pending);
  pending = undefined;
  const href = appManifestUrl(name);
  const link = () => {
    const before = doc.head.querySelector('link[rel="manifest"]')?.getAttribute("href");
    setLink(doc, "manifest", href);
    try {
      o.storage?.setItem(APP_ICON_KEY, name);
    } catch {
      // Blocked or full storage: the next start links the default manifest, and this sets it again.
    }
    if (before !== href && o.installed?.()) o.notify?.({ message: ICON_UPDATE_HINT, ms: 12_000 });
  };
  if (doc.head.querySelector('link[rel="manifest"]')?.getAttribute("href") === href) return;
  if (!o.storage) return link();
  pending = set(link, ICON_SETTLE_MS);
}

/** An installed window of desktop Chromium (standalone or the Window Controls Overlay): where Chrome offers icon updates. */
export function installedDesktopWindow(win: Window = window): boolean {
  return "windowControlsOverlay" in win.navigator && win.matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)").matches;
}

/**
 * Points the document's tab icon at `tab` and its touch icon at `touch` (Safari reads it when the page is added), and
 * links `touch`'s web app manifest (`linkAppManifest`).
 */
export function applyAppIcon(doc: Document, tab: string, touch = tab, ports?: ManifestPorts): void {
  setLink(doc, "icon", appIconUrl(tab, 64));
  setLink(doc, "apple-touch-icon", appIconUrl(touch, 180));
  if (ports) linkAppManifest(doc, touch, { installed: () => installedDesktopWindow(), ...ports });
}

function setLink(doc: Document, rel: string, href: string): void {
  let link = doc.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!link) {
    link = doc.createElement("link");
    link.rel = rel;
    doc.head.append(link);
  }
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}
