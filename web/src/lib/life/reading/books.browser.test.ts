import { afterEach, describe, expect, it } from "vitest";
import { epub, fb2, novel, pdf, PNG, zip, FB2, windows1251 } from "../../../../test/books";
import { factsOf, openBook, type OpenBook } from "./open";
import { search } from "./search";
import { readable, TextIndex } from "./text-index";
import { BookError, type TextBook } from "./types";

// Whole books through a real browser's parsers.

let opened: OpenBook[] = [];
afterEach(() => {
  for (const book of opened) book.close();
  opened = [];
});
async function open(file: Blob): Promise<TextBook> {
  const book = await openBook(file);
  opened.push(book);
  if (book.kind !== "text") throw new Error("a PDF");
  return book;
}
const chapter = async (body: string, css = "") => (await (await open(await epub({ chapters: [body], css }))).load(0)).root;

describe("an EPUB", () => {
  it("says what it is", async () => {
    const book = await open(await novel());
    expect(book).toMatchObject({ title: "A Small Book", author: "Ann Author, Ben Second", lang: "en" });
    expect(book.toc).toEqual([
      { title: "Chapter 1", depth: 0, s: 0 },
      { title: "Chapter 2", depth: 0, s: 1 },
      { title: "Deeper", depth: 1, s: 1, id: "deep" },
      { title: "Chapter 3", depth: 0, s: 2 },
    ]);
    expect((await book.cover())?.size).toBe(PNG.length);
  });
  it("of the second version has its contents in an NCX", async () => {
    const book = await open(await epub({ chapters: ["<p>a</p>", "<p>b</p>"], old: true }));
    expect(book.toc.map(({ title, s }) => [title, s])).toEqual([["Chapter 1", 0], ["Chapter 2", 1]]);
  });
  it("leads a link to its section, and shows a note in place", async () => {
    const book = await open(await novel());
    expect(book.follow("c3.xhtml#goal", 0)).toEqual({ s: 2, id: "goal" });
    expect(book.follow("nowhere.xhtml", 0)).toBeNull();
    expect((await book.note("#fn1", 0))?.textContent).toBe("The note itself.");
    expect(await book.note("c2.xhtml#top", 0)).toBeNull();
    expect(await book.note("#top", 0)).toBeNull(); // a heading is a place to go to
  });
  it("is read although a chapter is no proper XML", async () => {
    const root = await chapter(`<?raw <html><head><title/></head><body><p>one<br>two<a id="x"/> three&nbsp;four</body></html>`);
    expect(root.textContent).toBe("onetwo three\u00a0four");
  });
  it("locked by its publisher is refused; scrambled fonts are not", async () => {
    const locks = (path: string) => ({ "META-INF/encryption.xml": `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><e:EncryptedData xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:CipherData><e:CipherReference URI="${path}"/></e:CipherData></e:EncryptedData></encryption>` });
    await expect(openBook(await epub({ chapters: ["<p>a</p>"], files: locks("OEBPS/text/c1.xhtml") }))).rejects.toMatchObject({ reason: "protected" });
    await expect(open(await epub({ chapters: ["<p>a</p>"], files: locks("OEBPS/fonts/a.otf") }))).resolves.toBeTruthy();
  });
  it("without a text is damaged, never an error of ours", async () => {
    const error = await openBook(await zip({ "META-INF/container.xml": "<container><nothing/></container>" })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BookError);
    expect(error).toMatchObject({ reason: "damaged" });
  });
});

describe("a stranger's markup", () => {
  it("runs nothing and fetches nothing", async () => {
    const root = await chapter(
      `<script>globalThis.hacked = 1</script><p onclick="hacked()" style="background:url(https://evil.example/x);position:fixed">Words</p>` +
        `<img src="https://evil.example/pixel.png" onerror="hacked()"/><iframe src="https://evil.example"></iframe><object data="x"></object><form action="https://evil.example"><input value="no"/>kept</form>` +
        `<a href="javascript:hacked()">one</a><a href="https://example.com/">two</a><svg xmlns="http://www.w3.org/2000/svg"><script>hacked()</script></svg><style>p{color:red}</style>`,
      `p{background:url(https://evil.example/y)} @import "https://evil.example/z.css"; body{display:none}`,
    );
    expect(root.querySelector("script,iframe,object,form,input,style,svg,img")).toBeNull();
    const everything = root.outerHTML;
    for (const bad of ["evil.example", "onclick", "onerror", "javascript", "hacked"]) expect(everything).not.toContain(bad);
    expect(root.textContent).toBe("Wordsonetwo");
    expect(root.querySelector("a[href]")).toMatchObject({ target: "_blank", rel: "noopener noreferrer nofollow" });
    expect(root.querySelector("p")!.style.position).toBe("");
  });
  it("keeps its pictures, with their sizes", async () => {
    const root = await chapter(`<p><img src="../img/co%20ver.png" alt="Cover"/><img src="../img/none.png"/></p><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../img/co ver.png"/></svg>`);
    const images = [...root.querySelectorAll("img")];
    expect(images.map(({ width, height }) => [width, height])).toEqual([[2, 3], [2, 3]]);
    expect(images[0]!.src).toMatch(/^blob:/);
    expect(images[0]!.alt).toBe("Cover");
  });
  it("cannot be nested so deep that the stack ends", async () => {
    const root = await chapter(`${"<div>".repeat(3000)}deep${"</div>".repeat(3000)}`);
    expect(root.textContent).toBe("deep");
  });
  it("leaves of its looks only what tells words apart", async () => {
    const book = await open(
      await epub({
        chapters: ["<p>a</p>"],
        css: `.it{font-style:italic;color:red;font-family:Comic}.mid{text-align:center}p{text-align:justify;text-indent:2em;font-size:10px}#id{font-weight:bold}.big{font-size:3em}body .ind{margin-left:40px}@media print{.it{display:none}}`,
      }),
    );
    expect(book.css).toContain(".book-text .b-it{font-style:italic}");
    expect(book.css).toContain(".book-text .b-mid{text-align:center;text-indent:0}");
    expect(book.css).toContain(".book-text .b-big{font-size:2em}");
    expect(book.css).toContain(".book-text .b-ind{margin-left:2.5em}");
    for (const gone of ["color", "Comic", "justify", "#id", "print", "display", "10px"]) expect(book.css).not.toContain(gone);
  });
});

