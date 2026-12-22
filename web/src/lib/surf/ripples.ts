// Wind waves from an ocean spectrum, as loops of tiling pictures (an inverse FFT
// per frame, once, at the start). Only the sums, no three.js: a worker does them (`ripples-worker.ts`).
export interface Band {
  /** Metres a tile covers. */
  size: number;
  /** Seconds the loop lasts. */
  loop: number;
  frames: number;
  /** RMS slope the band is scaled to. */
  slope: number;
  /** Wavelengths it holds, metres. */
  from: number;
  to: number;
}
export const N = 128;
export const BANDS: Band[] = [
  { size: 118, loop: 16, frames: 40, slope: 0.1, from: 7.5, to: 60 },
  { size: 23, loop: 8, frames: 40, slope: 0.135, from: 1.5, to: 7.5 },
  { size: 5.3, loop: 3.2, frames: 26, slope: 0.17, from: 0.13, to: 1.5 },
];

/** In place, radix 2, inverse. */
function fft(re: Float32Array, im: Float32Array, at: number, step: number, cos: Float32Array, sin: Float32Array, rev: Uint8Array) {
  for (let i = 0; i < N; i++) {
    const j = rev[i]!;
    if (j <= i) continue;
    const [a, b] = [at + i * step, at + j * step];
    const [r, m] = [re[a]!, im[a]!];
    re[a] = re[b]!;
    im[a] = im[b]!;
    re[b] = r;
    im[b] = m;
  }
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1;
    const jump = N / len;
    for (let i = 0; i < N; i += len)
      for (let k = 0; k < half; k++) {
        const c = cos[k * jump]!;
        const s = sin[k * jump]!;
        const a = at + (i + k) * step;
        const b = a + half * step;
        const xr = re[b]! * c - im[b]! * s;
        const xi = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
      }
  }
}

export interface RippleData {
  /** Half floats, four a texel. */
  move: Uint16Array<ArrayBuffer>[];
  slope: Uint16Array<ArrayBuffer>[];
  heights: Float32Array<ArrayBuffer>[];
}

const one = new Float32Array(1);
const bits = new Uint32Array(one.buffer);
/** A half float's bits. The numbers here are small: nothing overflows. */
function half(v: number) {
  one[0] = v;
  const b = bits[0]!;
  const sign = (b >>> 16) & 0x8000;
  const e = ((b >>> 23) & 255) - 112;
  if (e <= 0) return e < -10 ? sign : sign | (((b & 0x7fffff) | 0x800000) >>> (14 - e));
  return sign | (e << 10) | ((b >>> 13) & 0x3ff);
}

