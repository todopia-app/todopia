// Where text's ink sits, for browser tests: a box (an element's rect, a line box) is centred by layout whatever the
// font's metrics, while the glyphs inside it may sit high or low (a serif's tall ascent). This finds the glyphs'
// own vertical centre from the baseline and the canvas's measured ink.

/** The vertical distance (px) between the centre of `text`'s glyphs in `el` and the centre of `box`. */
export function inkOffset(box: HTMLElement, el: HTMLElement): number {
  const style = getComputedStyle(el);
  const probe = document.createElement("span");
  probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
  el.append(probe);
  const baseline = probe.getBoundingClientRect().bottom;
  probe.remove();
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const m = ctx.measureText(el.textContent ?? "");
  const ink = baseline - (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  const r = box.getBoundingClientRect();
  return ink - (r.top + r.height / 2);
}
