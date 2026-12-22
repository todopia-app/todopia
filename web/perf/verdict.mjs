/** Under this a difference is not worth a verdict, however quiet the machine (ADR 0091). */
const FLOOR = 0.1;

/** Milliseconds of the base, of its second page, and of the change. @typedef {{ base: number[], again: number[], change: number[] }} Samples */

/** @param {number[]} xs */
export function median(xs) {
  if (xs.length === 0) throw new Error("no samples");
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? /** @type {number} */ (s[mid]) : (/** @type {number} */ (s[mid - 1]) + /** @type {number} */ (s[mid])) / 2;
}

/**
 * What this machine invents, as a share: how far the two pages of the base lie apart, or, when they agree by luck, how far
 * medians of samples this scattered may lie apart by chance (four standard errors, from the median absolute deviation: the tails are heavier than a bell).
 * @param {Samples} samples
 */
export function noiseOf({ base, again, change }) {
  const [low, high] = /** @type {[number, number]} */ ([median(base), median(again)].sort((x, y) => x - y));
  if (!low) throw new Error("no time was measured");
  const off = [base, again, change].flatMap((xs) => xs.map((x) => Math.abs(x / median(xs) - 1)));
  const error = 1.2533 * 1.4826 * median(off) * Math.sqrt(1 / (base.length + again.length) + 1 / change.length);
  return Math.max(high / low - 1, 4 * error);
}

/**
 * @param {number[]} base @param {number[]} change milliseconds @param {number} noise a share (`noiseOf`)
 * @returns {{ word: "slower" | "faster" | "same", percent: number }}
 */
export function verdict(base, change, noise) {
  const [from, to] = [median(base), median(change)];
  if (!from) throw new Error("no time was measured");
  const by = to / from - 1;
  return { word: Math.abs(by) <= Math.max(noise, FLOOR) ? "same" : by > 0 ? "slower" : "faster", percent: Math.round(by * 100) };
}

/**
 * The samples of all rounds, each round brought to the pace of the whole: a laptop that slows down between two rounds
 * slows all three pages alike, so a round's own median says how fast the machine was.
 * @param {Samples[]} rounds @returns {Samples}
 */
export function levelled(rounds) {
  const pace = rounds.map((r) => median([...r.base, ...r.again, ...r.change]));
  const whole = median(pace);
  const all = (/** @type {keyof Samples} */ which) => rounds.flatMap((r, i) => r[which].map((ms) => (ms * whole) / /** @type {number} */ (pace[i])));
  return { base: all("base"), again: all("again"), change: all("change") };
}

/** The numbers of some rounds. @param {Samples[]} rounds */
function sum(rounds) {
  const samples = levelled(rounds);
  const bases = [...samples.base, ...samples.again];
  const noise = noiseOf(samples);
  return { base: median(bases), change: median(samples.change), noise, ...verdict(bases, samples.change, noise) };
}

/** Which way the change lies off the base by half the floor or more: 1, −1, or 0 for neither. @param {Samples[]} rounds */
const lean = (rounds) => {
  const { base, change } = sum(rounds);
  return Math.abs(change / base - 1) < FLOOR / 2 ? 0 : Math.sign(change - base);
};

/** The first set of rounds shows enough of a difference to take a second one. @param {Samples[]} first */
export const leans = (first) => lean(first) !== 0;

/**
 * The verdict on a scenario, on all its samples. A difference counts only when both sets of rounds lean its way: one that
 * does not come again was chance.
 * @param {Samples[]} first @param {Samples[]} [second] taken when the first `leans`
 */
export function judge(first, second) {
  const all = sum([...first, ...(second ?? [])]);
  const again = second !== undefined && lean(first) === lean(second) && lean(first) === (all.word === "slower" ? 1 : -1);
  return { ...all, word: again ? all.word : /** @type {const} */ ("same") };
}
