// Fractional ordering keys. Base-62 digits in ASCII order (0-9A-Za-z), compared by code units
// (plain `<`), never localeCompare. Validity matches the server's IsValidSortKey: non-empty,
// only [0-9A-Za-z], and not ending in '0' (so every key has a strictly smaller and larger
// neighbour). Keys are fractions: "a" < "a1" < "b". Midpoint algorithm after D. Greenspan.

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

export function isValidKey(k: string): boolean {
  return /^[0-9A-Za-z]*[1-9A-Za-z]$/.test(k);
}

/** Midpoint of fractions a < b; a is "" for the lower bound, b is null for the upper bound. */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Strip the common prefix (a is implicitly padded with zeros).
    let n = 0;
    while (n < b.length && (a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a ? DIGITS.indexOf(a[0]!) : 0;
  const digitB = b !== null ? DIGITS.indexOf(b[0]!) : BASE;
  if (digitB - digitA > 1) {
    return DIGITS[Math.round(0.5 * (digitA + digitB))]!;
  }
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[digitA]! + midpoint(a.slice(1), null);
}

/** Smallest-step successor: a valid key > a, growing by about one character per 61 calls. */
function after(a: string): string {
  if (a === "") return "V";
  const d = DIGITS.indexOf(a[0]!);
  if (d < BASE - 1) return DIGITS[d + 1]!;
  // Start a new trailing digit at the low end so each added character buys 61 more steps.
  return a[0]! + (a.length === 1 ? "1" : after(a.slice(1)));
}

/** Valid key < b (b valid), stepping one digit at a time. */
function before(b: string): string {
  const d = DIGITS.indexOf(b[0]!);
  if (d > 1) return DIGITS[d - 1]!;
  if (d === 1) return b.length > 1 ? "1" : "0z";
  return "0" + before(b.slice(1)); // d === 0, so b has a nonzero tail
}

/** A valid key strictly between a and b (null = unbounded). Throws if a >= b or an input is invalid. */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null && !isValidKey(a)) throw new Error(`invalid sort key: ${JSON.stringify(a)}`);
  if (b !== null && !isValidKey(b)) throw new Error(`invalid sort key: ${JSON.stringify(b)}`);
  if (a !== null && b !== null && a >= b) throw new Error(`keyBetween: ${a} >= ${b}`);
  if (b === null) return after(a ?? "");
  if (a === null) return before(b);
  return midpoint(a, b);
}

export function compareOrder(
  a: { sortKey: string; id: string },
  b: { sortKey: string; id: string },
): number {
  if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/**
 * n strictly increasing valid keys spread evenly over the key space, each as short as n allows
 * (at most ceil(log62(n + 1)) characters). Deterministic for a given n, so two devices
 * rebalancing the same order compute the same keys. Key i is the base-62 fraction
 * floor(i * 62^L / (n + 1)) / 62^L with L the smallest length that has room for n keys; the
 * step is at least one unit, so the keys are distinct, and trailing zeros are dropped to keep
 * them valid.
 */
export function evenKeys(n: number): string[] {
  if (n <= 0) return [];
  let len = 1;
  while (BASE ** len < n + 1) len++;
  const span = BASE ** len;
  const keys: string[] = [];
  for (let i = 1; i <= n; i++) {
    let v = Math.floor((i * span) / (n + 1));
    let key = "";
    for (let d = 0; d < len; d++) {
      key = DIGITS[v % BASE]! + key;
      v = Math.floor(v / BASE);
    }
    keys.push(key.replace(/0+$/, ""));
  }
  return keys;
}
