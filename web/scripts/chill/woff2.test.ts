import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { cutFont, lettersOf } from "./woff2.mjs";

const korean = readFileSync(resolve(import.meta.dirname, "../../node_modules/@fontsource/gowun-batang/files/gowun-batang-korean-700-normal.woff2"));

it("a cut font has the letters it was cut to, is small, and can be cut again to the same", () => {
  const missing: string[] = [];
  const cut = cutFont(korean, "가나다나葉", (letter: string) => missing.push(letter));
  expect([...lettersOf(cut)].map((code) => String.fromCodePoint(code as number)).sort()).toEqual(["가", "나", "다"]);
  expect(missing).toEqual(["葉"]);
  expect(cut.length).toBeLessThan(korean.length / 20);
  expect(cutFont(cut, "가나다")).toEqual(cut);
});
