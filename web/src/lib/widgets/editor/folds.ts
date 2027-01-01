import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { t as tr } from "../../core/i18n";
import { foldKeys, hiddenBlocks } from "../../model/heading-folds";

// Folded headings (owner 2026-11-24, `model/heading-folds.ts`): a top-level heading with something
// under it has a chevron in the gutter at its left (shown on hover, always while folded or on a touch
// screen); a press, or `Mod-.` with the caret in the heading, folds the blocks under it up to the next
// heading of its level or higher. A fold is a view of the document drawn by decorations: the document
// and its markdown never change. The plugin state is the positions of the folded headings, mapped
// through every edit; a heading that is deleted or turned into another block drops its fold. A caret
// that lands in a folded section (Enter at a folded heading's end, a Backspace that joins into it)
// unfolds what hides it, so no edit is ever made out of sight; folding the section with the caret in
// it moves the caret to the heading's end. A document loaded from outside (`setContent`, a new
// editor) takes its folds from the port, and every change of the folds or of a folded heading's name
// goes back to it.

/** Where the folds of the editor's document live (`HeadingFolds` of the open task). */
export interface FoldPort {
  read(): readonly string[];
  write(keys: readonly string[]): void;
}

type Folds = ReadonlySet<number>;
type Meta = { toggle: number } | { unfold: readonly number[] };

const foldsKey = new PluginKey<Folds>("headingFolds");

interface Top {
  pos: number;
  node: PMNode;
  /** The heading's level, 0 for any other block. */
  level: number;
}

function tops(doc: PMNode): Top[] {
  const out: Top[] = [];
  doc.forEach((node, pos) => out.push({ pos, node, level: node.type.name === "heading" ? (node.attrs.level as number) : 0 }));
  return out;
}

const headingsOf = (t: readonly Top[]) => t.filter((b) => b.level > 0);
const keysOf = (h: readonly Top[]) => foldKeys(h.map((b) => ({ level: b.level, text: b.node.textContent })));

function fromKeys(doc: PMNode, keys: readonly string[]): Folds {
  const h = headingsOf(tops(doc));
  const want = new Set(keys);
  const k = keysOf(h);
  return new Set(h.filter((_, i) => want.has(k[i]!)).map((b) => b.pos));
}

function toKeys(doc: PMNode, folds: Folds): string[] {
  const h = headingsOf(tops(doc));
  const k = keysOf(h);
  return h.flatMap((b, i) => (folds.has(b.pos) ? [k[i]!] : []));
}

/** The blocks hidden by `folds`, index-aligned with `t`. */
const hiddenOf = (t: readonly Top[], folds: Folds) =>
  hiddenBlocks(
    t.map((b) => b.level),
    t.map((b) => folds.has(b.pos)),
  );

/** The end of the section of heading `i`: the next heading of its level or higher, else the document's end. */
function sectionEnd(t: readonly Top[], i: number, size: number): number {
  for (let j = i + 1; j < t.length; j++) if (t[j]!.level > 0 && t[j]!.level <= t[i]!.level) return t[j]!.pos;
  return size;
}

/** The folded headings that hide block `idx`. */
function hiders(t: readonly Top[], folds: Folds, idx: number): number[] {
  const out: number[] = [];
  let min = t[idx]!.level || Infinity;
  for (let j = idx - 1; j >= 0; j--) {
    const l = t[j]!.level;
    if (l === 0) continue;
    if (l < min && folds.has(t[j]!.pos)) out.push(t[j]!.pos);
    min = Math.min(min, l);
  }
  return out;
}

/** Folds or unfolds the top-level heading at `pos`; a caret in the section it folds goes to the heading's end. */
function toggle(view: EditorView, pos: number) {
  const { state } = view;
  const t = tops(state.doc);
  const i = t.findIndex((b) => b.pos === pos);
  if (i < 0 || t[i]!.level === 0) return;
  const tr = state.tr.setMeta(foldsKey, { toggle: pos } satisfies Meta);
  const head = pos + t[i]!.node.nodeSize;
  const { from } = state.selection;
  if (!foldsKey.getState(state)!.has(pos) && from >= head && from < sectionEnd(t, i, state.doc.content.size)) {
    tr.setSelection(TextSelection.create(state.doc, head - 1));
  }
  view.dispatch(tr);
}

