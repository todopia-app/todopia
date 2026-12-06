// UUID helpers. No dependencies. Name-based UUIDv5 and its synchronous SHA-1 are `uuid5.ts`, a lazy chunk.

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** The canonical 8-4-4-4-12 text of 16 raw bytes. */
export function uuidString(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) s += "-";
    s += HEX[b[i]!];
  }
  return s;
}

// UUIDv7, RFC 9562 section 6.2 method 1 (fixed-length dedicated counter): 48-bit unix ms, then a
// 12-bit counter in rand_a, then 62 random bits in rand_b. The counter is seeded randomly (top
// bit clear, leaving headroom) on each new millisecond and incremented within the same one. On
// counter overflow or a backwards clock the timestamp is held/advanced so ids stay strictly
// increasing within this process.
let lastMs = -1;
let counter = 0;

/** Test-only: forget the monotonic state so tests do not depend on each other. */
export function resetUuidv7ForTest(): void {
  lastMs = -1;
  counter = 0;
}

/**
 * Raise the generator so every later id sorts after any id whose timestamp is `ms`, even if the
 * clock has gone backwards since (e.g. across a reload). Call it with the newest timestamp among
 * restored ids. Never lowers the generator. The counter is saturated so the next id in that
 * millisecond rolls over to the following one: ids restored from that millisecond may carry any
 * counter value.
 */
export function uuidv7Floor(ms: number): void {
  const t = Math.floor(ms);
  if (t >= lastMs) {
    lastMs = t;
    counter = 0xfff;
  }
}

export function uuidv7(now: number = Date.now()): string {
  const rnd = new Uint8Array(10);
  crypto.getRandomValues(rnd);
  let ms = Math.floor(now);
  if (ms > lastMs) {
    lastMs = ms;
    counter = ((rnd[8]! << 8) | rnd[9]!) & 0x7ff;
  } else {
    ms = lastMs;
    counter++;
    if (counter > 0xfff) {
      lastMs = ++ms;
      counter = ((rnd[8]! << 8) | rnd[9]!) & 0x7ff;
    }
  }
  const b = new Uint8Array(16);
  // 48-bit big-endian timestamp (avoid 32-bit bitwise ops on large numbers).
  let t = ms;
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = 0x70 | (counter >> 8);
  b[7] = counter & 0xff;
  b[8] = 0x80 | (rnd[0]! & 0x3f);
  for (let i = 1; i < 8; i++) b[8 + i] = rnd[i]!;
  return uuidString(b);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The 16 raw bytes of a UUID string. */
export function uuidBytes(s: string): Uint8Array {
  if (!UUID_RE.test(s)) throw new Error(`invalid uuid: ${JSON.stringify(s)}`);
  const hex = s.replace(/-/g, "");
  const b = new Uint8Array(16);
  for (let i = 0; i < 16; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return b;
}

/** Unix milliseconds encoded in a UUIDv7, or undefined if `id` is not a version-7 UUID. */
export function uuidv7Time(id: string): number | undefined {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return undefined;
  }
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
