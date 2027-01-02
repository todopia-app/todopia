/** Text in the encoding it names itself: a byte order mark, then the XML declaration, then `otherwise`. */
export function decode(bytes: Uint8Array, otherwise = "utf-8"): string {
  const [a, b, c] = bytes;
  const mark = a === 0xef && b === 0xbb && c === 0xbf ? "utf-8" : a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : undefined;
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const said = /^\s*<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(start)?.[1];
  return new TextDecoder(mark ?? known(said) ?? otherwise).decode(bytes);
}

function known(label: string | undefined): string | undefined {
  try {
    return label && new TextDecoder(label).encoding;
  } catch {
    return undefined; // a name no browser knows: read it as the rest
  }
}

/** A plain text file says nothing about itself: what is no UTF-8 is the old Windows Cyrillic, the commonest here. */
export function decodePlain(bytes: Uint8Array): string {
  const [a, b] = bytes;
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) return decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1251").decode(bytes);
  }
}
