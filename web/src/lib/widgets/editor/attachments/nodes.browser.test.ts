import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../ui/tokens.css";
import { AttachmentKind, UploadState } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { isApplePlatform } from "../../../commands";
import { fakePort, type FakePort } from "../../../../../test/attachments-port";
import { attachment } from "../../../../../test/sync-fixtures";
import { wavUrl } from "../../../../../test/wav";
import { loadAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";

// The attachment blocks (M5d spec §8.2, A27, A39): the image box, its states, its height caps and
// sizes, the keys on a selected block, and the voice and file blocks' names.

const A = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";
const mod = isApplePlatform() ? "Meta" : "Control";
/** A 1 × 1 PNG: a real image the browser decodes without the network. */
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

beforeAll(async () => {
  await loadAttachments();
});

const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

/** An editor in a 600 px column (`style` on the column: e.g. the full editor's height cap). */
function mount(markdown: string, port: FakePort | undefined, style = "") {
  const el = document.createElement("div");
  el.style.cssText = `width: 600px; ${style}`;
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, { markdown, placeholder: "Description", onUpdate: () => {}, onBlur: () => {}, attachments: port });
  mounted.push(ed);
  return { ed, el, tiptap: (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor! };
}

const image = (w = 1600, h = 800, over = {}) => attachment(A, { kind: AttachmentKind.IMAGE, name: "shot.png", mime: "image/png", width: w, height: h, uploadState: UploadState.READY, previewMime: "image/webp", ...over });
const block = (el: HTMLElement) => el.querySelector<HTMLElement>(".att")!;

describe("the image block", () => {
  it("reserves aspect-ratio from the row, paints from url(id, 'p') and names the picture", async () => {
    const port = fakePort({ rows: [image()] });
    port.urls.set(`${A}/p`, PNG);
    const { el } = mount(`![shot.png](att:${A})`, port);
    const box = el.querySelector<HTMLElement>(".att-box")!;
    expect(box.style.aspectRatio).toBe("1600 / 800");
    expect(box.getBoundingClientRect().height).toBeCloseTo(300, 0);
    await expect.poll(() => el.querySelector("img")?.getAttribute("src")).toBe(PNG);
    expect(port.url).toHaveBeenCalledWith(A, "p");
    expect(el.querySelector("img")!.alt).toBe("shot.png");
    expect(block(el).dataset.state).toBe("ready");
  });

  it("shows the states: local, uploading, pending elsewhere, failed, unavailable", async () => {
    const port = fakePort({ rows: [image(0, 0, { uploadState: UploadState.PENDING })] });
    const { el } = mount(`![shot.png](att:${A})`, port);
    const note = () => el.querySelector<HTMLElement>(".att-note")!;
    // Pending on another device, no dimensions yet: a 16 : 9 box.
    expect(block(el).dataset.state).toBe("pending");
    expect(note().textContent).toBe("Uploading on another device…");
    expect(el.querySelector<HTMLElement>(".att-box")!.style.aspectRatio).toBe("16 / 9");
    port.setLocal(A, { state: "preparing", objectUrl: PNG });
    expect(block(el).dataset.state).toBe("local");
    expect(el.querySelector("img")!.getAttribute("src")).toBe(PNG);
    expect(note().hidden).toBe(true);
    port.setLocal(A, { state: "uploading", progress: 0.4, objectUrl: PNG });
    expect(block(el).dataset.state).toBe("uploading");
    expect(el.querySelector<HTMLElement>(".att-progress")!.hidden).toBe(false);
    expect(el.querySelector<HTMLElement>(".att-progress > span")!.style.width).toBe("40%");
    port.setLocal(A, { state: "failed", reason: "quota", objectUrl: PNG });
    expect(block(el).dataset.state).toBe("failed");
    expect(note().textContent).toBe("Not enough space");
    expect(el.querySelector('[aria-label="Retry upload"]')).not.toBeNull();
    port.setLocal(A, { state: "failed", reason: "network" });
    expect(note().textContent).toBe("Upload failed");
    port.setLocal(A, undefined);
    port.rowsById.delete(A);
    port.setLocal(A, undefined);
    expect(block(el).dataset.state).toBe("unavailable");
    expect(note().textContent).toBe("Attachment unavailable");
  });

  it("keeps one size from the paste to ready: the box from the local probe, else the decoded file; never upscaled (A27)", async () => {
    const c = document.createElement("canvas");
    c.width = 200;
    c.height = 100;
    const pasted = c.toDataURL("image/png");
    const port = fakePort({ rows: [image(0, 0, { uploadState: UploadState.PENDING })] });
    port.setLocal(A, { state: "preparing", objectUrl: pasted });
    const { el } = mount(`![shot.png](att:${A})`, port);
    const rect = () => {
      const r = block(el).getBoundingClientRect();
      return [Math.round(r.width), Math.round(r.height)];
    };
    // Decoded: the box is the picture's size (200 × 100, not the 600 px text width).
    await expect.poll(rect).toEqual([200, 100]);
    port.setLocal(A, { state: "uploading", progress: 0.5, objectUrl: pasted, width: 200, height: 100 });
    expect(rect()).toEqual([200, 100]);
    port.setRow(image(200, 100));
    port.setLocal(A, { state: "ready", objectUrl: pasted, width: 200, height: 100 });
    expect(block(el).dataset.state).toBe("ready");
    expect(rect()).toEqual([200, 100]);

    // The local probe reserves the box before the file has decoded.
    const B = "01937c1f-0000-7000-8000-000000000001";
    const probed = fakePort({ rows: [attachment(B, { kind: AttachmentKind.IMAGE, uploadState: UploadState.PENDING })] });
    probed.setLocal(B, { state: "preparing", width: 300, height: 150 });
    const second = mount(`![b.png](att:${B})`, probed).el;
    const r = block(second).getBoundingClientRect();
    expect([Math.round(r.width), Math.round(r.height)]).toEqual([300, 150]);
  });

  it("a re-target to another description with another image at the same place shows the new picture", async () => {
    const B = "01937c1f-0000-7000-8000-000000000001";
    const c = document.createElement("canvas");
    c.width = 2;
    c.height = 1;
    const other = c.toDataURL("image/png");
    const port = fakePort({ rows: [image(), attachment(B, { kind: AttachmentKind.IMAGE, name: "b.png", width: 800, height: 800, uploadState: UploadState.READY, previewMime: "image/webp" })] });
    port.urls.set(`${A}/p`, PNG);
    port.urls.set(`${B}/p`, other);
    const { ed, el } = mount(`![shot.png](att:${A})`, port);
    await expect.poll(() => el.querySelector("img")?.getAttribute("src")).toBe(PNG);
    ed.setMarkdown(`![b.png](att:${B})`);
    await expect.poll(() => el.querySelector("img")?.getAttribute("src")).toBe(other);
    expect(el.querySelector("img")!.alt).toBe("b.png");
    expect(el.querySelector<HTMLElement>(".att-box")!.style.aspectRatio).toBe("800 / 800");
  });

  it("caps the height at 320 px compact and 560 px full; a set width has no cap but 80 vh", async () => {
    const tall = () => fakePort({ rows: [image(1000, 4000)] });
    const height = (el: HTMLElement) => el.querySelector(".att-box")!.getBoundingClientRect().height;
    expect(height(mount(`![shot.png](att:${A})`, tall()).el)).toBeCloseTo(320, 0);
    expect(height(mount(`![shot.png](att:${A})`, tall(), "--att-max-h: 35rem").el)).toBeCloseTo(560, 0);
    const sized = mount(`![shot.png](att:${A}?w=50)`, tall()).el;
    expect(block(sized).getBoundingClientRect().width).toBeCloseTo(300, 0);
    expect(height(sized)).toBeCloseTo(Math.min(1200, innerHeight * 0.8), 0);
  });

  it("is selected by the arrows; Enter opens it, Backspace removes it (one undo step restores it)", async () => {
    const port = fakePort({ rows: [image()] });
    const md = `Above.\n\n![shot.png](att:${A})\n\nBelow.`;
    const { ed, el, tiptap } = mount(md, port);
    ed.focus();
    tiptap.commands.setTextSelection(3);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => tiptap.state.selection instanceof NodeSelection).toBe(true);
    expect(block(el).classList.contains("ProseMirror-selectednode")).toBe(true);
    expect(port.selectImage).toHaveBeenLastCalledWith(expect.objectContaining({ setSize: expect.any(Function) }));
    await userEvent.keyboard("{Enter}");
    // Enter opens the viewer on the image (Task 9); Esc closes it and the block is selected again.
    await expect.poll(() => document.querySelector("[data-att-viewer]")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector("[data-att-viewer]")).toBeNull();
    expect(tiptap.state.selection instanceof NodeSelection).toBe(true);
    expect(ed.getMarkdown()).toBe(md);
    await userEvent.keyboard("{Backspace}");
    expect(el.querySelector(".att")).toBeNull();
    expect(ed.getMarkdown()).not.toContain("att:");
    expect(port.selectImage).toHaveBeenLastCalledWith(null);
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(ed.getMarkdown()).toBe(md);
  });

  it("a double-click on the picture opens it in the viewer; a single click only selects it", async () => {
    const port = fakePort({ rows: [image()] });
    port.urls.set(`${A}/p`, PNG);
    const md = `Above.\n\n![shot.png](att:${A})\n\nBelow.`;
    const { ed, el, tiptap } = mount(md, port);
    await expect.poll(() => el.querySelector("img")?.getAttribute("src")).toBe(PNG);
    await userEvent.click(el.querySelector(".att-img")!);
    expect(tiptap.state.selection instanceof NodeSelection).toBe(true);
    expect(document.querySelector("[data-att-viewer]")).toBeNull();
    await userEvent.dblClick(el.querySelector(".att-img")!);
    await expect.poll(() => document.querySelector("[data-att-viewer]")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector("[data-att-viewer]")).toBeNull();
    expect(tiptap.state.selection instanceof NodeSelection).toBe(true);
    expect(ed.getMarkdown()).toBe(md);
  });
});

