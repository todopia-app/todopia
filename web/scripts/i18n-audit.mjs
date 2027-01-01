// The i18n audit (localization spec §6.1, ADR 0098): lists the English UI copy left outside `t` / `tc` / `tn` / `tk` / `tx` in the
// app's code (`src/lib`, `src/app`; the landing is English, the service worker has its own words, the live demo's plan is
// written in English, and the life pages have Chill Planner's dictionaries, `lib/life/words`):
// string literals, templates (an expression read as `{}`) and Svelte text (text nodes and attribute values) that read
// like English copy: a capital letter, then letters and spaces, with the punctuation and figures of a sentence
// (`Delete forever? This can't be undone.`, `Move {} tasks`); a single word only as `Today` (not `ArrowUp`, `UTC`,
// `X`). Not counted: the arguments of `t` / `tc` / `tn` / `tk`, type positions, object keys, imports, tagged templates,
// `console.*` arguments and `new …Error(…)` messages. `i18n-audit-allow.txt` lists the literals that stay English
// (`file:literal`, or `*:literal` in every file, a ` # reason` after it). Exits 1 while any remain. Run by
// `pnpm i18n:audit` and the web lint job.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { i18nBindings, isTestOrDeclaration, lineOf, listFiles, literalString, parseSource, WEB, walk } from "./i18n-source.mjs";

const ALLOWLIST = "scripts/i18n-audit-allow.txt";

/** Not this layer's words: the protobuf types, the key table, the catalogues, the life pages, the demo's plan. */
const SKIP = /^src\/(lib\/core\/(pb\/|i18n\/(keys\.gen\.ts$|languages\.ts$|catalogs\/))|lib\/life\/|lib\/features\/life\/|app\/demo\/)/;

/** The files the audit reads among `files` (posix, relative to web/). */
export function auditFiles(/** @type {string[]} */ files) {
  return files.filter((f) => /^src\/(lib|app)\/.*\.(ts|svelte)$/.test(f) && !isTestOrDeclaration(f) && !SKIP.test(f));
}

const SENTENCE = /^[A-Z][a-z '’][A-Za-z0-9 '’,.;:!?…–—()/{}-]*$/;

/** Whether `s` (trimmed, whitespace collapsed) reads like English UI copy. */
function isCopy(/** @type {string} */ s) {
  if (s.includes(" ")) return SENTENCE.test(s) && /[a-z]{2}/.test(s);
  return /^[A-Z][a-z]+(?:['’][a-z]+)?[.…?!:]?$/.test(s);
}

const isTypePosition = (/** @type {any} */ n) => typeof n.type === "string" && n.type.startsWith("TS") && n.type !== "TSAsExpression" && n.type !== "TSSatisfiesExpression" && n.type !== "TSNonNullExpression";

/**
 * The English copy outside `t` / `tc` / `tn` / `tk` in one file.
 * @param {{ file: string, code: string }} src
 * @returns {{ file: string, line: number, literal: string }[]}
 */
export function auditSource(src) {
  const roots = parseSource(src);
  const names = i18nBindings(src.file, roots);
  const found = [];
  const add = (/** @type {string} */ raw, /** @type {number} */ start) => {
    const literal = raw.replace(/\s+/g, " ").trim();
    if (isCopy(literal)) found.push({ file: src.file, line: lineOf(src.code, start + raw.length - raw.trimStart().length), literal });
  };
  for (const root of roots) {
    walk(root, (node, parent) => {
      if (isTypePosition(node) || node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration") return false;
      if (node.type === "CallExpression") {
        const c = node.callee;
        if (c.type === "Identifier" && names.has(c.name)) return false;
        if (c.type === "MemberExpression" && c.object.type === "Identifier" && c.object.name === "console") return false;
      }
      if (node.type === "NewExpression" && node.callee.type === "Identifier" && node.callee.name.endsWith("Error")) return false;
      if (node.type === "ExportNamedDeclaration" && node.source) return false;
      if (node.type === "Text") {
        add(node.data, node.start);
        return;
      }
      if (node.type === "TaggedTemplateExpression") return false;
      const s = node.type === "TemplateLiteral" ? node.quasis.map((q) => q.value.cooked ?? "").join("{}") : literalString(node);
      if (s === undefined) return;
      const isKey = parent && (parent.type === "Property" || parent.type === "PropertyDefinition" || parent.type === "MethodDefinition") && parent.key === node && !parent.computed;
      if (!isKey) add(s, node.start + 1);
      // A template's expressions are walked on (`${done ? "Undo" : "Done"}`).
    });
  }
  return found.sort((a, b) => a.line - b.line);
}

/** The `file:literal` entries of the allowlist's text (blank lines, `#` comments and ` # reason` tails dropped). */
export function parseAllowlist(/** @type {string} */ text) {
  const entries = new Set();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    entries.add(line);
  }
  return entries;
}

/** The findings the allowlist does not list. */
export function notAllowed(/** @type {{ file: string, line: number, literal: string }[]} */ findings, /** @type {Set<string>} */ allow) {
  return findings.filter((f) => !allow.has(`${f.file}:${f.literal}`) && !allow.has(`*:${f.literal}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = auditFiles(listFiles("src"));
  const all = files.flatMap((file) => auditSource({ file, code: readFileSync(join(WEB, file), "utf8") }));
  const left = notAllowed(all, parseAllowlist(readFileSync(join(WEB, ALLOWLIST), "utf8")));
  for (const f of left) console.log(`${f.file}:${f.line}: ${JSON.stringify(f.literal)}`);
  const inFiles = new Set(left.map((f) => f.file)).size;
  console.log(`i18n-audit: ${left.length} English literals outside t / tc / tn / tk in ${inFiles} of ${files.length} files (${all.length - left.length} allowlisted)`);
  if (left.length) process.exit(1);
}
