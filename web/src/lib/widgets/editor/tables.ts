import { Extension, type Editor, type JSONContent, type Range } from "@tiptap/core";
import { createTable, Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { findTable, selectedRect } from "@tiptap/pm/tables";
import { t, tk } from "../../core/i18n";
import type { Block } from "./slash";
import { editTable, GfmTableView, TableControls, type Axis, type Op } from "./table-controls";
import { tableMarkdown, type Align } from "./table-markdown";

// The lazy table chunk (`assets/tables-[hash].js`, the polish amendment of spec M2c §6.5): GFM pipe
// tables in the description. Loaded only through `tables-chunk.ts` — before a description that
// contains a table is parsed, or when "/table" is picked in an editor created without it — and
// preloaded when the page is idle after the editor chunk. The editor chunk holds no table code
// beyond that loader and the "Table" item of the `/` menu. The visible controls (row / column grips, edge "+"
// strips) are `table-controls.ts`, in this chunk too.

/**
 * A cell holds exactly one paragraph (GFM cells are inline: no lists, quotes or code blocks in a
 * cell), and merged cells do not exist (GFM cannot write them): a pasted `colspan` / `rowspan` reads
 * as 1 and ProseMirror's table repair fills the gaps.
 */
const gfmCell = {
  content: "paragraph",
  addAttributes(this: { parent?: () => Record<string, unknown> }) {
    return {
      ...this.parent?.(),
      colspan: { default: 1, parseHTML: () => 1 },
      rowspan: { default: 1, parseHTML: () => 1 },
    };
  },
};

/** The cell's inline content as markdown; a second paragraph (never made here) joins with a line break. */
function cellMd(cell: JSONContent, h: { renderChildren(n: JSONContent[]): string }): string {
  return (cell.content ?? []).map((p) => h.renderChildren(p.content ?? [])).join("\n");
}

/**
 * A GFM table: written by `tableMarkdown`; drawn by `GfmTableView` (with the edge "+" strips). Enter
 * in a cell moves to the cell below (`cellBelow`); an inserted table that ends its document (or list
 * item, or quote) gets an empty paragraph after it, somewhere to type on (an empty last paragraph is
 * not written, `getMarkdown`).
 */
const GfmTable = Table.extend({
  renderMarkdown: (node, h) =>
    tableMarkdown(
      (node.content ?? []).map((row) =>
        (row.content ?? []).map((cell) => ({ md: cellMd(cell, h), align: (cell.attrs?.align as Align | undefined) ?? null })),
      ),
    ),
  addNodeView() {
    const min = this.options.cellMinWidth;
    return (props) => new GfmTableView(props.node, min, props);
  },
  addCommands() {
    return {
      ...this.parent?.(),
      // TipTap's `insertTable`, plus the paragraph after it.
      insertTable:
        ({ rows = 3, cols = 3, withHeaderRow = true } = {}) =>
        ({ tr, dispatch, editor }) => {
          if (!dispatch) return true;
          const offset = tr.selection.from + 1;
          tr.replaceSelectionWith(createTable(editor.schema, rows, cols, withHeaderRow)).scrollIntoView();
          tr.setSelection(TextSelection.near(tr.doc.resolve(offset)));
          const table = findTable(tr.selection.$from);
          if (table) paragraphBeside(tr, table.pos, table.node.nodeSize, 1, "ensure");
          return true;
        },
    };
  },
  addKeyboardShortcuts() {
    return { ...this.parent?.(), Enter: () => cellBelow(this.editor) };
  },
});

/** The caret (an empty text selection) in a cell's paragraph: its table, row and column, else null. */
function caretCell(editor: Editor) {
  const { selection } = editor.state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  // Depths: … table (d - 2) › tableRow (d - 1) › cell (d) › paragraph (d + 1).
  const d = $from.depth - 1;
  if (d < 2 || !String($from.node(d).type.spec.tableRole).includes("cell")) return null;
  return { $from, d, table: $from.node(d - 2), tablePos: $from.before(d - 2), row: $from.index(d - 2), column: $from.index(d - 1) };
}

/**
 * A paragraph next to the table at `pos` of `size` (`dir` 1: after it, -1: before it):
 * - "ensure": an empty one is inserted when no block is there (the caret stays);
 * - "leave": the same, and the caret goes into it; false (nothing done) when a block is there;
 * - "exit": the caret goes into the empty paragraph there, or into a new one inserted.
 * False when the table's parent cannot hold a paragraph there.
 */
function paragraphBeside(tr: Transaction, pos: number, size: number, dir: 1 | -1, mode: "ensure" | "leave" | "exit"): boolean {
  const $table = tr.doc.resolve(pos);
  const parent = $table.parent;
  const index = $table.index() + (dir > 0 ? 1 : 0);
  const at = dir > 0 ? pos + size : pos;
  const neighbour = dir > 0 ? parent.maybeChild(index) : index > 0 ? parent.child(index - 1) : null;
  if (neighbour && mode !== "exit") return mode === "ensure";
  if (neighbour?.type.name === "paragraph" && neighbour.content.size === 0) {
    tr.setSelection(TextSelection.create(tr.doc, dir > 0 ? at + 1 : at - 1)).scrollIntoView();
    return true;
  }
  const paragraph = tr.doc.type.schema.nodes.paragraph!;
  if (!parent.canReplaceWith(index, index, paragraph)) return false;
  tr.insert(at, paragraph.create());
  if (mode !== "ensure") tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView();
  return true;
}

/**
 * Moves the caret to the same column one row down, adding a row after the last one — except in an
 * empty last body row, where Enter removes the row and leaves the table into the paragraph below (as
 * Enter in an empty list item leaves the list; the header row is never removed this way). Only for a
 * caret in a cell's paragraph (a cell selection keeps ProseMirror's own Enter). Tab in the last cell
 * still adds a row (TipTap's).
 */
function cellBelow(editor: Editor): boolean {
  const at = caretCell(editor);
  if (!at) return false;
  const { $from, d, table, tablePos, row: rowIndex, column } = at;
  const last = rowIndex === table.childCount - 1;
  const row = table.child(rowIndex);
  let empty = rowIndex > 0;
  row.forEach((cell) => (empty &&= (cell.firstChild?.childCount ?? 0) === 0));
  if (last && empty) {
    return editor.commands.command(({ tr }) => {
      const rowPos = $from.before(d - 1);
      tr.delete(rowPos, rowPos + row.nodeSize);
      return paragraphBeside(tr, tablePos, table.nodeSize - row.nodeSize, 1, "exit");
    });
  }
  if (last && !editor.commands.addRowAfter()) return true;
  const $now = editor.state.selection.$from;
  const grown = $now.node(d - 2);
  const below = grown.child(rowIndex + 1);
  // Inside the row below, past the cells before the column, then the end of the cell's paragraph.
  let pos = $now.start(d - 2) + 1;
  for (let i = 0; i <= rowIndex; i++) pos += grown.child(i).nodeSize;
  const target = Math.min(column, below.childCount - 1);
  for (let i = 0; i < target; i++) pos += below.child(i).nodeSize;
  return editor.commands.setTextSelection(pos + 2 + (below.child(target).firstChild?.content.size ?? 0));
}

/**
 * The caret leaves a table that ends (or starts) its document, list item or quote: ↓ in the last row
 * (on the cell's last line) or → at the very end of the last cell goes into a new empty paragraph
 * after it; ↑ in the first row (on the cell's first line) or ← at the very start of the first cell
 * into one before it. With a block there, ProseMirror's own movement goes into it.
 */
function leave(editor: Editor, key: "up" | "down" | "left" | "right"): boolean {
  const at = caretCell(editor);
  if (!at) return false;
  const { $from, table, tablePos, row, column } = at;
  const forward = key === "down" || key === "right";
  if (row !== (forward ? table.childCount - 1 : 0)) return false;
  if (key === "up" || key === "down") {
    if (!editor.view.endOfTextblock(key)) return false;
  } else {
    const edgeColumn = forward ? table.child(row).childCount - 1 : 0;
    if (column !== edgeColumn || $from.parentOffset !== (forward ? $from.parent.content.size : 0)) return false;
  }
  return editor.commands.command(({ tr }) => paragraphBeside(tr, tablePos, table.nodeSize, forward ? 1 : -1, "leave"));
}

/** The arrows out of a table; above the gap cursor's priority, which would take them (its thin line is easy to miss). */
const TableExit = Extension.create({
  name: "tableExit",
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      ArrowDown: () => leave(this.editor, "down"),
      ArrowRight: () => leave(this.editor, "right"),
      ArrowUp: () => leave(this.editor, "up"),
      ArrowLeft: () => leave(this.editor, "left"),
    };
  },
});

