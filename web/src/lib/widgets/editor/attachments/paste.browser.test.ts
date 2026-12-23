import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../ui/tokens.css";
import { AttachmentKind, ListKind } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { uuidv7 } from "../../../core/id";
import { commandDefs, createCommands, createRegistry, isApplePlatform } from "../../../commands";
import { fakeContext, fakeEngine } from "../../../../../test/commands-fixtures";
import { fakePort, type FakePort } from "../../../../../test/attachments-port";
import { attachment, list, task } from "../../../../../test/sync-fixtures";
import type * as EditorModule from "..";
import TaskEditor from "../../TaskEditor.svelte";
import { loadAttachments } from "../attachments-chunk";

// Paste and drop (M5d spec §7.1, A26): `TaskEditor`'s capture handler takes the files and the
// attachments chunk inserts their blocks: at the caret, at a drop point, at the end from the title or
// before the field has mounted; a refused file inserts nothing and says why.

const mod = isApplePlatform() ? "Meta" : "Control";
const png = (name: string) => new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
const pdf = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });

beforeAll(async () => {
  await loadAttachments();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function setup(o: { md?: string; port?: FakePort; loadEditor?: () => Promise<typeof EditorModule> } = {}) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" })],
    tasks: [task("t1", { title: "Bug", listId: "l1", descriptionMd: o.md ?? "" })],
  });
  const ctx = fakeContext(engine, { inboxId: () => "l1" });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  ctx.ui.openEditor({ id: "t1", mode: "full" });
  const port = o.port ?? fakePort();
  const screen = await render(TaskEditor, {
    props: {
      engine,
      commands,
      notifications: ctx.notifications,
      isCollapsed: ctx.view.isCollapsed,
      id: "t1",
      mode: "full",
      session: uuidv7(),
      userId: "u1",
      loadEditor: o.loadEditor ?? (() => import("..")),
      loadCoverPicker: () => import("../../cover-picker"),
      onnavigate: () => {},
      attachments: port,
    },
  });
  return { screen, port, engine };
}

/** The description's field once mounted, and its TipTap editor. */
async function field(s: Awaited<ReturnType<typeof setup>>) {
  await expect.poll(() => s.screen.container.querySelector(".ProseMirror")).not.toBeNull();
  const el = s.screen.container.querySelector<TiptapEditorHTMLElement>(".ProseMirror")!;
  return { el, editor: el.editor! };
}

/** The text the field would save. */
const markdown = (editor: { getMarkdown(): string }) => editor.getMarkdown().replace(/^\n+|\n+$/g, "");

function transfer(files: File[]): DataTransfer {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  return dt;
}

const paste = (target: Element, files: File[]) =>
  target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer(files), bubbles: true, cancelable: true }));

const REF = (name: string, image: boolean) => new RegExp(`${image ? "!" : ""}\\[${name.replace(".", "\\.")}\\]\\(att:[0-9a-f-]{36}\\)`);

