import { chapters } from "./chapters";
import { clean } from "./clean";
import { packedFb2 } from "./format";
import { decode } from "./letters";
import { Pictures } from "./pictures";
import { BookError, type TextBook, type TocItem } from "./types";
import { openZip } from "./zip";

// FictionBook 2: one XML file with the text, the notes and the pictures in it.

const XLINK = "http://www.w3.org/1999/xlink";
/** A part of a book this long is cut at its chapters: what is laid out at once is a chapter, not a volume. */
const LONG = 30_000;

const children = (of: Element, name: string): Element[] => [...of.children].filter(({ localName }) => localName === name);
const child = (of: Element | undefined, name: string): Element | undefined => of && children(of, name)[0];
const words = (element: Element | undefined): string => element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
/** A title is lines; in the contents they are one. */
const titleOf = (section: Element): string => {
  const title = child(section, "title");
  return title ? children(title, "p").map(words).filter(Boolean).join(". ") || words(title) : "";
};

/** FB2's own elements as HTML's. The rest are called the same. */
const AS: Record<string, [name: string, type?: string]> = {
  emphasis: ["em"],
  strikethrough: ["s"],
  style: ["span"],
  subtitle: ["h4"],
  epigraph: ["blockquote", "epigraph"],
  cite: ["blockquote"],
  annotation: ["blockquote"],
  poem: ["div", "poem"],
  stanza: ["div", "stanza"],
  v: ["p", "verse"],
  date: ["p", "date"],
  "text-author": ["p", "author"],
  "empty-line": ["p", "gap"],
  section: ["section"],
};

interface Piece {
  /** What of a section it has: all, or only what stands before its own sections. */
  nodes: Element[];
  depth: number;
  size: number;
}

