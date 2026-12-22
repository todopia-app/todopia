import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeAll, expect, it } from "vitest";
import { server } from "vitest/browser";
import "../../../ui/tokens.css";
import { AttachmentKind, UploadState } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { fakePort, newId } from "../../../../../test/attachments-port";
import { attachment } from "../../../../../test/sync-fixtures";
import { loadAttachments, loadedAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";

// An editor that opens with stored images reserves each one's box from its row, so nothing shifts when they are painted
// (M5d spec §11.2: CLS 0), and a paste touches its own block alone. Chromium: WebKit reports no layout shifts.

const CHROMIUM = server.browser === "chromium";

beforeAll(async () => {
  await loadAttachments();
});

const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

function mount(markdown: string, port = fakePort()) {
  const el = document.createElement("div");
  el.style.width = "720px";
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, { markdown, placeholder: "Description", onUpdate: () => {}, onBlur: () => {}, attachments: port });
  mounted.push(ed);
  return { el, editor: (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor! };
}

/** A real 1600 × 900 picture (a WebP or PNG blob), as a prefetched preview. */
async function picture(): Promise<Blob> {
  const c = new OffscreenCanvas(1600, 900);
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 1600, 900);
  grad.addColorStop(0, "#284");
  grad.addColorStop(1, "#c63");
  g.fillStyle = grad;
  g.fillRect(0, 0, 1600, 900);
  return c.convertToBlob({ type: "image/webp", quality: 0.82 });
}

it.runIf(CHROMIUM)("10 stored images are painted with no layout shift", async () => {
  const blob = await picture();
  let shift = 0;
  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) shift += e.value;
  });
  observer.observe({ type: "layout-shift" });
  const ids = Array.from({ length: 10 }, newId);
  const port = fakePort({ rows: ids.map((id) => attachment(id, { kind: AttachmentKind.IMAGE, width: 1600, height: 900, uploadState: UploadState.READY, previewMime: "image/webp" })) });
  // The device store's object URLs (`url`): stored previews, read without the network.
  for (const id of ids) port.urls.set(`${id}/p`, URL.createObjectURL(blob));
  const { el } = mount(ids.map((id, i) => `Paragraph ${i}.\n\n![shot-${i}.png](att:${id})`).join("\n\n"), port);
  await expect.poll(() => [...el.querySelectorAll("img")].filter((i) => i.getAttribute("src")).length).toBe(10);
  await Promise.all([...el.querySelectorAll("img")].map((i) => i.decode()));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (const e of observer.takeRecords() as (PerformanceEntry & { value: number })[]) shift += e.value;
  observer.disconnect();
  for (const u of port.urls.values()) URL.revokeObjectURL(u);
  expect(shift).toBe(0);
});

it.runIf(CHROMIUM)("a pasted image is one inserted block, however many there are", async () => {
  const { el, editor } = mount("Some text before.\n\nAnd after.");
  editor.commands.focus("end");
  const { insertFiles } = loadedAttachments()!;
  const port = fakePort();
  const changed: number[] = [];
  for (let i = 0; i < 30; i++) {
    const observer = new MutationObserver(() => {});
    observer.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
    await insertFiles(editor, port, [new File([new Uint8Array(64)], `shot-${i}.png`, { type: "image/png" })], "caret");
    changed.push(observer.takeRecords().length);
    observer.disconnect();
  }
  expect(el.querySelectorAll(".att-image")).toHaveLength(30);
  expect(Math.max(...changed.slice(20))).toBeLessThanOrEqual(Math.max(...changed.slice(1, 10)));
});
