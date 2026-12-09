import { Editor, type JSONContent } from "@tiptap/core";
import { Blockquote } from "@tiptap/extension-blockquote";
import { Bold } from "@tiptap/extension-bold";
import { Code } from "@tiptap/extension-code";
import { Document } from "@tiptap/extension-document";
import { HardBreak } from "@tiptap/extension-hard-break";
import { HorizontalRule } from "@tiptap/extension-horizontal-rule";
import { Italic } from "@tiptap/extension-italic";
import { Link } from "@tiptap/extension-link";
import { BulletList, ListItem, ListKeymap, TaskItem, TaskList } from "@tiptap/extension-list";
import { Strike } from "@tiptap/extension-strike";
import { Text } from "@tiptap/extension-text";
import { Dropcursor, Gapcursor, Placeholder, UndoRedo } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { Marked, type marked } from "marked";
import { safeLinkHref } from "../../core/title-links";
import { HeadingFoldsExtension, type FoldPort } from "./folds";
import { Highlight, parseHexColor } from "./highlight";
import { SafeCodeBlock, SafeHeading, SafeOrderedList, SafeParagraph } from "./nodes";
import type { AttachmentsPort, Where } from "./attachments/port";
import { hasAttachment, loadAttachments, loadedAttachments } from "./attachments-chunk";
import { ATTACH_BLOCKS, SlashCommands, type SlashMenu } from "./slash";
import { hasTable, loadedTables, loadTables } from "./tables-chunk";

// The description's rich-text core (spec M2c §6.5): a TipTap editor whose document goes in and out
// as GFM markdown. Mounted directly into an element (no framework wrapper); the Svelte component
// around it (`MarkdownEditor.svelte`) draws the `/` menu and reloads external changes, and the
// `TaskEditor` saves. Pasted HTML is parsed against this schema, so what it has no node or mark
// for (foreign images, underline, colours) is dropped (spec §6.5).
//
// GFM tables (the polish amendment of spec §6.5) come from a lazy chunk of their own (`tables.ts`):
// an editor has the table schema when the chunk was loaded before it was created. Markdown with a
// table is never parsed without it (the table would be dropped): until the chunk is there the field
// shows the stored text read-only and `getMarkdown()` answers it unchanged. Picking "/table" in an
// editor without the schema rebuilds the editor with it (document and caret kept; TipTap's own undo
// history starts over).
//
// Attachments (M5d spec A28) work the same way with their own lazy chunk (`attachments/`): markdown
// holding a reference is never parsed without its nodes (an image would be dropped), a paste, drop or
// `/image` · `/file` · `/voice` in an editor made before it rebuilds the editor with it. The `att:`
// links that are not references stay links (`Link` allows the scheme).

/** A lazy chunk that adds nodes to the schema: whether markdown needs it, its loader, one of its nodes. */
interface Chunk {
  has(md: string): boolean;
  load(): Promise<unknown>;
  loaded(): unknown;
  node: string;
}

const TABLES: Chunk = { has: hasTable, load: loadTables, loaded: loadedTables, node: "table" };
const ATTACHMENTS: Chunk = { has: hasAttachment, load: loadAttachments, loaded: loadedAttachments, node: "attachmentImage" };

/** Inline formatting state and actions for the current non-empty text selection. */
export interface FormatState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  highlight: boolean;
  /** Active highlight hex colour (`null` when default yellow or not highlighted). */
  highlightColor: string | null;
  /** Bounding rect of the selection, to anchor the floating formatting toolbar. */
  rect(): DOMRect | null;
  toggle(mark: "bold" | "italic" | "strike" | "code"): void;
  toggleHighlight(): void;
  setHighlight(color: string | null): void;
  unsetHighlight(): void;
}

export interface MarkdownEditorOptions {
  /** The initial document. */
  markdown: string;
  placeholder: string;
  /** The field's accessible name. */
  label?: string;
  /** Draws the `/` menu; without it `/` is plain text. */
  slash?: SlashMenu;
  /** Draws the selection formatting toolbar (`null` hides it). */
  onFormat?(state: FormatState | null): void;
  /** After every change of the document by the user (never for `setMarkdown`). */
  onUpdate(): void;
  onBlur(): void;
  /** The app's attachments (M5d): paste, drop and the `/` items while on; without it references still render and round-trip. */
  attachments?: AttachmentsPort;
  /** Where the document's folded headings live (`folds.ts`); without it folds last while the editor does. */
  folds?: FoldPort;
  /** TipTap's `editable` (default true): false reads only (billing spec §5.4: an account without access); `setEditable` changes it. */
  editable?: boolean;
}