describe("an FB2", () => {
  it("is read in its own letters, with its contents, notes and cover", async () => {
    for (const file of [fb2(), await zip({ "book.fb2": windows1251(FB2) })]) {
      const book = await open(file);
      expect(book).toMatchObject({ title: "Тихий лес", author: "Анна Тестова", lang: "ru" });
      expect(book.toc.map(({ title, depth }) => [title, depth])).toEqual([["Тихий. лес", 0], ["Глава первая", 0], ["Внутри", 1], ["Глава вторая", 0]]);
      expect((await book.cover())?.type).toBe("image/png");
      expect((await book.note("#n1", 1))?.textContent?.trim()).toBe("Сама сноска.");
      expect(book.follow("#second", 1)).toEqual({ s: 2, id: "second" });
    }
  });
  it("is dressed as a book", async () => {
    const { root } = await (await open(fb2())).load(1);
    expect(root.querySelector("em")?.textContent).toBe("курсив");
    expect(root.querySelectorAll(".b-stanza .b-verse").length).toBe(2);
    expect(root.querySelector(".b-epigraph .b-author")?.textContent).toBe("Автор");
    expect(root.querySelector("a")?.dataset).toMatchObject({ href: "#n1", type: "noteref" });
    expect(root.querySelector("img")?.width).toBe(2);
    expect(root.querySelector("h2, h3")?.textContent).toBe("Глава первая");
  });
  it("without a body is damaged", async () => {
    await expect(openBook(new Blob(["<FictionBook><description/></FictionBook>"]))).rejects.toMatchObject({ reason: "damaged" });
  });
});

describe("a PDF", () => {
  it("says what it is and draws its pages", async () => {
    const book = await openBook(pdf(["First page", "Second", "Third"]));
    opened.push(book);
    if (book.kind !== "pdf") throw new Error("no PDF");
    expect(book).toMatchObject({ title: "A Plain PDF", author: "Pat Writer", pages: 3, toc: [{ title: "The last page", depth: 0, s: 2 }] });
    expect(await book.size(0)).toEqual({ width: 300, height: 400 });
    expect((await book.draw(0, 2)).width).toBe(600);
    expect(await book.text(1)).toEqual(["Second"]);
    const [link] = await book.links(0);
    expect(link).toMatchObject({ to: 2, box: { left: expect.closeTo(1 / 3, 3) as number, top: expect.closeTo(0.7, 3) as number } });
  });
  it("that is broken is damaged", async () => {
    await expect(openBook(new Blob(["%PDF-1.4 and nothing more"]))).rejects.toMatchObject({ reason: "damaged" });
  });
});

it("the shelf learns the name, the author, the pages and the cover", async () => {
  const facts = await factsOf(await novel(), "epub", "x.epub");
  expect(facts).toMatchObject({ title: "A Small Book", author: "Ann Author, Ben Second" });
  expect(facts.pages).toBeGreaterThan(10);
  expect(facts.cover?.type).toBe("image/png");
  expect(await factsOf(new Blob(["Hello there"]), "txt", "My_notes.txt")).toEqual({ title: "My notes", author: "", pages: 1, cover: null });
});

describe("search", () => {
  const all = async (book: OpenBook, query: string) => {
    const found = [];
    for await (const one of search(book, query, new AbortController().signal)) found.push(one);
    return found;
  };
  it("finds in the whole book and says what stands around", async () => {
    const book = await open(await novel());
    const [one, ...others] = await all(book, "secret TREASURE");
    expect(others).toEqual([]);
    expect(one).toMatchObject({ s: 2, match: "secret treasure" });
    expect(one!.before).toMatch(/goal, a $/);
    const index = new TextIndex((await book.load(2)).root);
    expect(index.range(one!.o, one!.e)?.toString()).toBe("secret treasure");
  });
  it("reads a PDF's pages too, and joins no two paragraphs into a word", async () => {
    const book = await openBook(pdf(["nothing", "a golden key"]));
    opened.push(book);
    expect((await all(book, "golden key")).map(({ s, o, e }) => [s, o, e])).toEqual([[1, 2, 12]]);
    const two = await open(await epub({ chapters: ["<p>one</p><p>two</p>"] }));
    expect(await all(two, "onetwo")).toEqual([]);
    expect((await all(two, "one two")).length).toBe(1);
  });
});

describe("the characters of a text", () => {
  const index = () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>One <i>two</i></p><p></p><p>three</p>";
    return new TextIndex(root);
  };
  it("are counted over its elements, there and back", () => {
    const text = index();
    expect(text.length).toBe(12);
    expect(text.range(4, 7)?.toString()).toBe("two");
    expect(text.range(6, 9)?.toString()).toBe("oth");
    const { node, at } = text.point(8)!;
    expect(text.offset(node, at)).toBe(8);
    expect(text.offset(text.root.childNodes[2]!, 0)).toBe(7);
  });
  it("are read with a pause between paragraphs, and lead back", () => {
    const text = index();
    const { text: read, origin, from } = readable(text);
    expect(read).toBe("One two\nthree");
    expect(origin(read.indexOf("three"))).toBe(7);
    expect(from(7)).toBe("three");
  });
});
