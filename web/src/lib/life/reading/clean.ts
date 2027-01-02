// A book's markup is a stranger's (own books spec §2). Nothing of it reaches the page: it is read, and built anew from the
// elements and attributes below. What is not among them loses its tag and keeps its words, or goes with everything in it.

const KEPT = new Set(
  ("p div span h1 h2 h3 h4 h5 h6 em i b strong u s del ins sub sup small big code pre kbd samp tt blockquote q cite ul ol li dl dt dd table caption " +
    "thead tbody tfoot tr td th hr br img figure figcaption a abbr dfn mark ruby rt rp section article aside header footer main center").split(" "),
);
const GONE = new Set("script style head title meta link base iframe frame frameset object embed applet form input button select textarea noscript template audio video source track canvas map area dialog".split(" "));
/** An element that is not kept under its own name. */
const RENAMED: Record<string, string> = { center: "div", main: "div", tt: "code", big: "span", article: "section" };
const NUMBERS = new Set(["colspan", "rowspan", "start", "value"]);
/** Deeper than any book; a hostile one would end the stack. */
const DEEPEST = 120;

export interface Cleaning {
  /** What a picture's address names inside the file, or null. It is given to `data-src`; `pictures.ts` fetches it. */
  image(src: string): string | null;
  /** The book's own style attribute, filtered, or "". */
  style?(text: string): string;
}

/** The class names of a book are its own: with this before them they never meet one of the app. */
export const BOOK_CLASS = "b-";

/** Only these leave the app, and only on a click. */
const isOutside = (href: string): boolean => /^(https?|mailto):/i.test(href);

export function clean(from: Iterable<Node>, o: Cleaning, into: HTMLElement = document.createElement("div")): HTMLElement {
  for (const node of from) copy(node, into, o, 0);
  return into;
}

function copy(node: Node, into: HTMLElement, o: Cleaning, depth: number): void {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
    into.append(node.nodeValue ?? "");
    return;
  }
  if (!(node instanceof Element)) return;
  const name = node.localName.toLowerCase();
  if (GONE.has(name)) return;
  if (name === "svg") return picturesOf(node, into, o);
  if (depth > DEEPEST) return void into.append(node.textContent ?? "");
  const element = KEPT.has(name) ? document.createElement(RENAMED[name] ?? name) : undefined;
  if (element) {
    describe(node, element, o);
    if (name === "img") {
      const src = o.image(node.getAttribute("src") ?? "");
      if (src === null) return;
      element.dataset.src = src;
      element.setAttribute("alt", node.getAttribute("alt") ?? "");
    }
    into.append(element);
  }
  // A paragraph cannot hold another one, but the tree can: the parser is not asked.
  for (const child of node.childNodes) copy(child, element ?? into, o, depth + 1);
}

function describe(from: Element, to: HTMLElement, o: Cleaning): void {
  const id = from.getAttribute("id") ?? (from.localName === "a" ? from.getAttribute("name") : null);
  if (id) to.dataset.id = id;
  const classes = (from.getAttribute("class") ?? "").split(/\s+/).filter((name) => /^[\w-]+$/.test(name));
  if (classes.length) to.className = classes.map((name) => BOOK_CLASS + name).join(" ");
  const style = o.style?.(from.getAttribute("style") ?? "");
  if (style) to.style.cssText = style;
  const lang = from.getAttribute("lang") ?? from.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang");
  if (lang && /^[\w-]+$/.test(lang)) to.lang = lang;
  const dir = from.getAttribute("dir")?.toLowerCase();
  if (dir === "rtl" || dir === "ltr") to.dir = dir;
  for (const name of NUMBERS) {
    const value = from.getAttribute(name);
    if (value && /^\d{1,4}$/.test(value)) to.setAttribute(name, value);
  }
  const type = from.getAttributeNS("http://www.idpf.org/2007/ops", "type") ?? from.getAttribute("epub:type") ?? from.getAttribute("role");
  if (type) to.dataset.type = type;
  if (to.localName === "a") link(from, to);
}

export function link(from: Element, to: HTMLElement): void {
  const href = (from.getAttribute("href") ?? from.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "").trim();
  if (isOutside(href)) {
    to.setAttribute("href", href);
    to.setAttribute("target", "_blank");
    to.setAttribute("rel", "noopener noreferrer nofollow");
  } else if (href && !/^[a-z][\w+.-]*:/i.test(href)) to.dataset.href = href;
}

/** A cover is often a drawing around one picture: the picture is taken out of it, and the rest left. */
function picturesOf(svg: Element, into: HTMLElement, o: Cleaning): void {
  for (const image of svg.getElementsByTagNameNS("*", "image")) {
    const src = o.image(image.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? image.getAttribute("href") ?? "");
    if (src === null) continue;
    const img = document.createElement("img");
    img.dataset.src = src;
    img.alt = "";
    into.append(img);
  }
}