describe("an image with no preview is a file card (K7, A14)", () => {
  /** Bytes no engine decodes: a PNG signature and nothing else. */
  const corrupt = () => URL.createObjectURL(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0])], { type: "image/png" }));
  const heic = (over = {}) => image(4032, 3024, { name: "IMG_0001.HEIC", mime: "image/heic", sizeBytes: BigInt(2 * 1024 * 1024), ...over });
  const card = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".att-image .att-card");

  it("on the adding device: a picture that fails to decode becomes a card at once, named, with its size and type", async () => {
    // An id of its own: a picture that failed to paint stays a card for the page's lifetime.
    const H = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7cff";
    const port = fakePort({ rows: [heic({ id: H, uploadState: UploadState.PENDING })] });
    port.setLocal(H, { state: "uploading", progress: 0.5, objectUrl: corrupt() });
    const { el } = mount(`![IMG_0001.HEIC](att:${H})`, port);
    await expect.poll(() => card(el)?.getAttribute("aria-label")).toBe("IMG_0001.HEIC, 2 MB, HEIC");
    expect(el.querySelector<HTMLImageElement>(".att-img")!.hidden).toBe(true);
    expect(block(el).dataset.state).toBe("uploading");
  });

  it("on the adding device: this device's decision 'no preview' makes the card, before the row is ready", async () => {
    const port = fakePort({ rows: [heic({ uploadState: UploadState.PENDING })] });
    port.setLocal(A, { state: "uploading", progress: 0.5, noPreview: true });
    const { el } = mount(`![IMG_0001.HEIC](att:${A})`, port);
    expect(card(el)).not.toBeNull();
    expect(port.url).not.toHaveBeenCalledWith(A, "p");
  });

  it("on another device: a ready row with no preview is a card (no empty box), a click downloads, Enter does too and no viewer opens", async () => {
    const port = fakePort({ rows: [heic({ uploadState: UploadState.READY, previewMime: "" })] });
    const { el, tiptap } = mount(`![IMG_0001.HEIC](att:${A})`, port);
    expect(card(el)?.getAttribute("aria-label")).toBe("IMG_0001.HEIC, 2 MB, HEIC");
    expect(port.url).not.toHaveBeenCalledWith(A, "p");
    expect(el.querySelector<HTMLElement>(".att-box")!.style.aspectRatio).toBe("");
    const hrefs: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute("href")!);
    });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    card(el)!.click();
    expect(hrefs).toEqual([`/api/attachments/${A}/original?download=1`]);
    tiptap.commands.focus();
    tiptap.commands.setNodeSelection(0);
    await expect.poll(() => tiptap.view.hasFocus()).toBe(true);
    await userEvent.keyboard("{Enter}");
    expect(hrefs).toHaveLength(2);
    expect(document.querySelector("[data-att-viewer]")).toBeNull();
    expect(open).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("a row that turns ready with no preview while shown turns into a card", async () => {
    const port = fakePort({ rows: [heic({ uploadState: UploadState.PENDING })] });
    const { el } = mount(`![IMG_0001.HEIC](att:${A})`, port);
    expect(card(el)).toBeNull();
    expect(block(el).dataset.state).toBe("pending");
    port.setRow(heic({ uploadState: UploadState.READY, previewMime: "" }));
    await expect.poll(() => card(el)).not.toBeNull();
    expect(block(el).dataset.state).toBe("ready");
  });
});

