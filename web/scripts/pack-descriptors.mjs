/**
 * The generated wire modules (`src/lib/core/pb`) carry their schema as base64, which hides its repeated names from the
 * compression. In the built script it is the text itself, turned back by the browser: the same bytes for `fileDesc`, 3 KB
 * less of the app shell on the wire.
 */
export function packDescriptors(code) {
  if (!code.includes("fileDesc(")) return code;
  const packed = code.replace(/fileDesc\("([A-Za-z0-9+/]+=*)"/g, (_, base64) => `fileDesc(btoa(${JSON.stringify(atob(base64))})`);
  if (packed === code) throw new Error("pack-descriptors: a fileDesc( without its base64 literal; did protoc-gen-es change?");
  return packed;
}