export const TABLE_EXTENSIONS = [
  GfmTable.configure({ cellMinWidth: 64 }),
  TableRow,
  TableHeader.extend(gfmCell),
  TableCell.extend(gfmCell),
  TableExit,
  TableControls,
];

/** A `/` item: the action on the caret's row / column, after removing the typed `/query` (one transaction, one undo step). */
const onCaret = (axis: Axis, op: Op) => (editor: Editor, range: Range) => {
  const table = findTable(editor.state.selection.$from);
  if (!table) return;
  const { top, left } = selectedRect(editor.state);
  editTable(editor, { pos: table.pos, row: top, col: left }, axis, op, range);
};

/**
 * The `/` menu inside a table (instead of the block types, which a cell cannot hold); the grips' menus
 * have the same actions (`editTable`, `table-controls.ts`).
 */
export const TABLE_BLOCKS: readonly Block[] = [
  { id: "row-above", label: t("Add row above"), keywords: tk("insert"), apply: onCaret("row", "before") },
  { id: "row-below", label: t("Add row below"), keywords: tk("insert"), apply: onCaret("row", "after") },
  { id: "col-left", label: t("Add column left"), keywords: tk("insert"), apply: onCaret("col", "before") },
  { id: "col-right", label: t("Add column right"), keywords: tk("insert"), apply: onCaret("col", "after") },
  { id: "row-delete", label: t("Delete row"), keywords: tk("remove"), apply: onCaret("row", "delete") },
  { id: "col-delete", label: t("Delete column"), keywords: tk("remove"), apply: onCaret("col", "delete") },
  { id: "table-delete", label: t("Delete table"), keywords: tk("remove"), apply: onCaret("row", "table") },
];
