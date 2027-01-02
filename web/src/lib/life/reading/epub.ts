import { keptCss, keptDeclarations } from "./book-css";
import { chapters } from "./chapters";
import { clean } from "./clean";
import { decode } from "./letters";
import { Pictures, pictureType } from "./pictures";
import { BookError, type TextBook, type TocItem } from "./types";
import { openZip, type Zip } from "./zip";

// EPUB 2 and 3: the package, its spine, its contents (`nav` or `ncx`).

const XHTML = /^(application\/xhtml\+xml|text\/html|application\/xml|text\/xml)$/;

/** A path inside the file, from the directory of `base`. */
export function within(base: string, href: string): string {
  const path = href.replace(/[?#].*$/, "");
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // a lone % is part of the name
  }
  const parts = decoded.startsWith("/") ? [] : base.split("/").slice(0, -1);
  for (const part of decoded.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}
const idOf = (href: string): string | undefined => {
  const [, id] = /#(.+)$/.exec(href) ?? [];
  try {
    return id && decodeURIComponent(id);
  } catch {
    return id;
  }
};

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new BookError("damaged");
  return doc;
}
const all = (from: ParentNode, name: string): Element[] => [...from.querySelectorAll("*")].filter((element) => element.localName === name);
const first = (from: ParentNode, name: string): Element | undefined => all(from, name)[0];
const words = (element: Element | undefined): string => element?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** A chapter is XHTML, or is called so. */
function page(text: string): Document {
  const strict = new DOMParser().parseFromString(text, "application/xhtml+xml");
  if (!strict.querySelector("parsererror")) return strict;
  // In HTML `<a id="x"/>` would stay open to the end of the chapter.
  return new DOMParser().parseFromString(text.replace(/<(a|b|i|p|em|div|span|strong|title|script|style|h[1-6])\b([^<>]*)\/>/gi, "<$1$2></$1>"), "text/html");
}

interface Item {
  path: string;
  type: string;
  properties: string;
}

export async function openEpub(file: Blob): Promise<TextBook> {
  const zip = await openZip(file);
  const text = async (path: string) => decode(await zip.bytes(path));
  const container = xml(await text("META-INF/container.xml"));
  const opf = first(container, "rootfile")?.getAttribute("full-path") ?? "";
  const pack = xml(await text(opf));
  const items = new Map<string, Item>();
  for (const item of all(pack, "item")) {
    const [id, href] = [item.getAttribute("id"), item.getAttribute("href")];
    if (id && href) items.set(id, { path: within(opf, href), type: item.getAttribute("media-type") ?? "", properties: item.getAttribute("properties") ?? "" });
  }
  const spineOf = first(pack, "spine");
  const spine = all(spineOf ?? pack, "itemref").flatMap((ref) => items.get(ref.getAttribute("idref") ?? "") ?? []).filter(({ path, type }) => XHTML.test(type) && zip.has(path));
  if (!spine.length) throw new BookError("damaged");
  await refuseProtected(zip, text, spine.map(({ path }) => path));

  const sectionOf = new Map(spine.map(({ path }, s) => [path, s]));
  const pictures = new Pictures(async (path) => new Blob([await zip.bytes(path)], { type: pictureType(path) }));
  const probe = document.createElement("i");
  const style = (own: string): string => {
    if (!own) return "";
    probe.style.cssText = own;
    return keptDeclarations(probe.style);
  };
  const bodyOf = async (s: number): Promise<Element> => {
    const doc = page(await text(spine[s]!.path));
    const body = first(doc, "body");
    if (!body) throw new BookError("damaged");
    return body;
  };
  const make = async (s: number): Promise<HTMLElement> => {
    const body = await bodyOf(s);
    const image = (src: string) => {
      const path = within(spine[s]!.path, src);
      return zip.has(path) && pictureType(path) ? path : null;
    };
    const root = clean(body.childNodes, { image, style });
    const id = body.getAttribute("id");
    if (id) root.dataset.id = id;
    await pictures.fill(root);
    return root;
  };
  const load = chapters(make);

  const follow = (href: string, s: number) => {
    const path = href.startsWith("#") ? spine[s]!.path : within(spine[s]!.path, href);
    const [at, id] = [sectionOf.get(path), idOf(href)];
    return at === undefined ? null : { s: at, ...(id !== undefined && { id }) };
  };
  const creators = all(pack, "creator").map(words).filter(Boolean);
  const sheets = [...items.values()].filter(({ type, path }) => type === "text/css" && zip.has(path));
  const css = (await Promise.all(sheets.map(({ path }) => text(path).then(keptCss, () => "")))).join("\n");
  const coverPath = coverOf(pack, items);

  return {
    kind: "text",
    title: words(first(pack, "title")),
    author: [...new Set(creators)].slice(0, 3).join(", "),
    lang: words(first(pack, "language")),
    weights: spine.map(({ path }) => Math.max(1, zip.size(path))),
    toc: await contents(items, spineOf?.getAttribute("toc") ?? "", text, sectionOf).catch(() => []),
    css,
    load,
    follow,
    async note(href, s) {
      const to = follow(href, s);
      if (to?.id === undefined) return null;
      const { root } = await load(to.s);
      return noteIn(root, to.id);
    },
    async cover() {
      if (coverPath && zip.has(coverPath) && pictureType(coverPath)) return new Blob([await zip.bytes(coverPath)], { type: pictureType(coverPath) });
      // A cover that is only a page: the first picture on it.
      const body = await bodyOf(0);
      const src = [...body.querySelectorAll("*")].map((one) => (one.localName === "img" ? one.getAttribute("src") : one.localName === "image" ? (one.getAttribute("href") ?? one.getAttributeNS("http://www.w3.org/1999/xlink", "href")) : null)).find(Boolean);
      const path = src && within(spine[0]!.path, src);
      return path && zip.has(path) && pictureType(path) ? new Blob([await zip.bytes(path)], { type: pictureType(path) }) : null;
    },
    close: () => pictures.close(),
  };
}

/** Fonts are often scrambled, and we do not use them; a scrambled chapter is a book somebody has locked. */
async function refuseProtected(zip: Zip, text: (path: string) => Promise<string>, spine: string[]): Promise<void> {
  if (!zip.has("META-INF/encryption.xml")) return;
  const locked = all(xml(await text("META-INF/encryption.xml")), "CipherReference").map((one) => within("", one.getAttribute("URI") ?? ""));
  if (locked.some((path) => spine.includes(path))) throw new BookError("protected");
}

function coverOf(pack: Document, items: Map<string, Item>): string | undefined {
  const named = [...items.values()].find(({ properties }) => properties.split(/\s+/).includes("cover-image"));
  if (named) return named.path;
  const id = all(pack, "meta").find((meta) => meta.getAttribute("name") === "cover")?.getAttribute("content") ?? "";
  return items.get(id)?.path ?? [...items].find(([key, { type }]) => /cover/i.test(key) && type.startsWith("image/"))?.[1].path;
}

async function contents(items: Map<string, Item>, ncxId: string, text: (path: string) => Promise<string>, sectionOf: Map<string, number>): Promise<TocItem[]> {
  const out: TocItem[] = [];
  const add = (base: string, title: string, href: string, depth: number) => {
    const s = sectionOf.get(within(base, href));
    const id = idOf(href);
    if (title && s !== undefined) out.push({ title, depth, s, ...(id !== undefined && { id }) });
  };
  const nav = [...items.values()].find(({ properties }) => properties.split(/\s+/).includes("nav"));
  if (nav) {
    const doc = page(await text(nav.path));
    const navs = all(doc, "nav");
    const list = navs.find((one) => /\btoc\b/.test(one.getAttributeNS("http://www.idpf.org/2007/ops", "type") ?? one.getAttribute("epub:type") ?? "")) ?? navs[0];
    const walk = (ol: Element, depth: number) => {
      for (const li of ol.children) {
        const link = [...li.children].find(({ localName }) => localName === "a");
        if (link) add(nav.path, words(link), link.getAttribute("href") ?? "", depth);
        for (const inner of li.children) if (inner.localName === "ol") walk(inner, depth + (link ? 1 : 0));
      }
    };
    for (const child of list?.children ?? []) if (child.localName === "ol") walk(child, 0);
    if (out.length) return out;
  }
  const ncx = items.get(ncxId) ?? [...items.values()].find(({ type }) => type === "application/x-dtbncx+xml");
  if (!ncx) return out;
  const walk = (point: Element, depth: number) => {
    for (const child of point.children) {
      if (child.localName !== "navPoint") continue;
      const label = [...child.children].find(({ localName }) => localName === "navLabel");
      const content = [...child.children].find(({ localName }) => localName === "content");
      add(ncx.path, words(label), content?.getAttribute("src") ?? "", depth);
      walk(child, depth + 1);
    }
  };
  const map = first(xml(await text(ncx.path)), "navMap");
  if (map) walk(map, 0);
  return out;
}

/** A longer one is a part of the book that somebody links to. */
const LONGEST_NOTE = 2_500;
const NOTE = /\b(footnote|endnote|rearnote|note|doc-footnote|doc-endnote)\b/;

/** The note behind an id: what is marked as one, else the small block the id stands in. */
export function noteIn(root: HTMLElement, id: string): HTMLElement | null {
  const at = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
  if (!at) return null;
  const marked = at.closest<HTMLElement>("[data-type]");
  const block = marked && NOTE.test(marked.dataset.type!) ? marked : at.closest<HTMLElement>("li,dd,aside,p,div,blockquote");
  // The id of a whole chapter, or of a heading, is a place to go to.
  if (!block || block === root || /^H\d$/.test(at.tagName) || block.querySelector("h1,h2,h3")) return null;
  const length = block.textContent?.trim().length ?? 0;
  return length > 0 && length <= LONGEST_NOTE ? (block.cloneNode(true) as HTMLElement) : null;
}
