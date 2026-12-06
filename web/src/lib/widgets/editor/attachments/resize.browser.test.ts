import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../../ui/tokens.css";
import { AttachmentKind, UploadState } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { isApplePlatform } from "../../../commands";
import { fakePort, type FakePort } from "../../../../../test/attachments-port";
import { attachment } from "../../../../../test/sync-fixtures";
import { loadAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";

// Image size (M5d spec A39, owner O12): the handles (5 % steps, one text change on release, one undo
// step; none below 768 px), the "⋯" presets and `attachment.setSize`'s hook.

const A = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";
const mod = isApplePlatform() ? "Meta" : "Control";

beforeAll(async () => {
  await loadAttachments();
});

beforeEach(async () => {
  await page.viewport(1024, 800);
});

const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

function mount(markdown: string, port: FakePort = fakePort({ rows: [attachment(A, { kind: AttachmentKind.IMAGE, width: 1600, height: 900, uploadState: UploadState.READY, previewMime: "image/webp" })] })) {
  const el = document.createElement("div");
  el.style.width = "600px";
  document.body.append(el);
  hosts.push(el);
  let updates = 0;
  const ed = createMarkdownEditor(el, { markdown, placeholder: "Description", onUpdate: () => updates++, onBlur: () => {}, attachments: port });
  mounted.push(ed);
  const tiptap = (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor!;
  // The image is the first node: selected, it shows its handles and toolbar.
  ed.focus();
  tiptap.commands.setNodeSelection(0);
  return { ed, el, tiptap, port, updates: () => updates };
}

/** Drags the handle on `side` by `dx` px in three moves. */
function drag(el: HTMLElement, side: "left" | "right", dx: number) {
  const h = el.querySelector<HTMLElement>(`.att-handle-${side}`)!;
  const r = h.getBoundingClientRect();
  const x = r.left + r.width / 2;
  h.dispatchEvent(new PointerEvent("pointerdown", { clientX: x, clientY: r.top, button: 0, bubbles: true, cancelable: true }));
  for (const f of [1 / 3, 2 / 3, 1]) dispatchEvent(new PointerEvent("pointermove", { clientX: x + dx * f, clientY: r.top, bubbles: true }));
  dispatchEvent(new PointerEvent("pointerup", { clientX: x + dx, clientY: r.top, bubbles: true }));
}

it("dragging the right handle from 100 % to ~52 % ends at ?w=50: one text change on release, one undo step", async () => {
  const md = `![shot.png](att:${A})\n\nAfter.`;
  const { ed, el, updates } = mount(md);
  const figure = el.querySelector<HTMLElement>(".att")!;
  // The viewport change and the selection reach the styles first (under load a frame may pass).
  await expect.poll(() => getComputedStyle(el.querySelector(".att-handle-right")!).display).toBe("block");
  drag(el, "right", -0.48 * 600);
  expect(updates()).toBe(1);
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=50)\n\nAfter.`);
  expect(figure.getBoundingClientRect().width).toBeCloseTo(300, 0);
  await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
  expect(ed.getMarkdown()).toBe(md);
});

it("the left handle works the same; a drag that ends at the same size changes nothing", () => {
  const { ed, el, updates } = mount(`![shot.png](att:${A}?w=80)`);
  drag(el, "left", 0.3 * 600);
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=50)`);
  drag(el, "left", 4);
  expect(updates()).toBe(1);
  expect(el.querySelector<HTMLElement>(".att")!.style.width).toBe("50%");
  // Never below 20 %.
  drag(el, "right", -600);
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=20)`);
});

it("a small default image grows live while dragged wider (its own-width cap is lifted)", async () => {
  const small = fakePort({ rows: [attachment(A, { kind: AttachmentKind.IMAGE, width: 200, height: 100, uploadState: UploadState.READY, previewMime: "image/webp" })] });
  const { ed, el } = mount(`![shot.png](att:${A})`, small);
  const figure = el.querySelector<HTMLElement>(".att")!;
  expect(figure.getBoundingClientRect().width).toBeCloseTo(200, 0);
  await expect.poll(() => getComputedStyle(el.querySelector(".att-handle-right")!).display).toBe("block");
  const h = el.querySelector<HTMLElement>(".att-handle-right")!;
  const r = h.getBoundingClientRect();
  h.dispatchEvent(new PointerEvent("pointerdown", { clientX: r.left, clientY: r.top, button: 0, bubbles: true, cancelable: true }));
  dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + 100, clientY: r.top, bubbles: true }));
  expect(figure.getBoundingClientRect().width).toBeCloseTo(300, 0);
  dispatchEvent(new PointerEvent("pointerup", { clientX: r.left + 100, clientY: r.top, bubbles: true }));
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=50)`);
});

it("has no handles below 768 px", async () => {
  await page.viewport(700, 800);
  const { el } = mount(`![shot.png](att:${A})`);
  expect(getComputedStyle(el.querySelector(".att-handle-right")!).display).toBe("none");
  expect(getComputedStyle(el.querySelector(".att-handle-left")!).display).toBe("none");
  // The "⋯" sizes are there.
  expect(el.querySelector('[aria-label="Image size"]')).not.toBeNull();
});

it("the '⋯' items write w=33, w=66, w=100 and remove w", () => {
  const { ed, el } = mount(`![shot.png](att:${A})`);
  const choose = (label: string) => {
    el.querySelector<HTMLButtonElement>('[aria-label="Image size"]')!.click();
    [...el.querySelectorAll<HTMLButtonElement>(".att-item")].find((b) => b.textContent === label)!.click();
  };
  choose("Small");
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=33)`);
  choose("Medium");
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=66)`);
  choose("Full width");
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=100)`);
  choose("Default size");
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A})`);
});

it("attachment.setSize's hook (⌘K on the selected image) does the same", () => {
  const { ed, port } = mount(`![shot.png](att:${A})`);
  expect(port.image).not.toBeNull();
  port.image!.setSize("small");
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=33)`);
  port.image!.setSize("full");
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A}?w=100)`);
  port.image!.setSize("default");
  expect(ed.getMarkdown()).toBe(`![shot.png](att:${A})`);
});
