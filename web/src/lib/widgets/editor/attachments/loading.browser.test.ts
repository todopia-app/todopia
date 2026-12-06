import { afterEach, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { fakePort } from "../../../../../test/attachments-port";
import { loadedAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";
import type { SlashState } from "../slash";
import type { AttachmentsPort } from "./port";

// The attachments chunk's loading paths (M5d spec A28). A file of its own: a browser test file gets
// fresh modules, so the chunk is not loaded when this file starts.

const A = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";
const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

function mount(markdown: string, attachments?: AttachmentsPort, slash?: (s: SlashState | null) => void) {
  const el = document.createElement("div");
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, {
    markdown,
    placeholder: "Description",
    onUpdate: () => {},
    onBlur: () => {},
    attachments,
    slash: slash && { show: slash, hide: () => slash(null), keydown: () => false },
  });
  mounted.push(ed);
  return { ed, el };
}

it("never parses a reference without the chunk; a paste into an editor made before it rebuilds the editor", async () => {
  expect(loadedAttachments()).toBeUndefined();
  const port = fakePort();
  let slash: SlashState | null = null;
  // A description without a reference mounts at once, without the chunk; `/` offers the attachment items while attachments are on.
  const plain = mount("First line.", port, (s) => (slash = s));
  expect(plain.el.querySelector(".ProseMirror")).not.toBeNull();
  plain.ed.focus();
  await userEvent.keyboard("{End}{Enter}/");
  await expect.poll(() => slash?.items.map((b) => b.id).slice(-3)).toEqual(["image", "file", "voice"]);
  await userEvent.keyboard("{Backspace}{Backspace}");
  expect(loadedAttachments()).toBeUndefined();

  // One with a reference shows its stored text read-only and answers it unchanged (not rewritten).
  const md = `Shot:\n\n![a.png](att:${A}?w=50)`;
  const refs = mount(md, fakePort({ enabled: false }));
  expect(refs.el.querySelector(".ProseMirror")).toBeNull();
  expect(refs.el.textContent).toBe(md);
  expect(refs.ed.getMarkdown()).toBe(md);
  expect(refs.ed.dirty).toBe(false);
  await expect.poll(() => refs.el.querySelector(".att-image")).not.toBeNull();
  expect(refs.ed.getMarkdown()).toBe(md);
  expect(refs.ed.dirty).toBe(false);

  // The editor made before the chunk has no attachment nodes: files handed to it rebuild it with them.
  plain.ed.attach([new File(["x"], "b.png", { type: "image/png" })], "end");
  await expect.poll(() => plain.el.querySelector(".att-image")).not.toBeNull();
  expect(plain.el.querySelectorAll(".ProseMirror").length).toBe(1);
  expect(plain.ed.getMarkdown()).toMatch(/^First line\.\n\n!\[b\.png\]\(att:[0-9a-f-]{36}\)$/);
  expect(port.ingest).toHaveBeenCalledTimes(1);
});
