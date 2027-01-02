// The text of a piece of the page as one line of characters, and the way from a character to its place and back. A
// place in a book is counted in these (`Spot.o`), so what is counted must not change: every text node, in their order.

export class TextIndex {
  readonly nodes: Text[] = [];
  readonly starts: number[] = [];
  readonly length: number;

  constructor(readonly root: Node) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let at = 0;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (!node.data) continue;
      this.nodes.push(node);
      this.starts.push(at);
      at += node.data.length;
    }
    this.length = at;
  }

  get text(): string {
    return this.nodes.map(({ data }) => data).join("");
  }

  /** The node with the character `offset`, and its place there; null in an empty piece. */
  point(offset: number): { node: Text; at: number } | null {
    if (!this.nodes.length) return null;
    let [low, high] = [0, this.nodes.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    const node = this.nodes[low]!;
    return { node, at: Math.min(node.data.length, Math.max(0, offset - this.starts[low]!)) };
  }

  range(from: number, to: number): Range | null {
    const [start, end] = [this.point(from), this.point(Math.max(from, to - 1))];
    if (!start || !end) return null;
    const range = document.createRange();
    range.setStart(start.node, start.at);
    range.setEnd(end.node, Math.min(end.node.data.length, end.at + (to > from ? 1 : 0)));
    return range;
  }

  /** How many characters stand before a point of the page, which may be between elements. */
  offset(container: Node, at: number): number {
    const known = container.nodeType === Node.TEXT_NODE ? this.nodes.indexOf(container as Text) : -1;
    if (known >= 0) return this.starts[known]! + at;
    const before = document.createRange();
    before.setStart(this.root, 0);
    before.setEnd(container, at);
    return before.toString().length;
  }
}

/** Elements whose end is an end of speech: what stands in two of them is never one word or one sentence. */
const BLOCKS = "p,div,h1,h2,h3,h4,h5,h6,li,dt,dd,td,th,blockquote,pre,figcaption,caption,section,aside,header,footer";

/**
 * The text as it is read: blocks are apart, a line's pieces are not. `origin(i)` is the index's offset of the i-th character. In a PDF
 * (`lines`) every piece is a line or a part of one.
 */
export function readable(index: TextIndex, lines = false): { text: string; origin(i: number): number; from(offset: number): string } {
  const parts: string[] = [];
  const at: number[] = [];
  let length = 0;
  let last: Element | null = null;
  index.nodes.forEach((node, i) => {
    const block: Element | null = lines ? node.parentElement : (node.parentElement?.closest(BLOCKS) ?? null);
    const isApart = i > 0 && (block !== last || node.previousSibling?.nodeName === "BR");
    last = block;
    const gap = isApart ? (lines ? " " : "\n") : "";
    at.push(length + gap.length);
    parts.push(gap + node.data);
    length += gap.length + node.data.length;
  });
  const text = parts.join("");
  return {
    text,
    /** What is read from a character on. */
    from(offset) {
      const point = index.point(offset);
      return point ? text.slice(at[index.nodes.indexOf(point.node)]! + point.at) : "";
    },
    origin(i) {
      let [low, high] = [0, at.length - 1];
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (at[middle]! <= i) low = middle;
        else high = middle - 1;
      }
      return at.length ? index.starts[low]! + Math.max(0, i - at[low]!) : 0;
    },
  };
}
