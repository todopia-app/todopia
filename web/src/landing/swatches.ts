// The theme swatches mark the theme the framed demo shows (`aria-current`), so a visitor sees they are a choice to
// click; the theme tiles further down open their theme in the frame too. The demo starts on OLED, so the mark starts
// on OLED and moves to whichever swatch or tile is clicked.
// Independent of the mascot's script: the swatches never wait for it.

const swatches = document.querySelector<HTMLElement>(".swatches");

if (swatches) {
  const links = [...swatches.querySelectorAll<HTMLAnchorElement>(".sw")];

  const mark = (current: Element | null) => {
    for (const link of links) {
      if (link === current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  };

  mark(swatches.querySelector(".sw-oled"));

  swatches.addEventListener("click", (event) => {
    // A modified click opens the demo elsewhere (a new tab or window): the framed demo keeps its theme.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest(".sw");
    if (!link) return;
    mark(link);
    // The demo shows the theme and its mascot: it comes fully into view with the focus (`demo-frame.ts`).
    document.dispatchEvent(new Event("tp:take-demo"));
  });

  // A theme tile further down ("Make it yours") clicks its swatch: the framed demo takes the theme, the swatch is
  // marked, the hero's mascot changes and the demo is taken (it comes into view with the focus), as for the swatch itself. Where the
  // demo is not framed (phones: a picture), the tile's own link opens the demo page.
  const frame = document.querySelector<HTMLIFrameElement>('iframe[name="demo"]');
  document.querySelector<HTMLElement>(".theme-tiles")?.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const tile = target.closest<HTMLAnchorElement>(".theme-tile");
    const swatch = tile && links.find((link) => link.hash === tile.hash);
    if (!swatch || !frame || frame.getClientRects().length === 0) return;
    event.preventDefault();
    swatch.click();
  });
}
