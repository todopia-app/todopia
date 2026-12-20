// The theme swatches mark the theme the framed demo shows (`aria-current`), so a visitor sees they are a choice to
// click. The demo follows the OS color scheme on load (Light in light mode, Dark in dark mode), so the mark starts on
// the matching default swatch and moves to whichever swatch is clicked.
// Independent of the mascot's script: the swatches never wait for it.

import { seasonOf, today } from "./season";
import { wear } from "./wear";

const swatches = document.querySelector<HTMLElement>(".swatches");

if (swatches) {
  // The season's theme stands beside the note; the one written there takes its place.
  const noted = swatches.querySelector(".sw-hinted > .sw");
  const seasonal = swatches.querySelector(`.sw-${seasonOf(today())}`);
  if (noted && seasonal && noted !== seasonal) {
    const gap = document.createComment("");
    seasonal.replaceWith(gap);
    noted.replaceWith(seasonal);
    gap.replaceWith(noted);
  }

  const links = [...swatches.querySelectorAll<HTMLAnchorElement>(".sw")];
  const lightQuery = window.matchMedia("(prefers-color-scheme: light)");
  let userPicked = false;

  const mark = (current: Element | null) => {
    for (const link of links) {
      if (link === current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  };

  const defaultSwatch = () => swatches.querySelector(lightQuery.matches ? ".sw-light" : ".sw-dark");

  mark(defaultSwatch());

  const onSchemeChange = () => {
    if (!userPicked) mark(defaultSwatch());
  };
  lightQuery.addEventListener("change", onSchemeChange);
  window.addEventListener("pagehide", () => {
    lightQuery.removeEventListener("change", onSchemeChange);
  });

  swatches.addEventListener("click", (event) => {
    // A modified click opens the demo elsewhere (a new tab or window): the framed demo keeps its theme.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest(".sw");
    if (!link) return;
    userPicked = true;
    mark(link);
    // The demo shows the theme and its mascot: it comes fully into view with the focus (`features.ts`).
    const theme = new URLSearchParams((link as HTMLAnchorElement).hash.slice(1)).get("theme");
    document.dispatchEvent(new CustomEvent("tp:take-demo", { detail: theme }));
    if (theme) wear(theme);
  });
}
