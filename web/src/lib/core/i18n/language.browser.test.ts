import { expect, it } from "vitest";
import { lang } from "./index";

// The browser projects pin an English browser (`vitest.config.ts` `englishBrowser`), so the English baseline of every
// browser test holds on a machine set to another language.
it("runs the browser tests with an English browser and an English UI", () => {
  expect(navigator.languages[0]).toBe("en-US");
  expect(lang()).toBe("en");
});
