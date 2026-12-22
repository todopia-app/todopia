import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { mount, unmount } from "svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../ui/tokens.css";
import { AttachmentKind, UploadState } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { fakePort } from "../../../../../test/attachments-port";
import { attachment } from "../../../../../test/sync-fixtures";
import { loadAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";
import "./attachments.css";
import { downloadOriginal, openOriginal, openViewer } from "./open";
import Viewer from "./Viewer.svelte";

// The image viewer (M5d spec §8.3, K6): the preview at once, then the original; `←` / `→` walk the
// images of the description in order; `Esc` closes and focus returns to the block; Download.

const png = (w: number, h: number, fill: string) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = fill;
  g.fillRect(0, 0, w, h);
  return c.toDataURL("image/png");
};
const [P1, P2, P3] = [png(2, 1, "#f00"), png(3, 1, "#0f0"), png(4, 1, "#00f")];
const [O1] = [png(8, 4, "#900")];
const IDS = ["01937c1e-0000-7000-8000-000000000001", "01937c1e-0000-7000-8000-000000000002", "01937c1e-0000-7000-8000-000000000003"] as [string, string, string];

beforeAll(async () => {
  await loadAttachments();
});

const stop: (() => void)[] = [];
afterEach(() => {
  for (const f of stop.splice(0).reverse()) f();
  document.querySelectorAll("[data-modal-layer]").forEach((e) => e.remove());
  vi.restoreAllMocks();
});

const dialog = () => document.querySelector<HTMLElement>("[data-att-viewer]");
const title = () => dialog()?.querySelector("h2")?.textContent;
const shown = () => document.querySelector<HTMLImageElement>("[data-att-viewer] img")?.getAttribute("src");

describe("Viewer", () => {
  function open(over: Partial<Parameters<typeof Viewer>[1]> = {}) {
    const calls = { download: vi.fn(), openTab: vi.fn(), onclose: vi.fn(), onindex: vi.fn() };
    const previews = new Map([[IDS[0], P1], [IDS[1], P2], [IDS[2], P3]]);
    const app = mount(Viewer, {
      target: document.body,
      props: {
        items: IDS.map((id, i) => ({ id, name: `pic${i + 1}.png` })),
        start: 0,
        preview: vi.fn(async (id: string) => previews.get(id)),
        original: (id: string) => (id === IDS[0] ? O1 : undefined),
        ...calls,
        onclose: () => {
          calls.onclose();
          void unmount(app);
        },
        ...over,
      },
    });
    stop.push(() => void unmount(app).catch?.(() => {}));
    return calls;
  }

  it("paints the preview at once, then swaps to the original when it has loaded", async () => {
    const seen: string[] = [];
    open();
    await expect.poll(() => shown()).toBe(P1);
    const img = document.querySelector("[data-att-viewer] img")!;
    new MutationObserver(() => seen.push(img.getAttribute("src")!)).observe(img, { attributes: true, attributeFilter: ["src"] });
    await expect.poll(() => shown()).toBe(O1);
    expect(seen).toEqual([O1]);
    expect(document.querySelector<HTMLImageElement>("[data-att-viewer] img")!.alt).toBe("pic1.png");
    expect(title()).toBe("pic1.png");
  });

  it("is a full-screen dialog named by the picture", () => {
    open();
    const panel = dialog()!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    const r = panel.getBoundingClientRect();
    expect([Math.round(r.width), Math.round(r.height)]).toEqual([innerWidth, innerHeight]);
  });

  it("← and → walk the images in order and stop at the ends; the arrows do the same", async () => {
    const c = open({ start: 1 });
    await expect.poll(() => shown()).toBe(P2);
    expect(title()).toBe("pic2.png");
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => title()).toBe("pic3.png");
    await expect.poll(() => shown()).toBe(P3);
    // The last: no way forward.
    expect(document.querySelector('[aria-label="Next image"]')).toBeNull();
    await userEvent.keyboard("{ArrowRight}");
    expect(title()).toBe("pic3.png");
    await userEvent.keyboard("{ArrowLeft}");
    await userEvent.keyboard("{ArrowLeft}");
    await expect.poll(() => title()).toBe("pic1.png");
    expect(document.querySelector('[aria-label="Previous image"]')).toBeNull();
    await userEvent.click(document.querySelector<HTMLElement>('[aria-label="Next image"]')!);
    await expect.poll(() => title()).toBe("pic2.png");
    expect(c.onindex).toHaveBeenLastCalledWith(1);
    expect(document.querySelector(".att-count")!.textContent).toBe("2 / 3");
  });

  it("a click toggles 100 % and back to fit", async () => {
    open();
    const stage = document.querySelector<HTMLElement>(".att-stage")!;
    expect(stage.classList.contains("att-actual")).toBe(false);
    await userEvent.click(stage);
    expect(stage.classList.contains("att-actual")).toBe(true);
    expect(stage.getAttribute("aria-label")).toBe("Fit to screen");
    await userEvent.click(stage);
    expect(stage.classList.contains("att-actual")).toBe(false);
  });

  it("a click beside the picture closes", async () => {
    const c = open();
    await expect.poll(() => shown()).toBe(O1);
    const stage = document.querySelector<HTMLElement>(".att-stage")!.getBoundingClientRect();
    const beside = document.elementFromPoint(stage.left - 40, stage.top + stage.height / 2) as HTMLElement;
    expect(beside.closest(".att-stage")).toBeNull();
    beside.click();
    expect(c.onclose).toHaveBeenCalledOnce();
    expect(dialog()).toBeNull();
  });

  it("Esc and × close; Download and Open in new tab hand the shown image to their owners", async () => {
    const c = open({ start: 2 });
    await userEvent.click(document.querySelector<HTMLElement>('[data-att-viewer] [aria-label="Download"]')!);
    expect(c.download).toHaveBeenCalledWith(IDS[2]);
    await userEvent.click(document.querySelector<HTMLElement>('[data-att-viewer] [aria-label="Open in new tab"]')!);
    expect(c.openTab).toHaveBeenCalledWith(IDS[2]);
    await userEvent.keyboard("{Escape}");
    expect(c.onclose).toHaveBeenCalledOnce();
    expect(dialog()).toBeNull();
    open();
    await userEvent.click(document.querySelector<HTMLElement>('[aria-label="Close"]')!);
    expect(dialog()).toBeNull();
  });
});

