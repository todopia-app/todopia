// Runs dependency-cruiser with the production config and fails loudly on
// violations OR when the scan looks like a no-op (no .ts / .svelte modules).
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { cruise } from "dependency-cruiser";
import config from "../.dependency-cruiser.mjs";

const WEB_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Pure sentinel decision: given cruised module sources, report which required
 * kinds are missing. Only first-party `src/` modules count; node_modules files
 * and `.d.ts` declarations never satisfy the requirement.
 * @param {string[]} sources
 * @param {string[]} [requireKinds]
 * @returns {string[]}
 */
export function sentinelProblems(sources, requireKinds = [".ts", ".svelte"]) {
  const own = sources.filter(
    (s) => s.startsWith("src/") && !s.split("/").includes("node_modules") && !s.endsWith(".d.ts"),
  );
  return requireKinds
    .filter((ext) => !own.some((s) => s.endsWith(ext)))
    .map(
      (ext) =>
        `sentinel: scan found no ${ext} modules under src/ (${own.length} first-party modules); ` +
        "the layer guard would be a no-op. Check parser/transpiler support (e.g. TypeScript version).",
    );
}

/**
 * @param {{ baseDir?: string, files?: string[], ruleSet?: object, requireKinds?: string[] }} [opts]
 * @returns {Promise<{ violations: string[], problems: string[], modules: number }>}
 */
export async function checkLayers({
  baseDir = WEB_DIR,
  files = ["src"],
  ruleSet = { forbidden: config.forbidden },
  requireKinds = [".ts", ".svelte"],
} = {}) {
  const result = await cruise(files, { ...config.options, ruleSet, validate: true, baseDir });
  const out = /** @type {any} */ (result.output);
  const violations = out.summary.violations.map(
    (/** @type {any} */ v) => `${v.rule.name}: ${v.from} -> ${v.to}`,
  );
  const sources = out.modules.map((/** @type {any} */ m) => m.source);
  const problems = sentinelProblems(sources, requireKinds);
  return { violations, problems, modules: sources.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { violations, problems, modules } = await checkLayers();
  for (const v of violations) console.error(`error ${v}`);
  for (const p of problems) console.error(`error ${p}`);
  if (violations.length || problems.length) process.exit(1);
  console.log(`no dependency violations found (${modules} modules cruised)`);
}
