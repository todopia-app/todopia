// The page's own picture of the surf (the inline script in `app/index.html`, `public/app/surf/splash.js`): there before the
// app is loaded, above everything of the left side. The sign-in screens let it go when the game is drawn under it; the
// app does when no sign-in screen comes.

/** The mascot rides in its own colours for the scheme: light, or dark for every other theme. The inline script asks the same. */
export function isDark() {
  const { theme } = document.documentElement.dataset;
  return theme ? theme !== "light" : matchMedia("(prefers-color-scheme: dark)").matches;
}
/** One frame of the game, the one the first ride begins at. */
export const poster = (dark: boolean) => `/app/surf/poster-${dark ? "dark" : "light"}.webp`;
/** Where the surf has room beside the form; the inline script asks the same. */
export const WIDE = "(min-width: 60.01rem)";

const box = () => document.getElementById("surf-splash");

export const splashShown = () => box() !== null;

export function leaveSplash(ms = 0) {
  const el = box();
  if (!el) return;
  document.body.style.background = "";
  if (!ms) return el.remove();
  el.style.transition = `opacity ${ms}ms ease`;
  el.style.opacity = "0";
  setTimeout(() => el.remove(), ms);
}
