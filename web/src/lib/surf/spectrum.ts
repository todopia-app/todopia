// The wind waves of `ripples.ts` as textures. The shader blends two frames of the
// loop; the rider reads the same numbers.
import * as THREE from "three";
import { BANDS, computeRipples, heightOf, N, type RippleData } from "./ripples";

export interface Ripples {
  /** Per band: displacement x, height, displacement s, folding. */
  move: THREE.DataArrayTexture[];
  /** Per band: slope x, slope s, height, folding. */
  slope: THREE.DataArrayTexture[];
  /** Height of the longest band at a point, as the shader's. */
  long(x: number, s: number, t: number): number;
  /** … of the two long ones. */
  height(x: number, s: number, t: number): number;
}

/** The sums, from a worker; here if there can be none. */
export const rippleData = () =>
  new Promise<RippleData>((done) => {
    try {
      const w = new Worker(new URL("./ripples-worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<RippleData>) => (done(e.data), w.terminate());
      w.onerror = () => (done(computeRipples()), w.terminate());
    } catch {
      done(computeRipples());
    }
  });

export function makeRipples({ move, slope, heights }: RippleData): Ripples {
  const tex = (data: Uint16Array<ArrayBuffer>, b: number, aniso: number) => {
    const x = new THREE.DataArrayTexture(data, N, N, BANDS[b]!.frames);
    Object.assign(x, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: aniso, needsUpdate: true });
    // On the GPU it is enough: 24 MB back to the page.
    x.onUpdate = () => ((x.image as { data: unknown }).data = null);
    return x;
  };
  return { move: move.map((d, b) => tex(d, b, 1)), slope: slope.map((d, b) => tex(d, b, 1)), long: (x, s, t) => heightOf(heights, 0, x, s, t), height: (x, s, t) => heightOf(heights, 0, x, s, t) + heightOf(heights, 1, x, s, t) };
}

export const RIPPLES = /* glsl */ `
precision highp sampler2DArray;
vec4 loopTex(sampler2DArray tex, vec2 p, float size, float span, float frames, float t) {
  float n = fract(t / span) * frames, i = floor(n);
  return mix(texture(tex, vec3(p / size, i)), texture(tex, vec3(p / size, mod(i + 1.0, frames))), n - i);
}
vec4 loopLod(sampler2DArray tex, vec2 p, float size, float span, float frames, float t, float lod) {
  float n = fract(t / span) * frames, i = floor(n);
  return mix(textureLod(tex, vec3(p / size, i), lod), textureLod(tex, vec3(p / size, mod(i + 1.0, frames)), lod), n - i);
}
${BANDS.map((b, i) => `#define BAND${i}(tex, p) loopTex(tex, p, ${b.size.toFixed(1)}, ${b.loop.toFixed(1)}, ${b.frames.toFixed(1)}, uTime)\n#define BANDV${i}(tex, p, lod) loopLod(tex, p, ${b.size.toFixed(1)}, ${b.loop.toFixed(1)}, ${b.frames.toFixed(1)}, uTime, lod)`).join("\n")}
`;