describe("the voice and file blocks", () => {
  it("are buttons named by the row: 'Voice note, 42 seconds', 'invoice.pdf, 1.2 MB, PDF'", () => {
    const B = "01937c1f-0000-7000-8000-000000000001";
    const C = "01937c20-0000-7000-8000-000000000002";
    const port = fakePort({
      rows: [
        attachment(B, { kind: AttachmentKind.AUDIO, name: "Voice note · 0:42", mime: "audio/webm", durationMs: 42_000, uploadState: UploadState.READY }),
        attachment(C, { kind: AttachmentKind.FILE, name: "invoice.pdf", mime: "application/pdf", sizeBytes: BigInt(Math.round(1.2 * 1024 * 1024)), uploadState: UploadState.READY }),
      ],
    });
    const { el } = mount(`[Voice note · 0:42](att:${B})\n\n[invoice.pdf](att:${C})\n\n[gone.zip](att:${A})`, port);
    expect(el.querySelector('button[aria-label="Voice note, 42 seconds"]')).not.toBeNull();
    expect(el.querySelector(".att-time")!.textContent).toBe("0:42");
    const card = el.querySelector<HTMLButtonElement>('button[aria-label="invoice.pdf, 1.2 MB, PDF"]')!;
    expect(card).not.toBeNull();
    // A PDF opens in a new tab through `/original` (a ready attachment only).
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    card.click();
    expect(open).toHaveBeenCalledWith(`/api/attachments/${C}/original`, "_blank", "noopener");
    open.mockRestore();
    // No row: a neutral card, "Attachment unavailable".
    expect(el.querySelector('button[aria-label="gone.zip, Attachment"]')).not.toBeNull();
    expect([...el.querySelectorAll<HTMLElement>(".att")].at(-1)!.dataset.state).toBe("unavailable");
  });

  it("an SVG file card downloads, never opens in a tab: SVG can carry script (A14)", () => {
    const S = "01937c21-0000-7000-8000-000000000003";
    const port = fakePort({ rows: [attachment(S, { kind: AttachmentKind.FILE, name: "logo.svg", mime: "image/svg+xml; charset=utf-8", uploadState: UploadState.READY })] });
    const { el } = mount(`[logo.svg](att:${S})`, port);
    const hrefs: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute("href")!);
    });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    el.querySelector<HTMLButtonElement>(".att-card")!.click();
    expect(open).not.toHaveBeenCalled();
    expect(hrefs).toEqual([`/api/attachments/${S}/original?download=1`]);
    click.mockRestore();
    open.mockRestore();
  });
});

