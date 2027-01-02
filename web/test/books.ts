// Small books for tests, made here: a zip file, an EPUB, an FB2 and a PDF.

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes: Uint8Array): number => (bytes.reduce((c, byte) => crcTable[(c ^ byte) & 255]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

const le = (size: 2 | 4, value: number): number[] => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255);
const deflated = async (bytes: Uint8Array<ArrayBuffer>) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());

/** `stored`: these are not packed, as an EPUB's first entry is not. `sizeOf`: what the directory says instead of the truth. */
export async function zip(files: Record<string, string | Uint8Array<ArrayBuffer>>, { stored = ["mimetype"], sizeOf = {} }: { stored?: string[]; sizeOf?: Record<string, number> } = {}): Promise<Blob> {
  const utf8 = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: number[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const bytes = typeof content === "string" ? utf8.encode(content) : content;
    const isStored = stored.includes(name);
    const packed = isStored ? bytes : await deflated(bytes);
    const title = [...utf8.encode(name)];
    const facts = [...le(2, 20), ...le(2, 0x800), ...le(2, isStored ? 0 : 8), ...le(4, 0), ...le(4, crc(bytes)), ...le(4, packed.length), ...le(4, sizeOf[name] ?? bytes.length), ...le(2, title.length), ...le(2, 0)];
    const head = new Uint8Array([...le(4, 0x04034b50), ...facts, ...title]);
    directory.push(...le(4, 0x02014b50), ...le(2, 20), ...facts, ...le(2, 0), ...le(2, 0), ...le(2, 0), ...le(4, 0), ...le(4, at), ...title);
    parts.push(head, packed);
    at += head.length + packed.length;
  }
  const count = Object.keys(files).length;
  const end = [...le(4, 0x06054b50), ...le(4, 0), ...le(2, count), ...le(2, count), ...le(4, directory.length), ...le(4, at), ...le(2, 0)];
  return new Blob([...parts, new Uint8Array(directory), new Uint8Array(end)]);
}

/** A red picture of 2 × 3 points. */
export const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

const xhtml = (body: string, head = "") => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title>${head}</head><body>${body}</body></html>`;

export const SENTENCE = "The quick brown fox jumps over the lazy dog while the rain keeps falling on the old tin roof. ";
export const paragraphs = (count: number, each = 4): string => Array.from({ length: count }, (_, i) => `<p>${i + 1}. ${SENTENCE.repeat(each)}</p>`).join("");

export interface EpubOptions {
  /** The bodies of its chapters. */
  chapters: string[];
  css?: string;
  /** More files, `META-INF/encryption.xml`. */
  files?: Record<string, string | Uint8Array<ArrayBuffer>>;
  /** EPUB 2: its contents are an NCX. */
  old?: boolean;
}
export function epub({ chapters, css = "", files = {}, old = false }: EpubOptions): Promise<Blob> {
  const ids = chapters.map((_, i) => `c${i + 1}`);
  const nav = xhtml(`<nav epub:type="landmarks"><ol><li><a href="text/c1.xhtml">Not this</a></li></ol></nav><nav epub:type="toc"><ol>${ids.map((id, i) => `<li><a href="text/${id}.xhtml">Chapter ${i + 1}</a>${i === 1 ? `<ol><li><a href="text/${id}.xhtml#deep">Deeper</a></li></ol>` : ""}</li>`).join("")}</ol></nav>`);
  const ncx = `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${ids.map((id, i) => `<navPoint id="n${i}"><navLabel><text>Chapter ${i + 1}</text></navLabel><content src="text/${id}.xhtml"/></navPoint>`).join("")}</navMap></ncx>`;
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/book.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A  Small Book</dc:title><dc:creator>Ann Author</dc:creator><dc:creator>Ben Second</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="cover" href="img/co%20ver.png" media-type="image/png" properties="cover-image"/><item id="css" href="s.css" media-type="text/css"/>${old ? `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>` : `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`}${ids.map((id) => `<item id="${id}" href="text/${id}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine${old ? ' toc="ncx"' : ""}>${ids.map((id) => `<itemref idref="${id}"/>`).join("")}</spine></package>`,
    ...(old ? { "OEBPS/toc.ncx": ncx } : { "OEBPS/nav.xhtml": nav }),
    "OEBPS/s.css": css,
    "OEBPS/img/co ver.png": PNG,
    ...Object.fromEntries(chapters.map((body, i) => [`OEBPS/text/${ids[i]}.xhtml`, body.startsWith("<?raw") ? body.slice(6) : xhtml(body)])),
    ...files,
  });
}

