// What the board leaves on the water: a picture of the sea around the rider that
// scrolls with it and fades. r foam, g air under the surface.
import * as THREE from "three";
import { pass } from "./gpu";

const FADE = /* glsl */ `
varying vec2 vUv; uniform sampler2D uLast; uniform vec2 uShift; uniform float uDt;
void main() { vec2 q = vUv + uShift; vec2 in2 = step(abs(q - 0.5), vec2(0.498)); vec4 c = texture2D(uLast, q); vec2 o = vec2(1.6 / 1024.0, 0.0);
  // It spreads as it ages.
  vec4 m = (texture2D(uLast, q + o) + texture2D(uLast, q - o) + texture2D(uLast, q + o.yx) + texture2D(uLast, q - o.yx)) * 0.25;
  c = mix(c, m, clamp(uDt * 11.0, 0.0, 0.5)) * in2.x * in2.y;
  c.r *= exp(-uDt * 0.2); c.r = max(0.0, c.r - uDt * 0.03); c.g *= exp(-uDt * 0.5); c.g = max(0.0, c.g - uDt * 0.02); gl_FragColor = c; }`;

export function makeWake(r: THREE.WebGLRenderer, span = 150, size = 1024) {
  const make = () => new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false });
  let [a, b] = [make(), make()];
  const fade = pass(FADE, { uLast: { value: null }, uShift: { value: new THREE.Vector2() }, uDt: { value: 0 } });
  // The stamps of one step: soft quads along the path.
  const MAX = 64;
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  const turn = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  geo.setAttribute("aAt", at);
  geo.setAttribute("aTurn", turn);
  const ink = new THREE.ShaderMaterial({
    vertexShader: "attribute vec4 aAt, aTurn; varying vec2 vQ; varying vec4 vI; void main() { vQ = position.xy; vI = aTurn; vec2 q = position.xy * aAt.zw; vec2 d = aTurn.xy; q = vec2(q.x * d.y + q.y * d.x, -q.x * d.x + q.y * d.y); gl_Position = vec4(aAt.xy + q, 0.0, 1.0); }",
    // Ridges at both edges, air between them; a burst (z < 0) is round.
    fragmentShader: "varying vec2 vQ; varying vec4 vI; void main() { float along = 1.0 - smoothstep(0.3, 1.0, abs(vQ.y)); float x = abs(vQ.x); float edge = smoothstep(0.2, 0.62, x) * (1.0 - smoothstep(0.66, 1.0, x)); float r = length(vQ); float ball = 1.0 - smoothstep(0.1, 1.0, r); vec2 v = vI.z > 0.0 ? vec2((edge + 0.32 * (1.0 - smoothstep(0.3, 1.0, x))) * along * vI.z, (1.0 - smoothstep(0.3, 1.0, x)) * along * vI.w) : vec2(ball * -vI.z, ball * vI.w); gl_FragColor = vec4(v, 0.0, 1.0); }",
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, ink);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const cam = new THREE.Camera();
  const uniform: THREE.IUniform = { value: a.texture };
  let n = 0;
  let [cx, cs] = [0, 0];
  const px = span / size;
  return {
    uniform,
    /** Centre and span, for the shader. */
    place: new THREE.Vector3(0, 0, span),
    /** `foam` below 0 is a round burst. Directions are (sin, cos) of the heading. */
    stamp(x: number, s: number, wide: number, long: number, dx: number, ds: number, foam: number, air: number) {
      if (n >= MAX) return;
      at.setXYZW(n, x, s, wide, long);
      turn.setXYZW(n++, dx, ds, foam, air);
    },
    step(dt: number, x: number, s: number) {
      const [nx, ns] = [Math.round(x / px) * px, Math.round(s / px) * px];
      fade.uniforms.uLast!.value = a.texture;
      (fade.uniforms.uShift!.value as THREE.Vector2).set((nx - cx) / span, (ns - cs) / span);
      fade.uniforms.uDt!.value = dt;
      [cx, cs] = [nx, ns];
      this.place.set(cx, cs, span);
      fade.draw(r, b);
      for (let i = 0; i < n; i++) {
        at.setXYZW(i, ((at.getX(i) - cx) / span) * 2, ((at.getY(i) - cs) / span) * 2, (at.getZ(i) / span) * 2, (at.getW(i) / span) * 2);
      }
      if (n) {
        at.needsUpdate = turn.needsUpdate = true;
        geo.instanceCount = n;
        const auto = r.autoClear;
        r.autoClear = false;
        r.setRenderTarget(b);
        r.render(scene, cam);
        r.autoClear = auto;
      }
      n = 0;
      [a, b] = [b, a];
      uniform.value = a.texture;
    },
    clear() {
      for (const t of [a, b]) {
        r.setRenderTarget(t);
        r.setClearColor(0, 0);
        r.clear();
      }
      r.setRenderTarget(null);
    },
    dispose() {
      a.dispose();
      b.dispose();
      geo.dispose();
      ink.dispose();
      fade.dispose();
    },
  };
}
