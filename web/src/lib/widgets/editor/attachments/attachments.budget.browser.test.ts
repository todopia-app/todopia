import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeAll, expect, it } from "vitest";
import { server } from "vitest/browser";
import "../../../ui/tokens.css";
import { AttachmentKind, UploadState } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { fakePort, newId } from "../../../../../test/attachments-port";
import { attachment } from "../../../../../test/sync-fixtures";
import { loadAttachments, loadedAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";

// The editor's attachment budgets (M5d spec §11.2): a paste inserts its block within a frame
// (≤ 16 ms p95 main thread, the port's ingest a fake: the controller's own part is
// `attachments-effects`' budget), and an editor opening with 10 prefetched images paints them all
// within 100 ms p95 with no layout shift (CLS 0: the boxes are reserved from the rows). Chromium,
// alone (the `browser-budget` project, `pnpm test:budget`, production runtime, ADR 0009).

const CHROMIUM = server.browser === "chromium";
const RUNS = 30;

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;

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
  return { ed, el, editor: (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor! };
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

it.runIf(CHROMIUM)("paste → block inserted ≤ 16 ms p95", async () => {
  const { editor } = mount("Some text before.\n\nAnd after.");
  editor.commands.focus("end");
  const { insertFiles } = loadedAttachments()!;
  const port = fakePort();
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const file = new File([new Uint8Array(64)], `shot-${i}.png`, { type: "image/png" });
    const t0 = performance.now();
    await insertFiles(editor, port, [file], "caret");
    times.push(performance.now() - t0);
  }
  expect(editor.view.dom.querySelectorAll(".att-image").length).toBe(RUNS);
  console.info(`paste → insert: p95 ${p95(times).toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms`);
  expect(p95(times)).toBeLessThanOrEqual(16);
});

it.runIf(CHROMIUM)("10 prefetched images all painted ≤ 100 ms p95, CLS 0", async () => {
  const blob = await picture();
  const times: number[] = [];
  let shift = 0;
  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) shift += e.value;
  });
  observer.observe({ type: "layout-shift" });
  for (let run = 0; run < 10; run++) {
    const ids = Array.from({ length: 10 }, newId);
    const port = fakePort({ rows: ids.map((id) => attachment(id, { kind: AttachmentKind.IMAGE, width: 1600, height: 900, uploadState: UploadState.READY, previewMime: "image/webp" })) });
    // The device store's object URLs (`url`): stored previews, read without the network.
    for (const id of ids) port.urls.set(`${id}/p`, URL.createObjectURL(blob));
    const md = ids.map((id, i) => `Paragraph ${i}.\n\n![shot-${i}.png](att:${id})`).join("\n\n");
    const t0 = performance.now();
    const { el } = mount(md, port);
    await expect.poll(() => [...el.querySelectorAll("img")].filter((i) => i.getAttribute("src")).length, { interval: 1 }).toBe(10);
    await Promise.all([...el.querySelectorAll("img")].map((i) => i.decode()));
    times.push(performance.now() - t0);
    for (const u of port.urls.values()) URL.revokeObjectURL(u);
    for (const ed of mounted.splice(0)) ed.destroy();
    for (const h of hosts.splice(0)) h.remove();
  }
  await new Promise((r) => setTimeout(r, 50));
  observer.disconnect();
  console.info(`10 images painted: p95 ${p95(times).toFixed(1)} ms, max ${Math.max(...times).toFixed(1)} ms; CLS ${shift}`);
  expect(p95(times)).toBeLessThanOrEqual(100);
  expect(shift).toBe(0);
});
