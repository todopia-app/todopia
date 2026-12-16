// The installed app's title bar, the Window Controls Overlay's button area and a phone's tab strip take the colour of
// `<meta name="theme-color">` (ADR 0079). The boot script gives it the theme's page background; once a theme is on
// screen the shell gives it the top bar's own colour (the shell's background, a mix of the theme's tokens).

/** Sets the page's theme colour to `surface`'s computed background; a no-op where the page has no such meta. */
export function syncThemeColor(surface: Element, doc: Document = document): void {
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const color = getComputedStyle(surface).backgroundColor;
  if (meta && meta.content !== color) meta.content = color;
}
