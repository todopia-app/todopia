import tseslint from "typescript-eslint";
import svelte from "eslint-plugin-svelte";
import oxlint from "eslint-plugin-oxlint";

export default tseslint.config(
  { ignores: ["dist/**", "coverage/**", "node_modules/**", "test/fixtures/**", "playwright-report/**", "test-results/**", "src/lib/core/pb/**"] },
  ...tseslint.configs.recommended,
  ...svelte.configs["flat/recommended"],
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  ...oxlint.configs["flat/recommended"],
  // Temporal is touched only in `core/time` (spec M3a §5.1); `main.ts` and the test setup install
  // the polyfill, and the time module's own test and the polyfill e2e spec build fixtures with it. Every way to reach it is
  // closed: the global, its types, `globalThis.Temporal`, and importing the polyfill.
  {
    files: ["**/*.ts", "**/*.svelte"],
    ignores: ["src/lib/core/time.ts", "src/lib/core/time.test.ts", "src/app/main.ts", "test/setup-temporal.ts", "e2e/temporal-polyfill.spec.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "Temporal", message: "Use `lib/core/time`; it is the only module that touches Temporal." },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["temporal-polyfill", "temporal-polyfill/*"], message: "Use `lib/core/time`; it is the only module that touches Temporal." },
          ],
        },
      ],
      // `no-restricted-globals` skips type positions (`Temporal.Instant`, `typeof Temporal`), property
      // access on the global object and dynamic imports.
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSQualifiedName[left.name='Temporal'], TSTypeQuery > Identifier[name='Temporal']",
          message: "Use the types of `lib/core/time`; it is the only module that touches Temporal.",
        },
        {
          selector: "MemberExpression[property.name='Temporal']",
          message: "Use `lib/core/time`; it is the only module that touches Temporal.",
        },
        {
          selector: "ImportExpression[source.value=/^temporal-polyfill(\\/|$)/]",
          message: "Only `src/app/main.ts` loads the polyfill.",
        },
      ],
    },
  },
  // A sleep makes the run slow and still fails on a loaded machine (ADR 0090).
  {
    files: ["e2e/**/*.ts", "e2e-auth/**/*.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        { property: "waitForTimeout", message: "Wait for what the spec expects. To show that nothing happens, let the page's own clock run (`page.clock`, `e2e/clock.ts`)." },
      ],
    },
  },
);