/** Three chapters of a few pages each; a link, a note and a picture in the first. */
export const novel = (): Promise<Blob> =>
  epub({
    chapters: [
      `<h1 id="top">One</h1><p>A word with a note<a epub:type="noteref" href="#fn1">1</a> and <a href="c3.xhtml#goal">a way on</a>.</p>${paragraphs(24)}<aside epub:type="footnote" id="fn1"><p>The note itself.</p></aside>`,
      `<h1>Two</h1>${paragraphs(12)}<h2 id="deep">Deeper</h2>${paragraphs(12)}`,
      `<h1>Three</h1>${paragraphs(14)}<p id="goal">Here is the goal, a secret treasure.</p>${paragraphs(4)}`,
    ],
  });

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
export const FB2 = `<?xml version="1.0" encoding="windows-1251"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><author><first-name>Анна</first-name><last-name>Тестова</last-name></author><book-title>Тихий лес</book-title><coverpage><image l:href="#c.png"/></coverpage><lang>ru</lang></title-info></description>
<body><title><p>Тихий</p><p>лес</p></title>
<section><title><p>Глава первая</p></title><epigraph><p>Эпиграф.</p><text-author>Автор</text-author></epigraph>
<p>Слово со сноской<a l:href="#n1" type="note">[1]</a>, <emphasis>курсив</emphasis>.</p><empty-line/><poem><stanza><v>Строка одна,</v><v>строка другая.</v></stanza></poem><image l:href="#c.png"/>
<section id="inner"><title><p>Внутри</p></title><p>Ссылка <a l:href="#second">дальше</a>.</p></section></section>
<section id="second"><title><p>Глава вторая</p></title><p>Последнее слово.</p></section></body>
<body name="notes"><section id="n1"><title><p>1</p></title><p>Сама сноска.</p></section></body>
<binary id="c.png" content-type="image/png">${base64(PNG)}</binary></FictionBook>`;
/** In the old Windows letters, as most of them are. */
export const windows1251 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(text, (letter) => {
    const code = letter.charCodeAt(0);
    if (code < 128) return code;
    if (code === 0x401) return 0xa8;
    if (code === 0x451) return 0xb8;
    return code - 0x410 + 0xc0;
  });
export const fb2 = (): Blob => new Blob([windows1251(FB2)]);

/** A page is 300 × 400 points with its words in the middle; the first one links to the last. */
export function pdf(pages: string[]): Blob {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`);
  const outlines = 4 + pages.length * 2;
  objects.push(`<< /Type /Catalog /Pages 2 0 R /Outlines ${outlines} 0 R >>`);
  objects.push(`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((words, i) => {
    const link = i === 0 ? ` /Annots [<< /Type /Annot /Subtype /Link /Rect [100 100 200 120] /Border [0 0 0] /Dest [${kids.at(-1)} /Fit] >>]` : "";
    const stream = `BT /F1 12 Tf 60 300 Td (${words}) Tj ET 60 60 180 230 re S`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R${link} >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  objects.push(`<< /Type /Outlines /First ${outlines + 1} 0 R /Last ${outlines + 1} 0 R /Count 1 >>`);
  objects.push(`<< /Title (The last page) /Parent ${outlines} 0 R /Dest [${kids.at(-1)} /Fit] >>`);
  let text = "%PDF-1.4\n";
  const at = objects.map((object, i) => {
    const start = text.length;
    text += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return start;
  });
  const table = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info << /Title (A Plain PDF) /Author (Pat Writer) >> >>\nstartxref\n${table}\n%%EOF`;
  return new Blob([text]);
}
