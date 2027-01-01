import { Extension, type Editor, type NodeViewRendererProps, type Range } from "@tiptap/core";
import { t as tr } from "../../core/i18n";
import { TableView } from "@tiptap/extension-table";
import type { Node as PMNode, NodeType } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { addColumn, addRow, CellSelection, findTable, removeColumn, removeRow, selectedRect, TableMap, type TableRect } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

// The visible table controls (the table-controls amendments of spec M2c §6.5, 2026-11-18 and
// 2026-11-19), part of the lazy table chunk (`tables.ts`): the row and column grips with their menu,
// and the "+" strips at the table's right and bottom edges. All in DOM of their own (the chunk holds
// no Svelte); the styles live in `MarkdownEditor.svelte` (extracted CSS, outside the JS budgets).
// Every action is one transaction: one step of the field's own undo history.

// The strips' "+" is Feather's (https://feathericons.com, MIT), the inner markup copied verbatim; the
// grips' dots are Feather's `more-horizontal` / `more-vertical` filled (its 1 px rings vanish at 14 px).
// Not in `ui/icons.ts`: that map ships in the app shell, whose budget is spent; these load only with a table.
const PLUS =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';
const dots = (axis: Axis) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">${[5, 12, 19]
    .map((v) => (axis === "col" ? `<circle cx="${v}" cy="12" r="2"></circle>` : `<circle cx="12" cy="${v}" r="2"></circle>`))
    .join("")}</svg>`;

/** A row or a column. */
export type Axis = "row" | "col";

/** A cell of a table: the table's document position, the cell's row and column. */
export interface Cell {
  pos: number;
  row: number;
  col: number;
}

/** What a grip's menu does to the cell's row / column: add one before / after it, delete it, or delete the table. */
export type Op = "before" | "after" | "delete" | "table";

/** The menus, by grip; `null` is a separator. The labels are the `/` items' (`TABLE_BLOCKS`). */
const MENUS: Record<Axis, readonly ([Op, string] | null)[]> = {
  row: [["before", tr("Add row above")], ["after", tr("Add row below")], ["delete", tr("Delete row")], null, ["table", tr("Delete table")]],
  col: [["before", tr("Add column left")], ["after", tr("Add column right")], ["delete", tr("Delete column")], null, ["table", tr("Delete table")]],
};

/** The rect of the whole table at `pos` in `tr`'s document, else null. */
function tableRect(tr: Transaction, pos: number): TableRect | null {
  const table = tr.doc.nodeAt(pos);
  if (table?.type.name !== "table") return null;
  const map = TableMap.get(table);
  return { map, tableStart: pos + 1, table, left: 0, top: 0, right: map.width, bottom: map.height };
}

/** Gives every cell of row `index` of the table at `pos` the type `type` (header ⇄ body cell; sizes do not change). */
function setRowType(tr: Transaction, pos: number, index: number, type: NodeType) {
  const table = tr.doc.nodeAt(pos)!;
  let at = pos + 2;
  for (let i = 0; i < index; i++) at += table.child(i).nodeSize;
  table.child(index).forEach((cell, offset) => {
    if (cell.type !== type) tr.setNodeMarkup(at + offset, type, cell.attrs);
  });
}

/** The caret into the cell at (row, column) of the table at `pos`, each clamped to the table. */
function caretInto(tr: Transaction, pos: number, row: number, col: number) {
  const map = TableMap.get(tr.doc.nodeAt(pos)!);
  const cell = pos + 1 + map.map[Math.min(row, map.height - 1) * map.width + Math.min(col, map.width - 1)]!;
  tr.setSelection(TextSelection.near(tr.doc.resolve(cell + 1))).scrollIntoView();
}

/**
 * One action on the row / column of `at` (the grips' menus, the `/` items after removing the typed
 * `range`, the edge strips), one transaction. `at`'s row and column are clamped to the table. An added
 * row / column takes the caret (the new row's cell in the same column, the new column's cell in the
 * same row); a row added above the header row becomes the header row. Deleting the header row
 * promotes the next row; deleting the only row / column deletes the table.
 */
export function editTable(editor: Editor, at: Cell, axis: Axis, op: Op, range?: Range): boolean {
  const chain = editor.chain().focus();
  return (range ? chain.deleteRange(range) : chain)
    .command(({ tr }) => {
      const rect = tableRect(tr, at.pos);
      if (!rect) return false;
      const { header, cell } = { header: tr.doc.type.schema.nodes.tableHeader!, cell: tr.doc.type.schema.nodes.tableCell! };
      const headed = rect.table.firstChild?.firstChild?.type === header;
      const count = axis === "row" ? rect.map.height : rect.map.width;
      if (op === "table" || (op === "delete" && count === 1)) {
        tr.delete(at.pos, at.pos + rect.table.nodeSize).scrollIntoView();
        return true;
      }
      let row = Math.min(at.row, rect.map.height - 1);
      let col = Math.min(at.col, rect.map.width - 1);
      if (axis === "row" && op === "delete") {
        removeRow(tr, rect, row);
        if (row === 0 && headed) setRowType(tr, at.pos, 0, header);
      } else if (axis === "row") {
        if (op === "after") row++;
        addRow(tr, rect, row);
        if (row === 0 && headed) {
          setRowType(tr, at.pos, 0, header);
          setRowType(tr, at.pos, 1, cell);
        }
      } else if (op === "delete") {
        removeColumn(tr, rect, col);
      } else {
        if (op === "after") col++;
        addColumn(tr, rect, col);
      }
      caretInto(tr, at.pos, row, col);
      return true;
    })
    .run();
}

function button(label: string, html: string, className: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.setAttribute("aria-label", label);
  b.title = label;
  b.innerHTML = html;
  // The caret stays in the cell: a press never takes the focus from the field.
  b.addEventListener("mousedown", (e) => e.preventDefault());
  return b;
}

/** The axis of a row / column selected by its grip (`⌫` deletes it), else null; any other selection clears it. */
const gripKey = new PluginKey<Axis | null>("tableGrip");

/**
 * The grips of one cell: the cell under the mouse, else the caret's cell while the field (or a grip)
 * has the focus. The column grip sits on the table's top border over the cell's column, the row grip
 * on its left border at the cell's row, fixed over the field and held inside the visible part of the
 * table (while a menu is open, only its grip). A press selects the row / column and opens its menu (`role=menu`, a popover in the top layer,
 * so the compact description's scroll box does not clip it).
 */
class TableGrips {
  private readonly grips: Record<Axis, HTMLButtonElement>;
  private readonly menu = document.createElement("div");
  /** The cell under the mouse, the cell the grips are shown for, and the menu's cell while it is open. */
  private hovered: HTMLTableCellElement | null = null;
  private cell: HTMLTableCellElement | null = null;
  private open: { axis: Axis; at: Cell } | null = null;
  /** The pressed cell, the grips' cell while its row / column stays selected (a cell selection's ends are elsewhere). */
  private held: HTMLTableCellElement | null = null;
  private listening = false;

  constructor(
    private readonly editor: Editor,
    private readonly view: EditorView,
  ) {
    const make = (axis: Axis) => {
      const g = button(axis === "row" ? tr("Row actions") : tr("Column actions"), dots(axis), `table-grip table-grip-${axis}`);
      g.hidden = true;
      g.tabIndex = -1;
      g.setAttribute("aria-haspopup", "menu");
      g.setAttribute("aria-expanded", "false");
      g.addEventListener("click", () => this.press(axis));
      g.addEventListener("mouseleave", this.leave);
      return g;
    };
    this.grips = { row: make("row"), col: make("col") };
    const m = this.menu;
    m.className = "table-menu";
    m.setAttribute("role", "menu");
    m.popover = "auto";
    m.addEventListener("beforetoggle", (e) => {
      if ((e as ToggleEvent).newState === "closed") this.closed();
    });
    m.addEventListener("keydown", (e) => this.keydown(e));
    m.addEventListener("focusout", (e) => {
      if (!m.contains(e.relatedTarget as Node | null)) m.hidePopover();
    });
    view.dom.addEventListener("pointermove", this.move);
    view.dom.addEventListener("mouseleave", this.leave);
    view.dom.addEventListener("focusin", () => this.update());
    view.dom.addEventListener("focusout", () => queueMicrotask(() => this.update()));
  }

  private readonly move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const cell = (e.target as Element).closest?.<HTMLTableCellElement>("td, th") ?? null;
    if (cell === this.hovered) return;
    this.hovered = cell;
    this.update();
  };

  private readonly leave = (e: MouseEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && (this.view.dom.contains(to) || this.grips.row.contains(to) || this.grips.col.contains(to))) return;
    this.hovered = null;
    this.update();
  };

  /** The document cell of a cell element of this field, else null. */
  private cellAt(el: HTMLTableCellElement): Cell | null {
    const table = findTable(this.view.state.doc.resolve(this.view.posAtDOM(el, 0)));
    const row = (el.parentElement as HTMLTableRowElement | null)?.rowIndex ?? -1;
    return table && row >= 0 ? { pos: table.pos, row, col: el.cellIndex } : null;
  }

  private caretCell(): HTMLTableCellElement | null {
    const { view } = this;
    if (!gripKey.getState(view.state)) this.held = null;
    if (this.held?.isConnected) return this.held;
    if (!findTable(view.state.selection.$from)) return null;
    const { node } = view.domAtPos(view.state.selection.from);
    return (node instanceof Element ? node : node.parentElement)?.closest<HTMLTableCellElement>("td, th") ?? null;
  }

  update() {
    const { view } = this;
    if (view.isDestroyed) return;
    if (!this.open) {
      const hovered = this.hovered?.isConnected ? this.hovered : null;
      const focused = view.hasFocus() || this.grips.row.contains(document.activeElement);
      this.cell = view.editable ? (hovered ?? (focused ? this.caretCell() : null)) : null;
    }
    if (!this.cell) return this.hide();
    const host = view.dom.parentElement ?? document.body;
    if (!this.menu.isConnected) host.append(this.grips.col, this.grips.row, this.menu);
    if (!this.listening) {
      this.listening = true;
      // Any scroll (the field's, the table's sideways, the page's) moves the table.
      addEventListener("scroll", this.place, { capture: true, passive: true });
      addEventListener("resize", this.place, { passive: true });
    }
    this.place();
  }

  /**
   * The column grip at the cell's column centre on the table's top edge (or the top of what of the
   * table its scroller shows), the row grip at the cell's row centre on the table's left edge (or the
   * left of what of the table its wrapper shows); each hidden while that point is out of view.
   */
  private readonly place = () => {
    const cell = this.cell;
    const wrapper = cell?.closest("table")?.parentElement;
    if (!cell?.isConnected || !wrapper) return this.hide();
    const t = cell.closest("table")!.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    const w = wrapper.getBoundingClientRect();
    let top = w.top;
    let bottom = w.bottom;
    for (let p = wrapper.parentElement; p; p = p.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) {
        const s = p.getBoundingClientRect();
        top = Math.max(top, s.top);
        bottom = Math.min(bottom, s.bottom);
        break;
      }
    }
    const left = w.left;
    const right = w.left + wrapper.clientWidth;
    const set = (g: HTMLButtonElement, x: number, y: number, shown: boolean) => {
      g.hidden = !shown;
      g.style.left = `${Math.round(x)}px`;
      g.style.top = `${Math.round(y)}px`;
    };
    const colY = Math.max(t.top, top);
    const colX = c.left + c.width / 2;
    set(this.grips.col, colX, colY, colX >= left && colX <= right && colY < Math.min(c.bottom, bottom));
    const rowY = c.top + c.height / 2;
    set(this.grips.row, Math.max(t.left, left), rowY, rowY >= top && rowY <= bottom);
    // While a menu is open only its own grip shows.
    if (this.open) this.grips[this.open.axis === "row" ? "col" : "row"].hidden = true;
  };

  private hide() {
    this.grips.row.hidden = this.grips.col.hidden = true;
    if (!this.listening) return;
    this.listening = false;
    removeEventListener("scroll", this.place, { capture: true });
    removeEventListener("resize", this.place);
  }

  /** Selects the shown cell's row / column (marked as the grip's for `⌫`) and opens its menu. */
  private press(axis: Axis) {
    const at = this.cell && this.cellAt(this.cell);
    if (!at) return;
    const { state } = this.view;
    const table = state.doc.nodeAt(at.pos)!;
    const map = TableMap.get(table);
    const $cell = state.doc.resolve(at.pos + 1 + map.map[at.row * map.width + at.col]!);
    const selection = axis === "row" ? CellSelection.rowSelection($cell) : CellSelection.colSelection($cell);
    // Open first: the grips keep their cell through the selection's transaction.
    this.open = { axis, at };
    this.held = this.cell;
    this.view.dispatch(state.tr.setSelection(selection).setMeta(gripKey, axis));
    const grip = this.grips[axis];
    grip.setAttribute("aria-expanded", "true");
    const m = this.menu;
    m.replaceChildren();
    for (const entry of MENUS[axis]) {
      if (!entry) {
        m.append(Object.assign(document.createElement("div"), { className: "table-menu-sep", role: "separator" }));
        continue;
      }
      const [op, label] = entry;
      const item = document.createElement("button");
      item.type = "button";
      item.className = "table-menu-item";
      item.setAttribute("role", "menuitem");
      item.tabIndex = -1;
      item.textContent = label;
      if (op === "delete" || op === "table") item.dataset.danger = "";
      item.addEventListener("click", () => {
        m.hidePopover();
        editTable(this.editor, at, axis, op);
      });
      m.append(item);
    }
    m.showPopover();
    // Under the grip, its left edge at the grip's; flipped above where the viewport has no room, 8 px inside it.
    const g = grip.getBoundingClientRect();
    const r = m.getBoundingClientRect();
    let y = g.bottom + 4;
    if (y + r.height > innerHeight - 8 && g.top - 4 - r.height >= 8) y = g.top - 4 - r.height;
    m.style.left = `${Math.round(Math.max(8, Math.min(g.left, innerWidth - r.width - 8)))}px`;
    m.style.top = `${Math.round(y)}px`;
    m.querySelector<HTMLElement>("[role=menuitem]")!.focus({ preventScroll: true });
    addEventListener("scroll", this.close, { capture: true, passive: true });
  }

  private readonly close = () => this.menu.hidePopover();

  private closed() {
    removeEventListener("scroll", this.close, { capture: true });
    if (this.open) this.grips[this.open.axis].setAttribute("aria-expanded", "false");
    this.open = null;
    queueMicrotask(() => this.update());
  }

  private keydown(e: KeyboardEvent) {
    const items = [...this.menu.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const i = items.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === "ArrowDown") next = items[(i + 1) % items.length];
    else if (e.key === "ArrowUp") next = items[(i - 1 + items.length) % items.length];
    else if (e.key === "Home") next = items[0];
    else if (e.key === "End") next = items[items.length - 1];
    else if (e.key === "Escape") {
      // Back into the field, the row / column still selected; the task editor must not close on this `Esc`.
      e.preventDefault();
      e.stopPropagation();
      this.menu.hidePopover();
      this.view.focus();
      return;
    }
    if (!next) return;
    e.preventDefault();
    next.focus();
  }

  /** `⌫` / `Delete` on a row / column its grip selected: deletes it. */
  deleteSelected(): boolean {
    const { state } = this.view;
    const axis = gripKey.getState(state);
    if (!axis || !(state.selection instanceof CellSelection)) return false;
    const rect = selectedRect(state);
    const table = findTable(state.selection.$anchorCell);
    return !!table && editTable(this.editor, { pos: table.pos, row: rect.top, col: rect.left }, axis, "delete");
  }

  destroy() {
    this.hide();
    this.menu.hidePopover?.();
    this.grips.row.remove();
    this.grips.col.remove();
    this.menu.remove();
  }
}

/**
 * The grips' plugin (view, the grip-selection state, `⌫` / `Delete` on it) and the node decoration
 * that marks the caret's table (`is-active`: the edge strips stay shown on a touch screen). Above the
 * table extensions' priority: their `Backspace` would clear the selected cells first.
 */
export const TableControls = Extension.create({
  name: "tableControls",
  priority: 1000,
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin<Axis | null>({
        key: gripKey,
        state: {
          init: () => null,
          apply: (tr, value) => {
            const meta = tr.getMeta(gripKey) as Axis | undefined;
            if (meta) return meta;
            return tr.selectionSet || tr.docChanged ? null : value;
          },
        },
        view(view) {
          const grips = new TableGrips(editor, view);
          all.set(view, grips);
          return {
            update: () => grips.update(),
            destroy: () => {
              all.delete(view);
              grips.destroy();
            },
          };
        },
        props: {
          decorations(state) {
            const t = findTable(state.selection.$from);
            return t ? DecorationSet.create(state.doc, [Decoration.node(t.pos, t.pos + t.node.nodeSize, { class: "is-active" })]) : null;
          },
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    const del = () => all.get(this.editor.view)?.deleteSelected() ?? false;
    return { Backspace: del, Delete: del };
  },
});

const all = new WeakMap<EditorView, TableGrips>();

/** Adds a column after the last one / a row after the last one of the table at `pos` (the edge strips). */
export const addAtEnd = (editor: Editor, pos: number, axis: Axis) =>
  editTable(editor, { pos, row: axis === "row" ? Infinity : 0, col: axis === "col" ? Infinity : 0 }, axis, "after");

/**
 * TipTap's table view (a `.tableWrapper` that scrolls sideways) with the "+" strips: one at the right
 * edge adds a column at the end, one at the bottom edge a row at the end. They show on hover (and on a
 * touch screen while the caret is in the table, `is-active`); outside the editable content, so
 * ProseMirror neither reads their DOM (`ignoreMutation`) nor handles their events (`stopEvent`).
 */
export class GfmTableView extends TableView {
  private readonly strips: HTMLElement[] = [];

  constructor(node: PMNode, cellMinWidth: number, props: NodeViewRendererProps) {
    super(node, cellMinWidth, props.view, props.HTMLAttributes);
    if (!props.editor.isEditable) return;
    for (const axis of ["col", "row"] as const) {
      const b = button(axis === "col" ? tr("Add column") : tr("Add row"), PLUS, `table-add table-add-${axis}`);
      b.contentEditable = "false";
      b.tabIndex = -1;
      b.addEventListener("click", () => {
        const pos = props.getPos();
        if (typeof pos === "number") addAtEnd(props.editor, pos, axis);
      });
      this.dom.append(b);
      this.strips.push(b);
    }
  }

  stopEvent(e: Event): boolean {
    return this.strips.some((s) => s.contains(e.target as Node));
  }
}