export function computeRipples(): RippleData {
  const cos = new Float32Array(N / 2);
  const sin = new Float32Array(N / 2);
  const rev = new Uint8Array(N);
  for (let i = 0; i < N / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N);
    sin[i] = Math.sin((2 * Math.PI * i) / N);
  }
  for (let i = 0; i < N; i++) for (let b = 0; b < 7; b++) if (i & (1 << b)) rev[i]! |= 64 >> b;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const heights: Float32Array<ArrayBuffer>[] = [];
  const move: Uint16Array<ArrayBuffer>[] = [];
  const slope: Uint16Array<ArrayBuffer>[] = [];

  BANDS.forEach((band, b) => {
    const M = N * N;
    const [ar, ai, om, kx, ks, inv] = Array.from({ length: 6 }, () => new Float32Array(M)) as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
    const w0 = (2 * Math.PI) / band.loop;
    let sum = 0;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const at = j * N + i;
        const x = ((i < N / 2 ? i : i - N) * 2 * Math.PI) / band.size;
        const y = ((j < N / 2 ? j : j - N) * 2 * Math.PI) / band.size;
        const k = Math.hypot(x, y);
        if (!k || (2 * Math.PI) / k > band.to || (2 * Math.PI) / k < band.from) continue;
        // The wind blows with the waves (towards -s), a little across; short waves go every way.
        const along = (-y * 0.94 + x * 0.34) / k;
        const spread = b === 0 ? along ** 4 * (along > 0 ? 1 : 0.05) + 0.03 : along * along * (along > 0 ? 1 : 0.35) + (b === 1 ? 0.16 : 0.3);
        const amp = Math.sqrt(spread) / (k * k);
        ar[at] = gauss() * amp;
        ai[at] = gauss() * amp;
        om[at] = Math.max(1, Math.round(Math.sqrt(9.81 * k * (1 + (k / 370) ** 2)) / w0)) * w0;
        kx[at] = x;
        ks[at] = y;
        inv[at] = 1 / k;
        sum += (ar[at]! ** 2 + ai[at]! ** 2) * k * k;
      }
    // The real part of a one-sided sum: its variance is half the sum of squares.
    const scale = band.slope / Math.sqrt(sum / 2);
    const F = band.frames;
    const m = new Uint16Array(M * 4 * F);
    const g = new Uint16Array(M * 4 * F);
    const keep = b < 2 ? new Float32Array(M * F) : null;
    const f = Array.from({ length: 7 }, () => [new Float32Array(M), new Float32Array(M)] as const);
    for (let n = 0; n < F; n++) {
      const t = (n / F) * band.loop;
      for (let at = 0; at < M; at++) {
        const p = om[at]! * t;
        const c = Math.cos(p) * scale;
        const s = Math.sin(p) * scale;
        const r = ar[at]! * c + ai[at]! * s;
        const i = ai[at]! * c - ar[at]! * s;
        const [x, y, q] = [kx[at]!, ks[at]!, inv[at]!];
        // Real parts only: h; i k h (slopes); choppy moves -i k/|k| h and their derivatives.
        f[0]![0][at] = r; f[0]![1][at] = i;
        f[1]![0][at] = -x * i; f[1]![1][at] = x * r;
        f[2]![0][at] = -y * i; f[2]![1][at] = y * r;
        f[3]![0][at] = x * q * i; f[3]![1][at] = -x * q * r;
        f[4]![0][at] = y * q * i; f[4]![1][at] = -y * q * r;
        f[5]![0][at] = x * x * q * r; f[5]![1][at] = x * x * q * i;
        f[6]![0][at] = y * y * q * r; f[6]![1][at] = y * y * q * i;
      }
      for (const [re, im] of b < 2 ? f : [f[0]!, f[1]!, f[2]!]) {
        for (let j = 0; j < N; j++) fft(re, im, j * N, 1, cos, sin, rev);
        for (let i = 0; i < N; i++) fft(re, im, i, N, cos, sin, rev);
      }
      for (let at = 0; at < M; at++) {
        const o = (n * M + at) * 4;
        const h = f[0]![0][at]!;
        const fold = b < 2 ? (f[5]![0][at]! + f[6]![0][at]!) * 1 : 0;
        if (keep) {
          keep[n * M + at] = h;
          m[o] = half(f[3]![0][at]!);
          m[o + 1] = half(h);
          m[o + 2] = half(f[4]![0][at]!);
          m[o + 3] = half(fold);
        }
        g[o] = half(f[1]![0][at]!);
        g[o + 1] = half(f[2]![0][at]!);
        g[o + 2] = half(h);
        g[o + 3] = half(fold);
      }
    }
    if (keep) {
      heights.push(keep);
      move.push(m);
    }
    slope.push(g);
  });
  return { move, slope, heights };
}

/** The height of one band at a point, as the shader reads it. Only the first two have one. */
export function heightOf(heights: RippleData["heights"], b: number, x: number, s: number, t: number) {
  const { size, loop, frames } = BANDS[b]!;
  const d = heights[b]!;
  const px = ((x / size) % 1 + 1) % 1 * N - 0.5;
  const py = ((s / size) % 1 + 1) % 1 * N - 0.5;
  const pt = ((t / loop) % 1) * frames;
  const [ix, iy, it] = [Math.floor(px), Math.floor(py), Math.floor(pt)];
  const [fx, fy, ft] = [px - ix, py - iy, pt - it];
  const at = (i: number, j: number, n: number) => d[((it + n) % frames) * N * N + ((iy + j + N) % N) * N + ((ix + i + N) % N)]!;
  const one = (n: number) => (at(0, 0, n) * (1 - fx) + at(1, 0, n) * fx) * (1 - fy) + (at(0, 1, n) * (1 - fx) + at(1, 1, n) * fx) * fy;
  return one(0) * (1 - ft) + one(1) * ft;
}
