/**
 * Brotli copies (`x.js.br`) of the built scripts, styles and vector images, made once by `pnpm build` at the highest level,
 * which is too slow to do per request. Caddy sends them as they are (`file_server`'s `precompressed br`, both Caddyfiles):
 * about 17 % fewer bytes than its own zstd and gzip, and no compressing on the server.
 *
 *   node scripts/precompress.mjs dist/assets
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const TEXT = /\.(js|css|svg)$/;
const compress = promisify(brotliCompress);

/** Writes the copies beside the files of `dir` (not of its subdirectories) and answers their names. */
export async function precompress(dir) {
  const names = (await readdir(dir)).filter((name) => TEXT.test(name));
  await Promise.all(
    names.map(async (name) => {
      const source = await readFile(join(dir, name));
      const params = {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
      };
      await writeFile(join(dir, `${name}.br`), await compress(source, { params }));
    }),
  );
  return names.map((name) => `${name}.br`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const dir = process.argv[2];
  if (!dir) throw new Error("usage: precompress.mjs <dir>");
  const made = await precompress(dir);
  if (made.length === 0) throw new Error(`precompress: nothing to compress in ${dir}`);
}
