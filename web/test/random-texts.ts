import { seeded } from "../src/lib/life/domain/misc";

// Texts a person might type and nobody would think of, the same ones on every run: letters of several scripts, digits,
// signs, spaces and pictures in any order.
const SIGNS = [..."abcdefghijklmnopqrstuvwxyzÄÖßéñçłøåþабвгдежюяії0123456789::..//--'\"!?()[]{}$€£₽¥%&*+=#@~^_|\\<>  \t日本語한국어हिन्दी", "👨‍👩‍👧", "🌸", "e\u0301", "\u200b", "\u00a0"];

/** `count` lists of up to six such texts, without the ones in which `isBad` finds something. */
export function randomLists(count: number, isBad: RegExp): string[][] {
  const random = seeded(7);
  const below = (n: number) => Math.floor(random() * n);
  const text = () => Array.from({ length: 1 + below(12) }, () => SIGNS[below(SIGNS.length)]!).join("");
  return Array.from({ length: count }, () =>
    Array.from({ length: below(7) }, text).filter((one) => one.trim() !== "" && !isBad.test(one)),
  );
}

/** The same things in another order. */
export function shuffled<T>(things: readonly T[], random: () => number): T[] {
  return things
    .map((thing) => ({ thing, at: random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ thing }) => thing);
}
