/**
 * App icons per theme (spec 2026-11-29): which icon the app wears for the synced style and theme choice, and the
 * document's tab icon and touch icon set to it. The files are `public/app-icons/<name>-64.png` (the favicon) and
 * `<name>-180.png` (the touch icon), written by `scripts/app-icons/generate.py`; the cases are
 * `proto/testdata/app-icons/cases.json`, shared with Android and iOS.
 */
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

/** Points the document's tab icon at `tab` and its touch icon at `touch` (Safari reads it when the page is added). */
export function applyAppIcon(doc: Document, tab: string, touch = tab): void {
  setLink(doc, "icon", appIconUrl(tab, 64));
  setLink(doc, "apple-touch-icon", appIconUrl(touch, 180));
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
