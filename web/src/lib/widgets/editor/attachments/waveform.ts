// A voice note's waveform (M5d spec A25): 48 peaks, 0-255, measured while recording and stored on
// the row (`waveform`), drawn as bars by the player and the recorder before any audio loads.

/** The bars of a waveform. */
export const BARS = 48;

/** A bar is never shorter than this (per cent of the player's height): silence still draws a line. */
const FLOOR = 8;

/**
 * `n` peaks (0-255) of a stream of samples: the stream is cut into `n` equal buckets, each bucket's
 * loudest absolute sample is scaled against the loudest bucket, so the loudest reads 255. Fewer
 * samples than buckets repeat samples (still `n` values); silence or no samples is all zeros.
 */
export function peaks(samples: readonly Float32Array[], n = BARS): Uint8Array {
  const out = new Uint8Array(n);
  const flat = samples.length === 1 ? samples[0]! : concat(samples);
  const len = flat.length;
  if (len === 0) return out;
  const loud = new Float32Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * len) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * len) / n));
    let m = 0;
    for (let j = from; j < to; j++) m = Math.max(m, Math.abs(flat[j]!));
    loud[i] = m;
    top = Math.max(top, m);
  }
  if (top > 0) for (let i = 0; i < n; i++) out[i] = Math.round((loud[i]! / top) * 255);
  return out;
}

function concat(parts: readonly Float32Array[]): Float32Array {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** The bar heights (per cent, 8-100) of a stored waveform; a row with none is a flat quiet line. */
export function shape(waveform: Uint8Array | undefined, n = BARS): number[] {
  if (!waveform || waveform.length === 0) return Array<number>(n).fill(FLOOR * 2);
  const p = waveform.length === n ? waveform : peaks([Float32Array.from(waveform, (v) => v / 255)], n);
  return Array.from(p, (v) => Math.max(FLOOR, Math.round((v / 255) * 100)));
}
