import { fileURLToPath } from "node:url";
import { LAYERS, buildForbiddenRules } from "./scripts/layers.mjs";

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: buildForbiddenRules(LAYERS),
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "test/fixtures" },
    tsConfig: { fileName: fileURLToPath(new URL("./tsconfig.json", import.meta.url)) },
    tsPreCompilationDeps: true,
    moduleSystems: ["es6"],
    enhancedResolveOptions: { extensions: [".ts", ".js", ".svelte", ".mjs"] },
  },
};
