// The page wears the theme the visitor picked (owner 2026-12-19): the mark in the bar and the footer, the tab's icon and the
// mint accents (`landing.css`, `data-worn`) take it. Only a swatch's click does it, never a scene of the demo, and nothing is
// kept: a new visit starts as todopia. The ground, the headings, the white buttons and the green of a live offer stay.

/** The icons (`public/app-icons`) whose name is not the theme's. Neon takes the one that glows: the plastic one is OLED's, black. */
const ICONS: Readonly<Record<string, string>> = { blossom: "plastic-sakura", oled: "plastic-neon", neon: "real-neon" };

/** The theme's icon, 64 px; none for the two of todopia's own green. */
export function iconOf(theme: string): string | undefined {
  return theme === "dark" || theme === "light" ? undefined : `/app-icons/${ICONS[theme] ?? `plastic-${theme}`}-64.png`;
}

export function wear(theme: string): void {
  const icon = iconOf(theme);
  const root = document.documentElement;
  if (icon) root.dataset.worn = theme;
  else delete root.dataset.worn;
  for (const mark of document.querySelectorAll<HTMLImageElement>(".brand img")) mark.src = icon ?? "/logo.webp";
  document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute("href", icon ?? "/favicon.png");
}