describe("paste and drop", () => {
  it("pasting two images and a PDF inserts three blocks in order at the caret, one ingest each", async () => {
    const s = await setup({ md: "Before.\n\nAfter." });
    const { el, editor } = await field(s);
    editor.commands.focus();
    editor.commands.setTextSelection(1 + "Before.".length);
    const files = [png("a.png"), png("b.png"), pdf("c.pdf")];
    paste(el, files);
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(3);
    expect(s.port.ingest).toHaveBeenCalledTimes(3);
    expect(vi.mocked(s.port.ingest).mock.calls.map((c) => c[0])).toEqual(files);
    const md = markdown(editor);
    const parts = md.split("\n\n");
    expect(parts[0]).toBe("Before.");
    expect(parts[1]).toMatch(REF("a.png", true));
    expect(parts[2]).toMatch(REF("b.png", true));
    expect(parts[3]).toMatch(REF("c.pdf", false));
    expect(parts[4]).toBe("After.");
    // The caret is after the blocks: a second paste adds, it never replaces the last block.
    paste(el, [png("e.png")]);
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(4);
    expect(markdown(editor).split("\n\n")[4]).toMatch(REF("e.png", true));
    // `focus()` takes effect a frame later: keys pressed before it go nowhere.
    await expect.element(el).toHaveFocus();
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    // One step of the field's history.
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(markdown(editor)).toBe("Before.\n\nAfter.");
  });

  it("a drop at a point inserts there", async () => {
    const s = await setup({ md: "First.\n\nSecond.\n\nThird." });
    const { el, editor } = await field(s);
    const second = el.querySelectorAll("p")[1]!.getBoundingClientRect();
    el.dispatchEvent(
      new DragEvent("drop", { dataTransfer: transfer([pdf("d.pdf")]), clientX: second.right - 1, clientY: second.top + second.height / 2, bubbles: true, cancelable: true }),
    );
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(1);
    expect(markdown(editor)).toMatch(new RegExp(`^First\\.\\n\\nSecond\\.\\n\\n${REF("d.pdf", false).source}\\n\\nThird\\.$`));
  });

  it("a paste while the title has focus goes to the end of the description", async () => {
    const s = await setup({ md: "Text." });
    const { el, editor } = await field(s);
    const title = s.screen.container.querySelector<HTMLTextAreaElement>("textarea")!;
    title.focus();
    paste(title, [png("t.png")]);
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(1);
    expect(markdown(editor)).toMatch(new RegExp(`^Text\\.\\n\\n${REF("t.png", true).source}$`));
    expect(document.activeElement).toBe(title);
  });

  it("files pasted before the description's field mounts wait for it and go to its end", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const s = await setup({ md: "Text.", loadEditor: () => gate.then(() => import("..")) });
    expect(s.screen.container.querySelector(".ProseMirror")).toBeNull();
    paste(s.screen.container.querySelector("textarea")!, [png("early.png")]);
    expect(s.port.ingest).not.toHaveBeenCalled();
    release();
    const { el, editor } = await field(s);
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(1);
    expect(markdown(editor)).toMatch(new RegExp(`^Text\\.\\n\\n${REF("early.png", true).source}$`));
  });

  it("an empty file says so and inserts nothing; a full quota says how much is used", async () => {
    const port = fakePort({ rows: [attachment("01937c1e-0000-7000-8000-000000000009", { kind: AttachmentKind.FILE, sizeBytes: BigInt(Math.round(0.98 * 1024 ** 3)), referenced: true })] });
    const s = await setup({ md: "Text.", port });
    const { el, editor } = await field(s);
    editor.commands.focus("end");
    paste(el, [new File([], "empty.png", { type: "image/png" })]);
    await expect.poll(() => port.notify).toHaveBeenCalledWith("Empty files can't be attached");
    port.next.push({ ok: false, reason: "quota" }, { ok: false, reason: "too-large" }, { ok: false, reason: "unavailable" }, { ok: false, reason: "off" });
    paste(el, [png("big.png"), png("huge.png"), png("x.png"), png("y.png")]);
    await expect.poll(() => port.notify).toHaveBeenCalledWith("Not enough space — 0.98 GB of 1 GB used");
    expect(port.notify).toHaveBeenCalledWith("This file is too large to attach");
    expect(port.notify).toHaveBeenCalledWith("This task can't take attachments right now");
    expect(port.notify).toHaveBeenCalledTimes(4);
    expect(el.querySelector(".att")).toBeNull();
    expect(markdown(editor)).toBe("Text.");
  });

  it("an Office copy (text with an image of it) pastes the text; files alone are attached", async () => {
    const s = await setup({ md: "Text." });
    const { el, editor } = await field(s);
    editor.commands.focus("end");
    const dt = transfer([png("image.png")]);
    dt.setData("text/html", "<table><tr><td>Q1</td><td>42</td></tr></table>");
    dt.setData("text/plain", "Q1\t42");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await expect.poll(() => markdown(editor)).toContain("42");
    expect(s.port.ingest).not.toHaveBeenCalled();
    expect(el.querySelector(".att")).toBeNull();
    // A screenshot: one image and no text.
    paste(el, [png("Screenshot.png")]);
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(1);
    expect(s.port.ingest).toHaveBeenCalledTimes(1);
  });

  it("a copied web image (HTML that is only an <img>) and a file copied in Finder (its name as text) attach", async () => {
    const s = await setup({ md: "Text." });
    const { el, editor } = await field(s);
    editor.commands.focus("end");
    const web = transfer([png("image.png")]);
    web.setData("text/html", '<meta charset="utf-8"><!--StartFragment--><img src="https://example.com/a.png" alt="">');
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: web, bubbles: true, cancelable: true }));
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(1);
    const finder = transfer([png("photo.png")]);
    finder.setData("text/plain", "photo.png");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: finder, bubbles: true, cancelable: true }));
    await expect.poll(() => el.querySelectorAll(".att").length).toBe(2);
    expect(s.port.ingest).toHaveBeenCalledTimes(2);
    expect(markdown(editor)).not.toContain("photo.png\n");
    expect(markdown(editor)).toMatch(REF("photo.png", true));
  });

  it("with attachments off a file paste is left alone", async () => {
    const s = await setup({ md: "Text.", port: fakePort({ enabled: false }) });
    const { el } = await field(s);
    const e = new ClipboardEvent("paste", { clipboardData: transfer([png("a.png")]), bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    expect(s.port.ingest).not.toHaveBeenCalled();
    expect(s.port.load).not.toHaveBeenCalled();
  });
});
