import { Extension, type Editor, type Range } from "@tiptap/core";
import { t, tk } from "../../core/i18n";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion } from "@tiptap/suggestion";

// The description's `/` menu (spec M2c §6.5): typing `/` at the start of a line or after a space
// opens a list of the block types; the query after it filters, `↑↓` + `Enter` (or a click) turns
// the current block into the chosen one and removes the typed `/query`. The trigger and the
// keyboard come from `@tiptap/suggestion`; the list itself is drawn by `MarkdownEditor.svelte`
// through the `SlashMenu` it passes in, so this file holds no DOM. Inside a table the menu lists the
// table's own items instead (`TABLE_BLOCKS` of the lazy table chunk): a cell holds no blocks.
// While attachments are on, Image, File and Voice note follow the blocks (M5d §8.1, `ATTACH_BLOCKS`).

/** One block type the menu offers. */
export interface Block {
  id: string;
  label: string;
  /** Extra words the query matches (by prefix). */
  keywords: readonly string[];
  /** Replaces the typed `/query` (`range`) and turns the block into this type. */
  apply(editor: Editor, range: Range): void;
}

const chain = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);

/** Every block type of the description's schema (StarterKit's blocks, the checklist and a GFM table). */
export const BLOCKS: readonly Block[] = [
  { id: "h1", label: t("Heading 1"), keywords: tk("h1, title"), apply: (e, r) => void chain(e, r).setNode("heading", { level: 1 }).run() },
  { id: "h2", label: t("Heading 2"), keywords: tk("h2, subtitle"), apply: (e, r) => void chain(e, r).setNode("heading", { level: 2 }).run() },
  { id: "h3", label: t("Heading 3"), keywords: tk("h3"), apply: (e, r) => void chain(e, r).setNode("heading", { level: 3 }).run() },
  { id: "bullet", label: t("Bulleted list"), keywords: tk("ul, unordered"), apply: (e, r) => void chain(e, r).toggleBulletList().run() },
  { id: "ordered", label: t("Numbered list"), keywords: tk("ol, ordered"), apply: (e, r) => void chain(e, r).toggleOrderedList().run() },
  { id: "check", label: t("Checklist"), keywords: tk("todo, task"), apply: (e, r) => void chain(e, r).toggleTaskList().run() },
  { id: "quote", label: t("Quote"), keywords: tk("blockquote"), apply: (e, r) => void chain(e, r).toggleBlockquote().run() },
  { id: "code", label: t("Code block"), keywords: tk("pre"), apply: (e, r) => void chain(e, r).toggleCodeBlock().run() },
  { id: "rule", label: t("Divider"), keywords: tk("hr, rule, line"), apply: (e, r) => void chain(e, r).setHorizontalRule().run() },
  // A 3 × 3 table with a header row, the caret in its first header cell. The command (and its type)
  // comes from the lazy table chunk; while the editor's schema has no table, `SlashCommands` loads it.
  { id: "table", label: t("Table"), keywords: tk("grid"), apply: (e, r) => void chain(e, r).insertTable({ rows: 3, cols: 3 }).run() },
];

/**
 * The attachment items (M5d spec §8.1), offered while attachments are on: `/image` and `/file` open the
 * file picker, `/voice` the recorder. `apply` is never called: `SlashCommands` removes the `/query`
 * and hands the id to its `attach` option (the attachments chunk does the rest).
 */
export const ATTACH_BLOCKS: readonly Block[] = (
  [
    ["image", t("Image"), ["picture", "photo", "screenshot"]],
    ["file", t("File"), ["attach", "upload", "document"]],
    ["voice", t("Voice note"), ["record", "audio", "microphone"]],
  ] as const
).map(([id, label, keywords]) => ({ id, label, keywords, apply: () => {} }));

/** The blocks whose label contains the query, or one of whose keywords starts with it (case-insensitive); all for an empty query. */
export function filterBlocks(query: string, blocks: readonly Block[] = BLOCKS): Block[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...blocks];
  return blocks.filter((b) => b.label.toLowerCase().includes(q) || b.keywords.some((k) => k.startsWith(q)));
}

/** What the menu shows while a `/query` is being typed. */
export interface SlashState {
  items: readonly Block[];
  /** The rect of the typed `/query`, to place the list next to it (null once it is gone). */
  rect(): DOMRect | null;
  choose(block: Block): void;
}

/** The view that draws the menu (`MarkdownEditor.svelte`). `keydown` answers whether it used the key. */
export interface SlashMenu {
  show(s: SlashState): void;
  hide(): void;
  keydown(e: KeyboardEvent): boolean;
}

export const SlashCommands = Extension.create<{
  menu: SlashMenu | null;
  /** The items inside a table (the table chunk's `TABLE_BLOCKS`). */
  tableBlocks: () => readonly Block[];
  /** Gives the editor the table schema (it is rebuilt with the table chunk), then calls `then` with it. */
  withTables: ((then: (editor: Editor) => void) => void) | null;
  /** The attachment items to offer now (`ATTACH_BLOCKS` while attachments are on). */
  attachBlocks: () => readonly Block[];
  /** Runs an attachment item (`image`, `file`, `voice`) at the caret. */
  attach: ((kind: "image" | "file" | "voice") => void) | null;
}>({
  name: "slashCommands",
  addOptions: () => ({ menu: null, tableBlocks: () => [], withTables: null, attachBlocks: () => [], attach: null }),
  addProseMirrorPlugins() {
    const { menu, tableBlocks, withTables, attachBlocks, attach } = this.options;
    if (menu === null) return [];
    const show = (p: { items: Block[]; clientRect?: (() => DOMRect | null) | null; command: (b: Block) => void }) =>
      menu.show({ items: p.items, rect: () => p.clientRect?.() ?? null, choose: p.command });
    return [
      Suggestion<Block, Block>({
        editor: this.editor,
        pluginKey: new PluginKey("slashCommands"),
        char: "/",
        // Not inside code, where `/` is just a character.
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: ({ query, editor }) => filterBlocks(query, editor.isActive("table") ? tableBlocks() : [...BLOCKS, ...attachBlocks()]),
        command: ({ editor, range, props }) => {
          if (ATTACH_BLOCKS.includes(props)) {
            editor.chain().focus().deleteRange(range).run();
            return attach?.(props.id as "image" | "file" | "voice");
          }
          if (props.id !== "table" || editor.schema.nodes.table) return props.apply(editor, range);
          // The editor was created before the table chunk loaded: the `/query` goes now, and the
          // table comes at the caret once the editor has the table schema.
          editor.chain().focus().deleteRange(range).run();
          withTables?.((e) => props.apply(e, { from: e.state.selection.from, to: e.state.selection.from }));
        },
        render: () => ({
          onStart: show,
          onUpdate: show,
          onExit: () => menu.hide(),
          onKeyDown: ({ event }) => menu.keydown(event),
        }),
      }),
    ];
  },
});