describe("the voice player in its block, and the selected block for the commands (Task 9)", () => {
  const V = "01937c1f-0000-7000-8000-0000000000aa";
  const F = "01937c20-0000-7000-8000-0000000000bb";
  const voice = (over = {}) => attachment(V, { kind: AttachmentKind.AUDIO, name: "Voice note · 0:04", mime: "audio/wav", durationMs: 4000, uploadState: UploadState.READY, ...over });
  const file = () => attachment(F, { kind: AttachmentKind.FILE, name: "a.zip", mime: "application/zip", uploadState: UploadState.READY });
  const md = `[Voice note · 0:04](att:${V})\n\n[a.zip](att:${F})\n\n![shot.png](att:${A})`;
  // TipTap focuses a frame later: wait for it, the next key goes to the focused element.
  const select = async (tiptap: ReturnType<typeof mount>["tiptap"], index: number) => {
    let at = 0;
    tiptap.state.doc.forEach((_, pos, i) => i === index && (at = pos));
    tiptap.commands.focus();
    tiptap.commands.setNodeSelection(at);
    await expect.poll(() => tiptap.view.hasFocus()).toBe(true);
  };

  it("Space on the selected voice note plays and pauses it, from this device's copy of the original", async () => {
    const port = fakePort({ rows: [voice(), file(), image()] });
    port.urls.set(`${V}/o`, wavUrl(4));
    const { el, tiptap } = mount(md, port);
    const play = () => el.querySelector<HTMLElement>(".att-play")!;
    await select(tiptap, 0);
    await userEvent.keyboard(" ");
    await expect.poll(() => play().getAttribute("aria-pressed")).toBe("true");
    expect(port.url).toHaveBeenCalledWith(V, "o");
    await userEvent.keyboard(" ");
    await expect.poll(() => play().getAttribute("aria-pressed")).toBe("false");
    // Enter does the same for a voice note (it is what "open" means there).
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => play().getAttribute("aria-pressed")).toBe("true");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => play().getAttribute("aria-pressed")).toBe("false");
    // Space on a file block does nothing: typed, it would replace the block.
    await select(tiptap, 1);
    const before = tiptap.state.doc;
    await userEvent.keyboard(" ");
    expect(play().getAttribute("aria-pressed")).toBe("false");
    expect(tiptap.state.doc.eq(before)).toBe(true);
  });

  it("a note still uploading elsewhere does not play: a notice, no request for an original that is not there", async () => {
    const port = fakePort({ rows: [voice({ uploadState: UploadState.PENDING })] });
    const { el } = mount(`[Voice note · 0:04](att:${V})`, port);
    el.querySelector<HTMLElement>(".att-play")!.click();
    await expect.poll(() => port.notify).toHaveBeenCalledWith("This file is still uploading");
    expect(el.querySelector(".att-play")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("a note recorded on this device plays from the file just recorded before it has uploaded", async () => {
    const port = fakePort({ rows: [voice({ uploadState: UploadState.PENDING })] });
    port.setLocal(V, { state: "uploading", progress: 0.2, objectUrl: wavUrl(4) });
    const { el } = mount(`[Voice note · 0:04](att:${V})`, port);
    el.querySelector<HTMLElement>(".att-play")!.click();
    await expect.poll(() => el.querySelector(".att-play")!.getAttribute("aria-pressed")).toBe("true");
    expect(port.notify).not.toHaveBeenCalled();
  });

  it("offers the selected block, of any kind, to attachment.open and attachment.download, and none when the selection leaves", async () => {
    const port = fakePort({ rows: [voice(), file(), image()] });
    const { tiptap, el } = mount(md, port);
    expect(port.selected).toBeNull();
    await select(tiptap, 1);
    expect(port.selected?.id).toBe(F);
    const hrefs: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute("href")!);
    });
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    port.selected!.download();
    expect(hrefs).toEqual([`/api/attachments/${F}/original?download=1`]);
    port.selected!.open(); // a zip is no type a browser shows: downloaded
    expect(win).not.toHaveBeenCalled();
    expect(hrefs).toHaveLength(2);
    await select(tiptap, 2);
    expect(port.selected?.id).toBe(A);
    port.selected!.open();
    await expect.poll(() => document.querySelector("[data-att-viewer]")).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await select(tiptap, 0);
    expect(port.selected?.id).toBe(V);
    tiptap.commands.setTextSelection(1);
    expect(port.selected).toBeNull();
    expect(el.querySelector(".att")).not.toBeNull();
    vi.restoreAllMocks();
  });
});
