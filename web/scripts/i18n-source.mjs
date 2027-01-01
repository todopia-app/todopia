// The source reading shared by the i18n extractor (`i18n-extract.mjs`) and the audit (`i18n-audit.mjs`): the files of
// a directory, a `.ts` or `.svelte` file parsed to ESTree roots (TypeScript by Rolldown's oxc parser; a component by the
// Svelte compiler: its scripts and its template, never its `<style>`), a walk with each node's parent, line numbers, and
// the local names a file gives the i18n API's `t`, `tc`, `tn`, `tk` and `tx`.
import { readdirSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "rolldown/parseAst";
import { parse as parseSvelte } from "svelte/compiler";

/** The web package's directory. */
export const WEB = dirname(dirname(fileURLToPath(import.meta.url)));

/** The i18n module, relative to web/ (posix). */
const I18N = "src/lib/core/i18n";

/** Every file under `dir` (relative to web/), as posix paths relative to web/, sorted. */
export function listFiles(dir) {
  return readdirSync(join(WEB, dir), { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => posix.join(posix.relative(WEB.split("\\").join("/"), d.parentPath.split("\\").join("/")), d.name))
    .sort();
}

/** A test file or a declaration file. */
export function isTestOrDeclaration(/** @type {string} */ file) {
  return file.endsWith(".test.ts") || file.endsWith(".d.ts");
}

/**
 * The ESTree roots of a source file: one Program for `.ts`; a component's module and instance scripts and its template
 * fragment for `.svelte`. Offsets are the file's own. Throws a parse error.
 * @param {{ file: string, code: string }} src
 * @returns {object[]}
 */
export function parseSource({ file, code }) {
  if (file.endsWith(".svelte")) {
    const ast = parseSvelte(code, { modern: true, filename: file });
    return [ast.module?.content, ast.instance?.content, ast.fragment].filter(Boolean);
  }
  return [parseAst(code, { lang: "ts" }, file)];
}

/**
 * Calls `visit(node, parent)` for every AST node under `root`, parents first. `visit` returning `false` skips the
 * node's children.
 */
export function walk(root, /** @type {(node: any, parent: any) => boolean | void} */ visit) {
  const seen = new WeakSet();
  const go = (node, parent) => {
    if (seen.has(node)) return;
    seen.add(node);
    if (visit(node, parent) === false) return;
    for (const [k, v] of Object.entries(node)) {
      if (k === "metadata" || k === "loc" || k === "name_loc") continue;
      if (Array.isArray(v)) {
        for (const c of v) if (c && typeof c === "object" && typeof c.type === "string") go(c, node);
      } else if (v && typeof v === "object" && typeof v.type === "string") go(v, node);
    }
  };
  go(root, null);
}

/** The 1-based line of an offset in `code`. */
export function lineOf(/** @type {string} */ code, /** @type {number} */ offset) {
  let line = 1;
  for (let i = code.indexOf("\n"); i !== -1 && i < offset; i = code.indexOf("\n", i + 1)) line++;
  return line;
}

/**
 * The local names this file gives the i18n API's functions: `{ localName: "t" | "tc" | "tn" | "tk" | "tx" }`, from its imports of
 * `core/i18n` (a relative path resolved from the file; `core/i18n/index` too).
 * @param {string} file relative to web/
 * @param {object[]} roots
 * @returns {Map<string, "t" | "tc" | "tn" | "tk" | "tx">}
 */
export function i18nBindings(file, roots) {
  const names = new Map();
  for (const root of roots) {
    walk(root, (node) => {
      if (node.type !== "ImportDeclaration") return;
      const source = String(node.source.value);
      if (!source.startsWith(".")) return false;
      const target = posix.normalize(posix.join(posix.dirname(file), source)).replace(/\/index(\.ts)?$/, "");
      if (target !== I18N) return false;
      for (const s of node.specifiers) {
        if (s.type !== "ImportSpecifier" || s.importKind === "type") continue;
        const imported = s.imported.type === "Identifier" ? s.imported.name : s.imported.value;
        if (imported === "t" || imported === "tc" || imported === "tn" || imported === "tk" || imported === "tx") names.set(s.local.name, imported);
      }
      return false;
    });
  }
  return names;
}

/** The string of a literal argument (`"…"`, `'…'` or a template without expressions), else `undefined`. */
export function literalString(node) {
  if (!node) return undefined;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked ?? undefined;
  return undefined;
}
