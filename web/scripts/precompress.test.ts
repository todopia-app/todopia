import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, beforeEach, expect, it } from "vitest";
import { precompress } from "./precompress.mjs";

let dir = "";
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "precompress-"))));
afterEach(() => rm(dir, { recursive: true }));

it("gives every script, style and vector image a smaller Brotli copy of the same content, and nothing else one", async () => {
  const text = "export const plan = 'the same words again and again';\n".repeat(200);
  for (const name of ["app-1.js", "app-1.css", "mark-1.svg", "inter-1.woff2", "app-1.js.map"]) await writeFile(join(dir, name), text);
  const made = await precompress(dir);
  expect(made.sort()).toEqual(["app-1.css.br", "app-1.js.br", "mark-1.svg.br"]);
  expect((await readdir(dir)).filter((name) => name.endsWith(".br")).sort()).toEqual(made);
  for (const name of made) {
    const copy = await readFile(join(dir, name));
    expect(copy.length).toBeLessThan(text.length / 10);
    expect(brotliDecompressSync(copy).toString()).toBe(text);
  }
});