export interface MarkdownEditor {
  getMarkdown(): string;
  /**
   * Replaces the document (an external change): not an update, not an undo step, and the undo
   * history is cleared, so `⌘Z` in the field never steps back into the text that was replaced.
   */
  setMarkdown(md: string): void;
  focus(): void;
  hasFocus(): boolean;
  destroy(): void;
  /** The user changed the document since it was created or last replaced by `setMarkdown`. */
  readonly dirty: boolean;
  /** Files pasted or dropped (M5d A26): inserted `at` once the attachments chunk and the editor are there. */
  attach(files: readonly File[], at: Where): void;
  /** The `/image`, `/file` and `/voice` items, and the commands: a file picker or the recorder at the caret. */
  pick(kind: "image" | "file" | "voice"): void;
  /** Turns input on or off (`MarkdownEditorOptions.editable`): no update, the document as it is. Read-only, `attach` and `pick` do nothing. */
  setEditable(on: boolean): void;
}

export function createMarkdownEditor(el: HTMLElement, o: MarkdownEditorOptions): MarkdownEditor {
  let dirty = false;
  let editor: Editor | undefined;
  // The markdown shown read-only while the table chunk loads (it contains a table), else null.
  let waiting: string | null = null;
  let wantsFocus = false;
  let destroyed = false;
  /** Work waiting for the editor (it shows the stored text read-only while a chunk loads). */
  const queue: ((e: Editor) => void)[] = [];
  const port = o.attachments;
  let formatShown = false;
  let editable = o.editable ?? true;

  const hideFormat = () => {
    if (!formatShown) return;
    formatShown = false;
    o.onFormat?.(null);
  };

  /** Bounding rect of the active selection (DOM range for multi-line accuracy, `coordsAtPos` fallback). */
  function selectionRect(view: EditorView): DOMRect | null {
    const { from, to } = view.state.selection;
    if (from === to) return null;
    const domSel = view.dom.ownerDocument.getSelection();
    if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed && view.dom.contains(domSel.anchorNode)) {
      const r = domSel.getRangeAt(0).getBoundingClientRect();
      if (r.width > 0 || r.height > 0) return r;
    }
    try {
      const a = view.coordsAtPos(from);
      const b = view.coordsAtPos(to);
      const left = Math.min(a.left, b.left);
      const right = Math.max(a.right, b.right);
      const top = Math.min(a.top, b.top);
      const bottom = Math.max(a.bottom, b.bottom);
      return new DOMRect(left, top, Math.max(1, right - left), Math.max(1, bottom - top));
    } catch {
      return null;
    }
  }

  function emitFormat(e: Editor | undefined) {
    if (!o.onFormat) return;
    if (!e || !e.isFocused) return hideFormat();
    const sel = e.state.selection;
    if (
      sel.empty ||
      !(sel instanceof TextSelection) ||
      sel.$from.parent.type.spec.code ||
      sel.$to.parent.type.spec.code ||
      e.state.doc.textBetween(sel.from, sel.to, " ").trim() === ""
    ) {
      return hideFormat();
    }
    formatShown = true;
    const highlight = e.isActive("highlight");
    o.onFormat({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      highlight,
      highlightColor: highlight ? parseHexColor(e.getAttributes("highlight").color) : null,
      rect: () => (e.isDestroyed ? null : selectionRect(e.view)),
      toggle(mark) {
        if (mark === "bold") e.chain().focus().toggleBold().run();
        else if (mark === "italic") e.chain().focus().toggleItalic().run();
        else if (mark === "strike") e.chain().focus().toggleStrike().run();
        else e.chain().focus().toggleCode().run();
      },
      toggleHighlight() {
        e.chain().focus().toggleHighlight().run();
      },
      setHighlight(color) {
        e.chain().focus().toggleHighlight({ color }).run();
      },
      unsetHighlight() {
        e.chain().focus().unsetHighlight().run();
      },
    });
  }

  // With the chunks loaded at the time of the build.
  const build = (content: string | JSONContent) =>
    new Editor({
      element: el,
      extensions: [
        // StarterKit's extensions in its order, without the kit (the editor chunk's size lever of the
        // M2c as-built): the kit imports Underline and TrailingNode even when they are off. Not here:
        // underline (no markdown syntax: a mark the serialiser cannot write would be lost on save);
        // the trailing node (an empty paragraph appended after a final list / code block, only once
        // the document is replaced, serialises as trailing blank lines: the stored text would change
        // without an edit; Gapcursor and the lists' / code block's exits cover its job); paragraph,
        // heading and code block are the versions whose markdown reads back as the same document
        // (`nodes.ts`).
        Bold,
        Blockquote,
        BulletList,
        Code,
        Document,
        Dropcursor,
        Gapcursor,
        HardBreak,
        Highlight,
        UndoRedo,
        HorizontalRule,
        Italic,
        ListItem,
        ListKeymap,
        // `att:` targets stay (M5d A4): the stock check refuses an unknown scheme, so the link would be
        // drawn without its `href` and lose it on a copy. Not the `protocols` option: that registers the
        // scheme with linkify, which would turn typed `att:…` text into links.
        Link.configure({ openOnClick: false, autolink: true, isAllowedUri: (url, c) => url.startsWith("att:") || c.defaultValidate(url) }),
        SafeOrderedList,
        Strike,
        Text,
        SafeParagraph,
        SafeHeading.configure({ levels: [1, 2, 3] }),
        SafeCodeBlock,
        TaskList,
        TaskItem.configure({ nested: true }),
        ...(loadedTables()?.TABLE_EXTENSIONS ?? []),
        ...(loadedAttachments()?.attachmentExtensions(port ?? null) ?? []),
        Placeholder.configure({ placeholder: o.placeholder }),
        HeadingFoldsExtension.configure({ port: o.folds ?? null }),
        // A marked instance of its own: by default @tiptap/markdown registers its tokenizers on the
        // global `marked` once per editor, so every editor ever created would slow every later parse.
        // The manager uses only what a `Marked` instance has (`use`, `lexer`, `Lexer`, `defaults`,
        // `setOptions`); the option is typed as the callable global.
        Markdown.configure({ marked: new Marked() as unknown as typeof marked }),
        SlashCommands.configure({
          menu: o.slash ?? null,
          tableBlocks: () => loadedTables()?.TABLE_BLOCKS ?? [],
          withTables: (then) => upgrade(TABLES, then),
          attachBlocks: () => (port?.enabled() ? ATTACH_BLOCKS : []),
          attach: (kind) => pick(kind),
        }),
      ],
      editorProps: {
        attributes: { role: "textbox", "aria-multiline": "true", ...(o.label ? { "aria-label": o.label } : {}) },
        // Plain single click on a safe external link opens it (spec 2026-12-02-task-links-design.md);
        // Alt+click, double-click, drag selection, non-primary buttons, and `att:` links stay inside the editor.
        handleClick(view, _pos, event) {
          if (event.button !== 0 || event.detail > 1 || event.altKey) return false;
          if (!view.state.selection.empty) return false;
          const domSel = view.dom.ownerDocument.getSelection();
          if (domSel && !domSel.isCollapsed) return false;
          const t = event.target;
          const anchor = t instanceof Element ? t.closest("a[href]") : t instanceof Node ? t.parentElement?.closest("a[href]") : null;
          if (!anchor || !view.dom.contains(anchor)) return false;
          const href = safeLinkHref(anchor.getAttribute("href") ?? "");
          if (!href) return false;
          event.preventDefault();
          if (/^mailto:/i.test(href)) window.open(href, "_self");
          else window.open(href, "_blank", "noopener,noreferrer");
          return true;
        },
      },
      content,
      contentType: typeof content === "string" ? "markdown" : "json",
      editable,
      onUpdate: ({ editor: e }) => {
        dirty = true;
        o.onUpdate();
        emitFormat(e);
      },
      onSelectionUpdate: ({ editor: e }) => emitFormat(e),
      onFocus: ({ editor: e }) => emitFormat(e),
      onBlur: () => {
        hideFormat();
        o.onBlur();
      },
    });

  /** Counts `open` calls: only the latest one's pending chunk load may build the editor. */
  let opens = 0;

  /** The chunks `md` needs that `e`'s schema (or, without `e`, the loaded modules) lacks. */
  const missing = (md: string, e?: Editor) => [TABLES, ATTACHMENTS].filter((c) => c.has(md) && !(e ? e.schema.nodes[c.node] : c.loaded()));

  /** Builds the editor and runs the work that waited for it. */
  function make(content: string | JSONContent) {
    const e = (editor = build(content));
    for (const f of queue.splice(0)) f(e);
  }

  /** Runs `f` with the editor now, or once it is built. */
  function later(f: (e: Editor) => void) {
    if (editor) f(editor);
    else if (!destroyed) queue.push(f);
  }

  /** Creates the editor on `md`, or shows it read-only until the chunks it needs have loaded. */
  function open(md: string) {
    // A previous open may still be waiting for a chunk (another task's text read-only): it is
    // superseded, its text must neither stay on screen nor answer `getMarkdown`, and its pending load
    // must not build an editor (the token below).
    const token = ++opens;
    waiting = null;
    el.querySelector(":scope > .md-waiting")?.remove();
    const need = missing(md);
    if (need.length === 0) {
      make(md);
      if (wantsFocus) editor!.view.focus();
      wantsFocus = false;
      return;
    }
    waiting = md;
    const text = document.createElement("div");
    text.className = "md-waiting";
    text.textContent = md;
    el.replaceChildren(text);
    // A failed load keeps the text read-only; the next `setMarkdown` (or open) tries again.
    void Promise.all(need.map((c) => c.load())).then(() => {
      if (destroyed || token !== opens) return;
      waiting = null;
      text.remove();
      make(md);
      // Focus synchronously: TipTap's `commands.focus()` defers `view.focus()` to rAF, dropping keys typed before the next frame.
      if (wantsFocus) editor!.view.focus();
      wantsFocus = false;
    }, () => {});
  }

  /** Gives the editor the chunk's schema (rebuilt with it: document, caret and focus kept), then runs `then`. */
  function upgrade(c: Chunk, then: (e: Editor) => void) {
    void c.load().then(
      () =>
        later((old) => {
          if (old.schema.nodes[c.node]) return then(old);
          const { from, to } = old.state.selection;
          const focused = old.view.hasFocus();
          const doc = old.getJSON();
          old.destroy();
          const e = (editor = build(doc));
          e.commands.setTextSelection({ from, to });
          // Focus synchronously: `old.destroy()` dropped focus to `body`, and `commands.focus()` defers to rAF.
          if (focused) e.view.focus();
          then(e);
        }),
      () => {},
    );
  }

  const pick = (kind: "image" | "file" | "voice") => void (port && editable && upgrade(ATTACHMENTS, (e) => loadedAttachments()!.attach(e, port, kind)));

  open(o.markdown);

  return {
    // Empty paragraphs at the document's ends (the one kept after a final table, `tables.ts`) are
    // not written: they would only add blank lines.
    getMarkdown: () => waiting ?? (editor?.getMarkdown() ?? "").replace(/^\n+|\n+$/g, ""),
    setMarkdown(md) {
      dirty = false;
      hideFormat();
      if (editor && missing(md, editor).length === 0) {
        editor
          .chain()
          .setMeta("addToHistory", false)
          .setContent(md, { contentType: "markdown", emitUpdate: false })
          .run();
        // A fresh state with the same document and plugins: every plugin, the history among them,
        // starts over (the old steps are dead after a full replacement anyway, but a `⌘Z` that pops
        // one would do nothing visible, or fall through to the browser's own undo).
        const s = editor.state;
        editor.view.updateState(EditorState.create({ schema: s.schema, doc: s.doc, plugins: s.plugins }));
        return;
      }
      // A table or a reference the editor has no schema for: a new editor (a fresh history too) with the chunk.
      if (editor) wantsFocus = editor.view.hasFocus();
      editor?.destroy();
      editor = undefined;
      open(md);
    },
    focus() {
      if (!editor) wantsFocus = true;
      else if (!editor.view.hasFocus()) {
        // Synchronously: TipTap's `commands.focus()` focuses in the next frame (Chromium), and keys typed before it are lost.
        editor.view.focus();
        editor.commands.scrollIntoView();
      }
    },
    hasFocus: () => editor?.view.hasFocus() ?? false,
    destroy() {
      destroyed = true;
      hideFormat();
      editor?.destroy();
    },
    get dirty() {
      return dirty;
    },
    attach(files, at) {
      if (port && editable) upgrade(ATTACHMENTS, (e) => void loadedAttachments()!.insertFiles(e, port, files, at));
    },
    pick,
    setEditable(on) {
      if (on === editable) return;
      editable = on;
      if (!on) hideFormat();
      // No update: nothing in the document changed (an update would mark it dirty and save it).
      editor?.setEditable(on, false);
    },
  };
}
