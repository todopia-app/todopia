import { afterEach, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { createMarkdownEditor, type MarkdownEditor } from "./markdown";
import type { SlashState } from "./slash";
import { loadedTables } from "./tables-chunk";

// The table chunk's loading paths (the polish amendment of spec M2c §6.5). A file of its own: a
// browser test file gets fresh modules, so the chunk is not loaded when this file starts (in
// `markdown.browser.test.ts` it is loaded before every test).

const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

function mount(markdown: string, over: Partial<Parameters<typeof createMarkdownEditor>[1]> = {}) {
  const el = document.createElement("div");
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, { markdown, placeholder: "Description", onUpdate: () => {}, onBlur: () => {}, ...over });
  mounted.push(ed);
  return { ed, el };
}

const TABLE = "Intro.\n\n| a | b |\n|---|---|\n| 1 | 2 |";

it("never parses a table without the chunk; '/table' in an editor made before it rebuilds the editor", async () => {
  expect(loadedTables()).toBeUndefined();

  // A description without a table mounts at once, without the chunk (nothing on the critical path).
  let slash: SlashState | null = null;
  const plain = mount("First line.", {
    slash: { show: (s) => (slash = s), hide: () => (slash = null), keydown: () => false },
  });
  expect(plain.el.querySelector(".ProseMirror")).not.toBeNull();
  const other = mount("No table.");
  expect(loadedTables()).toBeUndefined();

  // One with a table shows its stored text read-only and answers it unchanged until the chunk is there.
  const table = mount(TABLE);
  expect(table.el.querySelector(".ProseMirror")).toBeNull();
  expect(table.el.textContent).toBe(TABLE);
  expect(table.ed.getMarkdown()).toBe(TABLE);
  expect(table.ed.dirty).toBe(false);
  table.ed.focus();
  // Re-targeted while it waits (another task's description, without a table): the waiting text is
  // gone at once and never answers for the new one, also once the chunk arrives (review finding 1).
  const retarget = mount(TABLE);
  retarget.ed.setMarkdown("Plain B.");
  expect(retarget.el.querySelector(".md-waiting")).toBeNull();
  expect(retarget.ed.getMarkdown()).toBe("Plain B.");

  await expect.poll(() => table.el.querySelector("table")).not.toBeNull();
  expect(retarget.el.querySelectorAll(".ProseMirror").length).toBe(1);
  expect(retarget.el.querySelector("table")).toBeNull();
  expect(retarget.ed.getMarkdown()).toBe("Plain B.");
  expect(table.el.querySelector(".md-waiting")).toBeNull();
  expect(table.ed.getMarkdown()).toBe("Intro.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |");
  // The focus asked for while it waited is given synchronously once the editor is there (no frame of lost keys).
  expect(table.ed.hasFocus()).toBe(true);
  expect(table.ed.dirty).toBe(false);

  // The editor made before the chunk has no table schema: "/table" rebuilds it with the chunk and
  // inserts at the caret; the text before is kept.
  plain.ed.focus();
  await expect.poll(() => plain.ed.hasFocus()).toBe(true);
  const p = plain.el.querySelector("p")!;
  document.getSelection()!.collapse(p.firstChild!, p.textContent!.length);
  await userEvent.keyboard("{Enter}/table");
  await expect.poll(() => slash?.items.map((b) => b.id)).toEqual(["table"]);
  slash!.choose(slash!.items[0]!);
  await expect.poll(() => plain.el.querySelector("table")).not.toBeNull();
  expect(plain.el.querySelectorAll(".ProseMirror").length).toBe(1);
  // Focus survives the rebuild synchronously: a key typed before the next frame lands in the first cell.
  expect(plain.ed.hasFocus()).toBe(true);
  await userEvent.keyboard("H");
  expect(plain.ed.getMarkdown()).toBe("First line.\n\n| H | | |\n| --- | --- | --- |\n| | | |\n| | | |");
  expect(plain.ed.dirty).toBe(true);

  // An external change with a table, on an editor made before the chunk: a new editor with it.
  other.ed.setMarkdown(TABLE);
  expect(other.el.querySelectorAll(".ProseMirror").length).toBe(1);
  expect(other.el.querySelector("table")).not.toBeNull();
  expect(other.ed.getMarkdown()).toBe("Intro.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |");
  expect(other.ed.dirty).toBe(false);
});