function chevron(folded: boolean) {
  return (view: EditorView, getPos: () => number | undefined) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fold-toggle";
    b.contentEditable = "false";
    b.tabIndex = -1;
    b.setAttribute("aria-label", folded ? tr("Expand section") : tr("Collapse section"));
    b.setAttribute("aria-expanded", String(!folded));
    // The chevron is drawn by the CSS (`.fold-toggle::after`), pointing down when open, right when folded.
    // The caret stays where it is: the press neither focuses the button nor moves the selection.
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      const p = getPos();
      if (p !== undefined) toggle(view, p - 1);
    });
    return b;
  };
}

function decorate(state: EditorState): DecorationSet {
  const folds = foldsKey.getState(state)!;
  const t = tops(state.doc);
  const hidden = hiddenOf(t, folds);
  const decos: Decoration[] = [];
  t.forEach((b, i) => {
    const end = b.pos + b.node.nodeSize;
    if (hidden[i]) decos.push(Decoration.node(b.pos, end, { class: "fold-hidden" }));
    if (b.level === 0) return;
    const folded = folds.has(b.pos);
    const next = t[i + 1];
    // Only a heading with something under it folds.
    if (!next || (next.level > 0 && next.level <= b.level)) return;
    if (folded) decos.push(Decoration.node(b.pos, end, { class: "is-folded" }));
    decos.push(
      Decoration.widget(b.pos + 1, chevron(folded), {
        side: -1,
        key: folded ? "fold-closed" : "fold-open",
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
  });
  return DecorationSet.create(state.doc, decos);
}

export interface HeadingFoldsOptions {
  port: FoldPort | null;
}

/** The folds of the editor's top-level headings; without a port they last while the editor does. */
export const HeadingFoldsExtension = Extension.create<HeadingFoldsOptions>({
  name: "headingFolds",

  addOptions() {
    return { port: null };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-.": ({ editor }) => {
        const { $head } = editor.state.selection;
        if ($head.depth !== 1 || $head.parent.type.name !== "heading") return false;
        toggle(editor.view, $head.before(1));
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const port = this.options.port;
    return [
      new Plugin<Folds>({
        key: foldsKey,
        state: {
          init: (_, state) => fromKeys(state.doc, port?.read() ?? []),
          apply(tr: Transaction, value: Folds, _old: EditorState, state: EditorState): Folds {
            // A document loaded from outside takes the stored folds.
            if (tr.getMeta("preventUpdate")) return fromKeys(state.doc, port?.read() ?? []);
            let next = value;
            if (tr.docChanged && value.size > 0) {
              const mapped = new Set<number>();
              for (const p of value) {
                const r = tr.mapping.mapResult(p);
                if (!r.deleted && state.doc.resolve(r.pos).depth === 0 && state.doc.nodeAt(r.pos)?.type.name === "heading") mapped.add(r.pos);
              }
              next = mapped;
            }
            const meta = tr.getMeta(foldsKey) as Meta | undefined;
            if (meta && "toggle" in meta) {
              const s = new Set(next);
              if (!s.delete(meta.toggle)) s.add(meta.toggle);
              next = s;
            } else if (meta) {
              const s = new Set(next);
              for (const p of meta.unfold) s.delete(p);
              next = s;
            }
            return next;
          },
        },
        appendTransaction(trs, _old, state) {
          const folds = foldsKey.getState(state)!;
          if (folds.size === 0 || trs.some((tr) => tr.getMeta("preventUpdate") || tr.getMeta(foldsKey))) return null;
          if (!trs.some((tr) => tr.docChanged || tr.selectionSet)) return null;
          const { $head } = state.selection;
          if ($head.depth === 0) return null;
          const t = tops(state.doc);
          const idx = $head.index(0);
          if (!hiddenOf(t, folds)[idx]) return null;
          return state.tr.setMeta(foldsKey, { unfold: hiders(t, folds, idx) } satisfies Meta);
        },
        view(view) {
          let last = toKeys(view.state.doc, foldsKey.getState(view.state)!).join("\n");
          return {
            update(v, prev) {
              const now = foldsKey.getState(v.state)!;
              if (now === foldsKey.getState(prev) && (now.size === 0 || v.state.doc === prev.doc)) return;
              const keys = toKeys(v.state.doc, now);
              const s = keys.join("\n");
              if (s === last) return;
              last = s;
              port?.write(keys);
            },
          };
        },
        props: { decorations: decorate },
      }),
    ];
  },
});
