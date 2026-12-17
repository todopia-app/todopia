// The theme swatches mark the theme the framed demo shows (`aria-current`), so a visitor sees they are a choice to
// click; the theme tiles further down open their theme in the frame too. The demo follows the OS color scheme on load
// (Default Light in light mode, Default Dark in dark mode), so the mark starts on the matching default swatch and moves
// to whichever swatch or tile is clicked.
// Independent of the mascot's script: the swatches never wait for it.

const swatches = document.querySelector<HTMLElement>(".swatches");

if (swatches) {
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
    // The demo shows the theme and its mascot: it comes fully into view with the focus (`demo-frame.ts`).
    document.dispatchEvent(new Event("tp:take-demo"));
  });

  // The Themes section's "Open in live demo" link clicks the matching swatch: the framed demo takes the theme, the
  // swatch is marked, the hero's mascot changes and the demo glides into view. On phones (where the demo is a picture
  // instead of a frame) the link opens the demo page directly.
  const frame = document.querySelector<HTMLIFrameElement>('iframe[name="demo"]');
  document.querySelector<HTMLAnchorElement>("[data-themes-demo-link]")?.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.currentTarget as HTMLAnchorElement;
    const swatch = links.find((s) => s.hash === link.hash);
    if (!swatch || !frame || frame.getClientRects().length === 0) return;
    event.preventDefault();
    swatch.click();
  });
}
