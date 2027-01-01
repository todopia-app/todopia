import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { t, tc } from "../../../core/i18n";
import type { ImageSize } from "./port";
import { withWidth } from "./markdown";
import { el, plainButton, svg } from "./view";

// Image size (M5d spec A39, owner O12): a width in per cent of the text column, stored as the
// reference's `?w=` (20-100; none = the default display of A27). A selected image shows a handle on
// each side edge (mouse and pen; hidden below 768 px by `attachments.css`): a drag resizes it
// start-aligned in 5 % steps, live through CSS, and changes the text once on release (one step of the
// field's undo history). The toolbar's "⋯" (the only way on a narrow screen) and `attachment.setSize`
// from `⌘K` set the presets.

/** The presets: Small, Medium, Full width, Default (no `w`). */
export const WIDTHS: Readonly<Record<ImageSize, number | null>> = { small: 33, medium: 66, full: 100, default: null };

const MIN = 20;
const MAX = 100;
const STEP = 5;

/** A width in per cent, snapped to 5 % steps within 20-100. */
export const snap = (pct: number): number => Math.min(MAX, Math.max(MIN, Math.round(pct / STEP) * STEP));

/**
 * Sets the size of the image block at `pos` (one transaction; the block stays selected). False when
 * nothing changed (not an image block, or that size already).
 */
export function setWidth(editor: Editor, pos: number, width: number | null): boolean {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "attachmentImage" || node.attrs.width === width) return false;
  const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, width, src: withWidth(node.attrs.src as string, width) });
  editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
  return true;
}

/**
 * The two drag handles of an image block's root `dom`. `redraw` puts the block back to its stored
 * size when a drag ends without a change.
 */
export function handles(dom: HTMLElement, editor: Editor, getPos: () => number | undefined, redraw: () => void): HTMLElement[] {
  return (["left", "right"] as const).map((side) => {
    const h = el("span", `att-handle att-handle-${side}`);
    h.setAttribute("aria-hidden", "true");
    h.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !editor.isEditable) return;
      e.preventDefault();
      const column = dom.parentElement?.clientWidth ?? 0;
      if (column === 0) return;
      const start = dom.getBoundingClientRect().width;
      const x0 = e.clientX;
      let pct: number | undefined;
      dom.classList.add("att-resizing");
      dom.style.maxWidth = ""; // a small default image (capped at its own width) grows live too
      const move = (m: PointerEvent) => {
        pct = snap(((start + (side === "right" ? 1 : -1) * (m.clientX - x0)) / column) * 100);
        dom.style.width = `${pct}%`;
      };
      const up = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
        dom.classList.remove("att-resizing");
        const pos = getPos();
        if (pct === undefined || pos === undefined || !setWidth(editor, pos, pct)) redraw();
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    });
    return h;
  });
}

const PRESETS: readonly [ImageSize, string][] = [
  ["small", t("Small")],
  ["medium", tc("size", "Medium")],
  ["full", t("Full width")],
  ["default", t("Default size")],
];

/**
 * The toolbar's "⋯" button with its size menu: a popover (`auto`: a press outside or `Esc` closes it, the
 * button toggles it) in the top layer, so the compact editor's scrolling description does not clip it.
 * It opens under the button, right edges aligned, above it when there is no room below, inside the
 * viewport; a scroll closes it.
 */
export function sizeMenu(editor: Editor, getPos: () => number | undefined): HTMLElement {
  const wrap = el("span", "att-more");
  const list = el("span", "att-menu");
  list.setAttribute("role", "menu");
  list.popover = "auto";
  // Not `button()`: its click handler prevents the default, which is the popover toggle here.
  const more = plainButton("att-btn");
  more.setAttribute("aria-label", t("Image size"));
  more.title = t("Image size");
  more.innerHTML = svg("more-horizontal");
  more.setAttribute("aria-haspopup", "menu");
  more.popoverTargetElement = list;
  const close = () => list.hidePopover();
  list.addEventListener("beforetoggle", (e) => {
    if ((e as ToggleEvent).newState !== "open") {
      removeEventListener("scroll", close, true);
      return;
    }
    const b = more.getBoundingClientRect();
    list.style.top = `${b.bottom + GAP}px`;
    list.style.right = `${document.documentElement.clientWidth - b.right}px`;
    addEventListener("scroll", close, true);
    // Its size is known once open: before the first paint, flip it above or pull it inside the viewport.
    requestAnimationFrame(() => {
      const m = list.getBoundingClientRect();
      if (m.bottom > innerHeight - EDGE && b.top - GAP - m.height >= EDGE) list.style.top = `${b.top - GAP - m.height}px`;
      if (m.left < EDGE) list.style.right = `${document.documentElement.clientWidth - EDGE - m.width}px`;
    });
  });
  for (const [size, label] of PRESETS) {
    const item = plainButton("att-item", label);
    item.setAttribute("role", "menuitem");
    item.addEventListener("click", (e) => {
      e.preventDefault();
      close();
      const pos = getPos();
      if (pos !== undefined) setWidth(editor, pos, WIDTHS[size]);
    });
    list.append(item);
  }
  wrap.append(more, list);
  return wrap;
}

/** The menu's gap to its button and its least distance to the viewport's edges, px. */
const GAP = 4;
const EDGE = 8;
