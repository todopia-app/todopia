import { BookError, MAX_BOOK_BYTES, type BookFormat } from "./types";
import { openZip } from "./zip";

/** What a file is, told by its bytes: a name may say anything. */
export async function formatOf(file: Blob): Promise<BookFormat> {
  if (file.size > MAX_BOOK_BYTES) throw new BookError("too-large");
  const start = new Uint8Array(await file.slice(0, 2048).arrayBuffer());
  const text = new TextDecoder("latin1").decode(start);
  if (text.slice(0, 1024).includes("%PDF-")) return "pdf";
  if (text.startsWith("PK\x03\x04")) {
    const zip = await openZip(file);
    if (zip.has("META-INF/container.xml")) return "epub";
    if (packedFb2(zip.names)) return "fb2";
    throw new BookError("unknown");
  }
  // UTF-16 has a zero in every second letter.
  const wide = /^(\xff\xfe|\xfe\xff)/.test(text);
  const plain = wide ? text.replaceAll("\0", "") : text;
  if (plain.includes("<FictionBook")) return "fb2";
  if (!start.length || plain.includes("\0") || /^\s*(<!doctype|<html|<\?xml|\{\\rtf)/i.test(plain.replace(/^\xef\xbb\xbf|^\xff\xfe|^\xfe\xff/, ""))) throw new BookError("unknown");
  return "txt";
}

export const packedFb2 = (names: readonly string[]): string | undefined => names.find((name) => /\.fb2$/i.test(name));
