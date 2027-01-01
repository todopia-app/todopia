// Single source of truth for the web layering (spec §4.2). Consumed by
// .dependency-cruiser.mjs and tested in layers.test.ts.

/** Rank per layer; a layer may import only strictly lower ranks. */
export const LAYERS = {
  core: 1,
  sync: 2,
  auth: 2,
  ui: 2,
  push: 2,
  blob: 2,
  imports: 2,
  assistants: 2,
  calendars: 2,
  mascot: 2,
  weather: 2,
  billing: 2,
  stats: 2,
  model: 3,
  search: 3,
  life: 3,
  commands: 4,
  widgets: 5,
  features: 6,
  app: 7,
};

/** Path prefix (relative to web/) of a layer. */
export function layerPath(name) {
  return name === "app" ? "src/app/" : `src/lib/${name}/`;
}

/** The lazily loaded editor (TipTap), inside widgets/ (relative to web/). */
const EDITOR = "^src/lib/widgets/editor/";

/** The service worker (M5c R17), a standalone root built to `/app/sw.js` (relative to web/). */
const SW = "^src/sw/";

/** The page of chillplanner.com (relative to web/), built apart (`vite.chill.config.ts`): the app's own pieces live on it. */
const CHILL = "^src/landing-chill/";

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Regexes (relative to web/) of the only places a module under src/ may live. */
function allowedPaths(layers) {
  const paths = Object.keys(layers).map((name) =>
    name === "features" ? "^src/lib/features/[^/]+/" : `^${escapeRe(layerPath(name))}`,
  );
  paths.push("^src/landing/", CHILL, SW);
  return paths;
}

/**
 * Build dependency-cruiser `forbidden` rules from a layer map.
 * @param {Record<string, number>} layers
 */
export function buildForbiddenRules(layers) {
  const rules = [];
  for (const [name, rank] of Object.entries(layers)) {
    // ui is covered by the stricter, dedicated `ui-is-data-agnostic` rule below.
    if (name === "ui") continue;
    const forbiddenTargets = Object.entries(layers)
      .filter(([other, r]) => other !== name && r >= rank)
      // sync, auth, ui, push and blob share rank 2 but must not import each other either.
      .map(([other]) => `^${escapeRe(layerPath(other))}`);
    if (forbiddenTargets.length === 0) continue;
    rules.push({
      name: `${name}-not-upward`,
      comment: `${name} (rank ${rank}) may import only lower layers`,
      severity: "error",
      from: { path: `^${escapeRe(layerPath(name))}` },
      to: { path: forbiddenTargets.join("|") },
    });
  }
  rules.push({
    name: "no-cross-feature",
    comment: "features never import each other; move shared code down to widgets/ or commands/",
    severity: "error",
    from: { path: "^src/lib/features/([^/]+)/" },
    to: { path: "^src/lib/features/", pathNot: "^src/lib/features/$1/" },
  });
  rules.push({
    name: "ui-is-data-agnostic",
    comment: "ui may import only core",
    severity: "error",
    from: { path: "^src/lib/ui/" },
    to: {
      path: "^src/(lib|app)/",
      pathNot: "^src/lib/(ui|core)/",
    },
  });
  // The editor (TipTap) is a lazy chunk (spec M2c §6.5, §8): `widgets/editor/` is reachable only
  // through a dynamic `import()`, and only it imports `@tiptap/*`, so no static edge can pull
  // TipTap into the app shell. A type-only import (`import type`) has no runtime edge and is allowed.
  // `scripts/check-entry.mjs` checks the same on the built entry chunk.
  rules.push({
    name: "editor-only-dynamic",
    comment: "widgets/editor/ is the lazy editor chunk: load it with a dynamic import(), never a static one",
    severity: "error",
    from: { path: "^src/", pathNot: EDITOR },
    to: { path: EDITOR, dynamic: false, dependencyTypesNot: ["type-only"] },
  });
  rules.push({
    name: "tiptap-only-in-editor",
    comment: "@tiptap/* is imported only inside widgets/editor/ (the lazy editor chunk)",
    severity: "error",
    from: { path: "^src/", pathNot: EDITOR },
    to: { path: "(^|/)@tiptap/", dependencyTypesNot: ["type-only"] },
  });
  // The service worker (M5c A22, R17) is its own program, bundled alone into a classic script: it
  // imports nothing of the app (which would drag the app into the worker), and nothing of the app
  // imports it (`lib/push` registers it by URL). `scripts/check-entry.mjs` checks the built file.
  const swComment = "src/sw/ (the service worker) imports nothing from src/lib, src/app or src/landing, and nothing there imports it";
  rules.push({
    name: "sw-is-standalone",
    comment: swComment,
    severity: "error",
    from: { path: SW },
    to: { path: "^src/(lib|app|landing)/" },
  });
  rules.push({
    name: "sw-is-standalone",
    comment: swComment,
    severity: "error",
    from: { path: "^src/(lib|app|landing)/" },
    to: { path: SW },
  });
  // The page of chillplanner.com shows pieces of the app, so it may import any layer of `src/lib`. Nothing imports it, or its pictures would come into the app.
  rules.push({
    name: "landing-chill-is-a-root",
    comment: "nothing imports src/landing-chill/ (chillplanner.com), and it imports neither the app's shell nor todopia.app's landing",
    severity: "error",
    from: { path: "^src/", pathNot: CHILL },
    to: { path: CHILL },
  });
  rules.push({
    name: "landing-chill-is-a-root",
    comment: "src/landing-chill/ imports src/lib only",
    severity: "error",
    from: { path: CHILL },
    to: { path: "^src/(app|landing|sw)/" },
  });
  // A module outside every registered layer would be unconstrained. dependency-cruiser has no
  // path-only module rule, so cover it from three sides: orphans, outgoing and incoming edges.
  const unregistered = { path: "^src/", pathNot: allowedPaths(layers) };
  const comment =
    "unregistered directory — add it to LAYERS: every module under src/ must live in a " +
    "registered layer, src/lib/features/<name>/, src/app/, src/landing/, src/landing-chill/ or src/sw/";
  rules.push({
    name: "no-unregistered-dir",
    comment,
    severity: "error",
    from: { ...unregistered, orphan: true },
    to: {},
  });
  rules.push({
    name: "no-unregistered-dir",
    comment,
    severity: "error",
    from: unregistered,
    to: {},
  });
  rules.push({
    name: "no-import-of-unregistered-dir",
    comment,
    severity: "error",
    from: {},
    to: unregistered,
  });
  rules.push({
    name: "no-circular",
    severity: "error",
    from: {},
    to: { circular: true },
  });
  return rules;
}