describe("opening from the editor", () => {
  const mounted: MarkdownEditor[] = [];
  afterEach(() => {
    for (const ed of mounted.splice(0)) ed.destroy();
    document.querySelectorAll(".test-host").forEach((e) => e.remove());
  });

  function setup(extra = "") {
    const rows = IDS.map((id, i) => attachment(id, { kind: AttachmentKind.IMAGE, name: `pic${i + 1}.png`, mime: "image/png", width: 2, height: 1, uploadState: UploadState.READY, previewMime: "image/png" }));
    const port = fakePort({ rows });
    IDS.forEach((id, i) => port.urls.set(`${id}/p`, [P1, P2, P3][i]!));
    const el = document.createElement("div");
    el.className = "test-host";
    el.style.width = "600px";
    document.body.append(el);
    const md = `${IDS.map((id, i) => `![pic${i + 1}.png](att:${id})`).join("\n\n")}${extra}`;
    const ed = createMarkdownEditor(el, { markdown: md, placeholder: "Description", onUpdate: () => {}, onBlur: () => {}, attachments: port });
    mounted.push(ed);
    const tiptap = (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor!;
    return { port, el, ed, tiptap };
  }

  it("walks the images of the description in order from the one opened; Esc closes and the block is selected and focused", async () => {
    const { el, tiptap } = setup();
    await expect.poll(() => el.querySelectorAll("img").length).toBe(3);
    // The toolbar's Open on the second image (its block selected).
    let second = 0;
    tiptap.state.doc.forEach((n, pos, i) => i === 1 && (second = pos));
    tiptap.commands.setNodeSelection(second);
    el.querySelectorAll<HTMLElement>(".att-image")[1]!.querySelector<HTMLElement>('[aria-label="Open"]')!.click();
    await expect.poll(() => title()).toBe("pic2.png");
    await expect.poll(() => shown()).toBe(P2);
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => title()).toBe("pic3.png");
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialog).toBeNull();
    // Back on the block last viewed.
    const sel = tiptap.state.selection as NodeSelection;
    expect(sel.node.attrs.id).toBe(IDS[2]);
    expect(tiptap.view.hasFocus()).toBe(true);
  });

  it("Space on the selected image opens the viewer and Space closes it, as Finder's Quick Look; a held key does neither twice", async () => {
    const { el, ed, tiptap } = setup();
    await expect.poll(() => el.querySelectorAll("img").length).toBe(3);
    const md = ed.getMarkdown();
    tiptap.commands.setNodeSelection(0);
    ed.focus();
    const held = () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", repeat: true, bubbles: true, cancelable: true }));
    held();
    expect(dialog()).toBeNull();
    await userEvent.keyboard(" ");
    await expect.poll(() => title()).toBe("pic1.png");
    held();
    expect(dialog()).not.toBeNull();
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => title()).toBe("pic2.png");
    await userEvent.keyboard(" ");
    await expect.poll(dialog).toBeNull();
    expect((tiptap.state.selection as NodeSelection).node.attrs.id).toBe(IDS[1]);
    expect(ed.getMarkdown()).toBe(md);
  });

  it("Space presses a button reached with Tab instead of closing", async () => {
    const { port, tiptap } = setup();
    openViewer(tiptap, port, IDS[0]);
    await expect.poll(() => title()).toBe("pic1.png");
    await userEvent.keyboard("{Tab}"); // from the picture to "Next image"
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Next image");
    await userEvent.keyboard(" ");
    await expect.poll(() => title()).toBe("pic2.png");
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialog).toBeNull();
  });

  it("skips an image with no preview (a file card, K7, A14): → goes from the first to the third", async () => {
    const { port, tiptap } = setup();
    port.setRow(attachment(IDS[1], { kind: AttachmentKind.IMAGE, name: "IMG.HEIC", mime: "image/heic", uploadState: UploadState.READY, previewMime: "" }));
    openViewer(tiptap, port, IDS[0]);
    await expect.poll(() => title()).toBe("pic1.png");
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => title()).toBe("pic3.png");
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialog).toBeNull();
  });

  it("a second open while the viewer is up is ignored", async () => {
    const { port, tiptap, el } = setup();
    await expect.poll(() => el.querySelectorAll("img").length).toBe(3);
    openViewer(tiptap, port, IDS[0]);
    openViewer(tiptap, port, IDS[1]);
    expect(document.querySelectorAll("[data-att-viewer]")).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialog).toBeNull();
  });

  it("the original of an attachment that is not ready is never asked for: a notice instead", () => {
    const { port } = setup();
    port.setRow(attachment(IDS[0], { kind: AttachmentKind.IMAGE, name: "pic1.png", mime: "image/png", uploadState: UploadState.PENDING }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    downloadOriginal(port, IDS[0]);
    openOriginal(port, IDS[0]);
    expect(port.notify).toHaveBeenCalledTimes(2);
    expect(port.notify).toHaveBeenCalledWith("This file is still uploading");
    expect(click).not.toHaveBeenCalled();
    expect(win).not.toHaveBeenCalled();
  });

  it("downloads a ready original through ?download=1 and opens a type the browser shows in a new tab, any other as a download", () => {
    const { port } = setup();
    const hrefs: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute("href")!);
    });
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    downloadOriginal(port, IDS[1]);
    expect(hrefs).toEqual([`/api/attachments/${IDS[1]}/original?download=1`]);
    openOriginal(port, IDS[1]);
    expect(win).toHaveBeenCalledWith(`/api/attachments/${IDS[1]}/original`, "_blank", "noopener");
    port.setRow(attachment(IDS[2], { kind: AttachmentKind.FILE, name: "a.zip", mime: "application/zip", uploadState: UploadState.READY }));
    openOriginal(port, IDS[2]);
    expect(win).toHaveBeenCalledOnce();
    expect(hrefs.at(-1)).toBe(`/api/attachments/${IDS[2]}/original?download=1`);
  });
});
