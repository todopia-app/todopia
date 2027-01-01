import { describe, expect, it } from "vitest";
import { checkCatalog } from "../../../../scripts/i18n-catalog.mjs";
import type { Catalog } from "./catalog";
import { KEYS } from "./keys.gen";
import { LANGUAGES, localeOf, type LangCode } from "./languages";

// Every catalogue against the texts the code uses (`pnpm i18n:check` prints the same): what it has is right (its
// placeholders, exactly its language's plural forms, no key the UI no longer has), and a finished one lacks nothing.
// A missing entry shows English, so an unfinished language works; take it off this list once it is complete.
const UNFINISHED: readonly LangCode[] = [];

const catalogs = import.meta.glob<{ default: Catalog }>("./catalogs/*.ts", { eager: true });
const catalogOf = (code: LangCode) => catalogs[`./catalogs/${code}.ts`]?.default;

describe("the catalogues", () => {
  it("are one for each language but English", () => {
    expect(Object.keys(catalogs).sort()).toEqual(LANGUAGES.filter((l) => l.code !== "en").map((l) => `./catalogs/${l.code}.ts`).sort());
  });

  for (const { code, name } of LANGUAGES) {
    if (code === "en") continue;
    it(`${name} (${code}) is right${UNFINISHED.includes(code) ? "" : " and complete"}`, () => {
      const { problems, missing } = checkCatalog(KEYS, catalogOf(code)!, localeOf(code));
      expect(problems).toEqual([]);
      if (!UNFINISHED.includes(code)) expect(missing).toEqual([]);
    });
  }

  it("counts what is translated", () => {
    const total = Object.keys(KEYS).length;
    const counts = LANGUAGES.filter((l) => l.code !== "en").map((l) => `${l.code} ${total - checkCatalog(KEYS, catalogOf(l.code)!, localeOf(l.code)).missing.length}`);
    console.info(`i18n: of ${total} texts: ${counts.join(", ")}`);
  });
});