export async function openFb2(file: Blob): Promise<TextBook> {
  const doc = new DOMParser().parseFromString(await textOf(file), "application/xml");
  const book = doc.documentElement;
  // A parser's complaint stands beside what it could read; without a body there is nothing.
  const bodies = book.localName === "FictionBook" ? children(book, "body") : [];
  const main = bodies.filter((body) => !isNotes(body));
  if (!main.length) throw new BookError("damaged");

  const info = child(child(book, "description"), "title-info");
  const binaries = new Map(children(book, "binary").map((binary) => [binary.getAttribute("id") ?? "", binary]));
  const blobOf = (id: string): Blob | null => {
    const binary = binaries.get(id);
    return binary ? unpack(binary.textContent ?? "", binary.getAttribute("content-type") ?? "image/jpeg") : null;
  };
  const pictures = new Pictures((id) => Promise.resolve(blobOf(id)));
  const nameOf = (image: Element): string => (image.getAttributeNS(XLINK, "href") ?? image.getAttribute("href") ?? "").replace(/^#/, "");

  const pieces: Piece[] = [];
  const toc: TocItem[] = [];
  const places = new Map<string, number>();
  const put = (nodes: Element[], depth: number, title: string, level: number): number | undefined => {
    const size = nodes.reduce((sum, node) => sum + (node.textContent?.length ?? 0), 0);
    if (!size && !nodes.some((node) => node.localName === "image" || node.getElementsByTagNameNS("*", "image").length)) return undefined;
    const s = pieces.push({ nodes, depth, size: Math.max(1, size) }) - 1;
    if (title) toc.push({ title, depth: level, s });
    for (const node of nodes) for (const one of [node, ...node.querySelectorAll("[id]")]) if (one.id) places.set(one.id, s);
    return s;
  };
  /** The parts of a section inside a piece have their lines in the contents too. */
  const inner = (section: Element, level: number, s: number) => {
    for (const part of children(section, "section")) {
      const title = titleOf(part);
      if (title) {
        if (!part.id) part.id = `tp-${toc.length}`;
        places.set(part.id, s);
        toc.push({ title, depth: level, s, id: part.id });
      }
      inner(part, level + (title ? 1 : 0), s);
    }
  };
  const take = (section: Element, level: number) => {
    const parts = children(section, "section");
    const title = titleOf(section);
    if (parts.length && (section.localName === "body" || (section.textContent?.length ?? 0) > LONG)) {
      put([...section.children].filter(({ localName }) => localName !== "section"), level, title, level);
      for (const part of parts) take(part, level + (title && section.localName !== "body" ? 1 : 0));
      return;
    }
    const s = put([section], level, title, level);
    if (s !== undefined) inner(section, level + (title ? 1 : 0), s);
  };
  const cover = child(child(info, "coverpage"), "image");
  for (const body of main) take(body, 0);
  if (!pieces.length) throw new BookError("damaged");

  const shown = (nodes: Iterable<Node>, depth: number): HTMLElement => {
    const html = document.implementation.createHTMLDocument("");
    for (const node of nodes) html.body.append(translate(node, html, depth, nameOf));
    return clean(html.body.childNodes, { image: (id) => (binaries.has(id) ? id : null) });
  };
  const load = chapters(async (s) => {
    const { nodes, depth } = pieces[s]!;
    const root = shown(nodes, depth);
    await pictures.fill(root);
    return root;
  });
  const notes = new Map(bodies.filter(isNotes).flatMap((body) => [...body.querySelectorAll("[id]")].map((one) => [one.id, one] as const)));
  const authors = info ? children(info, "author").map((author) => ["first-name", "middle-name", "last-name"].map((part) => words(child(author, part))).filter(Boolean).join(" ") || words(child(author, "nickname"))) : [];

  return {
    kind: "text",
    title: words(child(info, "book-title")),
    author: authors.filter(Boolean).slice(0, 3).join(", "),
    lang: words(child(info, "lang")),
    weights: pieces.map(({ size }) => size),
    toc,
    css: "",
    load,
    follow(href) {
      const id = href.replace(/^#/, "");
      const s = places.get(id);
      return s === undefined ? null : { s, id };
    },
    async note(href) {
      const section = notes.get(href.replace(/^#/, ""));
      if (!section) return null;
      // Its title is the number that was pressed.
      const note = shown(
        [...section.childNodes].filter((node) => !(node instanceof Element && node.localName === "title")),
        3,
      );
      await pictures.fill(note);
      return note;
    },
    cover: () => Promise.resolve(cover ? blobOf(nameOf(cover)) : null),
    close: () => pictures.close(),
  };
}

const isNotes = (body: Element): boolean => /^(notes|comments|footnotes)$/i.test(body.getAttribute("name") ?? "");

async function textOf(file: Blob): Promise<string> {
  const start = new TextDecoder("latin1").decode(await file.slice(0, 4).arrayBuffer());
  if (start !== "PK\x03\x04") return decode(new Uint8Array(await file.arrayBuffer()));
  const zip = await openZip(file);
  const name = packedFb2(zip.names);
  if (!name) throw new BookError("unknown");
  return decode(await zip.bytes(name));
}

/** A piece of the book in HTML's words, for `clean` to build from. */
function translate(node: Node, html: Document, depth: number, nameOf: (image: Element) => string): Node {
  if (!(node instanceof Element)) return html.createTextNode(node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE ? (node.nodeValue ?? "") : "");
  const isTitle = node.localName === "title";
  const [name, type] = isTitle ? [`h${Math.min(6, depth + 2)}`] : node.localName === "image" ? ["img"] : (AS[node.localName] ?? [node.localName]);
  const element = html.createElement(/^[a-z][\w-]*$/i.test(name) ? name : "span");
  if (node.id) element.id = node.id;
  if (type) element.className = type;
  if (name === "img") element.setAttribute("src", nameOf(node));
  if (name === "a") {
    element.setAttribute("href", node.getAttributeNS(XLINK, "href") ?? node.getAttribute("href") ?? "");
    if (node.getAttribute("type") === "note") element.setAttribute("epub:type", "noteref");
  }
  for (const name of ["colspan", "rowspan"]) if (node.hasAttribute(name)) element.setAttribute(name, node.getAttribute(name)!);
  const inside = node.localName === "section" ? depth + 1 : depth;
  const nodes = [...node.childNodes];
  // The lines of a title are paragraphs there; here they are lines of one heading.
  if (isTitle) {
    const lines = children(node, "p");
    lines.forEach((line, i) => {
      if (i) element.append(html.createElement("br"));
      for (const one of line.childNodes) element.append(translate(one, html, inside, nameOf));
    });
  } else for (const one of nodes) element.append(translate(one, html, inside, nameOf));
  return element;
}

function unpack(base64: string, type: string): Blob | null {
  if (!/^image\/[\w.+-]+$/.test(type)) return null;
  try {
    const letters = atob(base64.replace(/\s+/g, ""));
    return new Blob([Uint8Array.from(letters, (letter) => letter.charCodeAt(0))], { type });
  } catch {
    return null;
  }
}
