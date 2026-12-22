// Full-screen passes and the noise every shader shares.
import * as THREE from "three";

export type Uniforms = Record<string, THREE.IUniform>;
const tri = new THREE.BufferGeometry();
tri.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const fresh: { scene: THREE.Scene; screen: boolean }[] = [];
/** The shaders of the passes made since the last call, compiled beside the page where the browser can: some drivers take seconds. */
export async function compiled(r: THREE.WebGLRenderer, ...more: [THREE.Scene, THREE.Camera][]) {
  const linear = new THREE.WebGLRenderTarget(1, 1);
  const all = fresh.splice(0).map(({ scene, screen }) => (r.setRenderTarget(screen ? null : linear), r.compileAsync(scene, flat)));
  r.setRenderTarget(linear);
  for (const [scene, camera] of more) all.push(r.compileAsync(scene, camera));
  r.setRenderTarget(null);
  await Promise.all(all);
  linear.dispose();
}
/** Runs once the GPU is done with all it was given: ms from the call. */
export async function finished(r: THREE.WebGLRenderer, from = performance.now()) {
  const gl = r.getContext() as WebGL2RenderingContext;
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  while (sync && !gl.isContextLost() && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) await new Promise((d) => setTimeout(d, 1));
  gl.deleteSync(sync);
  return performance.now() - from;
}

/** A shader drawn over a whole target; `screen`: over the page's canvas. */
export function pass(fragmentShader: string, uniforms: Uniforms, blending: THREE.Blending = THREE.NoBlending, screen = false) {
  const material = new THREE.ShaderMaterial({
    vertexShader: "varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader, uniforms, depthTest: false, depthWrite: false, blending, toneMapped: false,
    // Custom is "over", premultiplied.
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(tri, material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  fresh.push({ scene, screen });
  return {
    uniforms,
    draw(r: THREE.WebGLRenderer, to: THREE.WebGLRenderTarget | null, layer = 0) {
      r.setRenderTarget(to, layer);
      r.render(scene, flat);
    },
    dispose: () => material.dispose(),
  };
}

export const NOISE = /* glsl */ `
float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
vec3 hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + 1.0), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= 0.5; } return s; }
float ridged(vec2 p) { float a = 0.5, s = 0.0, w = 1.0; for (int i = 0; i < 6; i++) { float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0); n *= n * w; w = clamp(n * 1.6, 0.0, 1.0); s += a * n; p = mat2(1.6, 1.2, -1.2, 1.6) * p + 1.7; a *= 0.5; } return s; }
`;
