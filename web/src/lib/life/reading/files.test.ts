import { describe, expect, it } from "vitest";
import { FB2, pdf, windows1251, zip } from "../../../../test/books";
import { formatOf } from "./format";
import { decode, decodePlain } from "./letters";
import { titleOfFile } from "./open";
import { MAX_BOOK_BYTES } from "./types";
import { openZip } from "./zip";
import { within } from "./epub";
import { paragraphsOf } from "./txt";

// What a file is and how it is read, without a page.

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("a zip file", () => {
  it("gives its entries, packed and not", async () => {
    const file = await openZip(await zip({ mimetype: "stored as it is", "a/б.txt": "packed ".repeat(500) }));
    expect(file.names).toEqual(["mimetype", "a/б.txt"]);
    expect(text(await file.bytes("mimetype"))).toBe("stored as it is");
    expect(text(await file.bytes("a/б.txt"))).toBe("packed ".repeat(500));
    expect(file.size("a/б.txt")).toBe(3500);
  });
  it("is damaged when it was cut short, or an entry is not there", async () => {
    const whole = await zip({ "a.txt": "text" });
    await expect(openZip(whole.slice(0, whole.size - 30))).rejects.toMatchObject({ reason: "damaged" });
    await expect((await openZip(whole)).bytes("b.txt")).rejects.toMatchObject({ reason: "damaged" });
  });
  it("never inflates more than it says it has", async () => {
    const liar = await openZip(await zip({ "bomb.txt": "0".repeat(100_000) }, { sizeOf: { "bomb.txt": 10 } }));
    await expect(liar.bytes("bomb.txt")).rejects.toMatchObject({ reason: "damaged" });
    const huge = await openZip(await zip({ "bomb.txt": "0" }, { sizeOf: { "bomb.txt": 4_000_000_000 } }));
    await expect(huge.bytes("bomb.txt")).rejects.toMatchObject({ reason: "damaged" });
  });
});

describe("the format of a file", () => {
  it("is told by its bytes", async () => {
    expect(await formatOf(pdf(["one"]))).toBe("pdf");
    expect(await formatOf(new Blob([windows1251(FB2)]))).toBe("fb2");
    expect(await formatOf(new Blob([new Uint8Array([0xff, 0xfe]), new Uint8Array(new Uint16Array([..."<FictionBook"].map((c) => c.charCodeAt(0))).buffer)]))).toBe("fb2");
    expect(await formatOf(await zip({ mimetype: "application/epub+zip", "META-INF/container.xml": "<container/>" }))).toBe("epub");
    expect(await formatOf(await zip({ "book.FB2": "<FictionBook/>" }))).toBe("fb2");
    expect(await formatOf(new Blob(["Once upon a time"]))).toBe("txt");
  });
  it.each([
    ["nothing", new Blob([])],
    ["a picture", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 1])])],
    ["a page of the web", new Blob(["<!DOCTYPE html><p>no</p>"])],
    ["a page of the web with a mark before it", new Blob(["\ufeff<html><p>no</p>"])],
    ["another program's text", new Blob(["{\\rtf1 no}"])],
  ])("is unknown for %s", async (_what, file) => {
    await expect(formatOf(file)).rejects.toMatchObject({ reason: "unknown" });
  });
  it("is unknown for a zip without a book, and a file can be too large", async () => {
    await expect(formatOf(await zip({ "photo.jpg": "x" }))).rejects.toMatchObject({ reason: "unknown" });
    await expect(formatOf({ size: MAX_BOOK_BYTES + 1 } as Blob)).rejects.toMatchObject({ reason: "too-large" });
  });
});

describe("letters", () => {
  it("are read in the encoding the file names", () => {
    expect(decode(windows1251('<?xml version="1.0" encoding="windows-1251"?><a>Ёлка</a>'))).toContain("Ёлка");
    expect(decode(new TextEncoder().encode('<?xml version="1.0" encoding="no-such"?><a>Ёлка</a>'))).toContain("Ёлка");
  });
  it("of a plain text are UTF-8, else the old Cyrillic ones", () => {
    expect(decodePlain(new TextEncoder().encode("Ёлка"))).toBe("Ёлка");
    expect(decodePlain(windows1251("Ёлка"))).toBe("Ёлка");
  });
});

it("a path inside a book is found from where it is written", () => {
  expect(within("OEBPS/text/c1.xhtml", "../img/a%20b.png#x")).toBe("OEBPS/img/a b.png");
  expect(within("OEBPS/text/c1.xhtml", "/top.png")).toBe("top.png");
  expect(within("a.opf", "../../etc/passwd")).toBe("etc/passwd"); // there is nothing above the file
  expect(within("a/b.opf", "100%.png")).toBe("a/100%.png");
});

it("a plain text has the paragraphs of its empty lines, or of its lines", () => {
  expect(paragraphsOf("one\r\nstill one\r\n\r\ntwo\r\n\r\n\r\nthree")).toEqual(["one still one", "two", "three"]);
  expect(paragraphsOf("one\ntwo\nthree\n")).toEqual(["one", "two", "three"]);
});

it("a book that does not say its name is called as its file", () => {
  expect(titleOfFile("War_and_Peace.fb2.zip")).toBe("War and Peace");
  expect(titleOfFile("Notes 2.0 final.pdf")).toBe("Notes 2.0 final");
});
