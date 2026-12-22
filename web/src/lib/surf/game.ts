// The surf: the mascot rides out at breaking waves, carves on the flat, climbs the face, flies off the lip, flips, spins,
// tucks, lands; or hides in the tube. The parts of the picture are the other files here.
import * as THREE from "three";
import { compiled, finished } from "./gpu";
import { makeLens } from "./lens";
import { firstDraw, makeGovernor, LEVELS } from "./quality";
import { makeRider } from "./rider";
import { makeRocks, NEAREST, type Rock, rockHeight, rocksAround } from "./rocks";
import { makeSea } from "./sea";
import { makeDome, makeSky, SUN } from "./sky";
import { makeRipples, rippleData, type Ripples } from "./spectrum";
import { isDark } from "./splash";
import { AHEAD, G, leaves, makeHull, POP, soar } from "./hull";
import { makeSpray } from "./spray";
import { breaking, crest, curtain, GAP, PEEL, peelWay, SPEED, swell, tall } from "./swell";
import { TAU, trick } from "./trick";
import { makeWake } from "./wake";
import { makeWhitewater } from "./whitewater";

export interface SurfHooks {
  score(points: number): void;
  /** The run ended, and why. */
  over(why: string): void;
  /** It is drawn from now on (true); it cannot be, or no longer (false): the page shows its picture. */
  ready(on: boolean): void;
  /** Something worth points was done: its name and what it brought. */
  done(title: string): void;
}
export interface Surf {
  restart(): void;
  dispose(): void;
}
export type StartSurf = (el: HTMLElement, hooks: SurfHooks) => Surf;

/** Where the page's picture was taken (`public/app/surf/poster-*.webp`, `scripts/surf-poster.mjs`): the first ride begins there. */
const MOMENT = { x: 299, s: 199, head: -1.16, time: 73.1, seed: 25 };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const near = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);
/** An angle within half a turn of 0. */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const j = (v: number) => (Math.random() - 0.5) * 2 * v;

export const startSurf: StartSurf = (el, hooks) => {
  const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  r.setPixelRatio(1);
  r.domElement.style.cssText = "display:block;width:100%;height:100%";
  el.append(r.domElement);
  const camera = new THREE.PerspectiveCamera(58, 1, 0.4, 40000);
  const scene = new THREE.Scene();
  const lens = makeLens(r);
  const sky = makeSky(r);
  const wake = makeWake(r);
  const spray = makeSpray(r, lens.uDepth, lens.view, sky.noise);
  const white = makeWhitewater(sky.noise, sky.target.texture, lens.uDepth);
  const reef = makeRocks(sky.noise);
  scene.add(reef.group);
  let ripples: Ripples | null = null;
  const sums = rippleData();
  let sea: ReturnType<typeof makeSea> | null = null;
  const rider = makeRider(r, isDark());
  scene.add(rider.quad);
  const place = new THREE.Group();
  const tilt = new THREE.Group();
  const turn = new THREE.Group();
  // Turns are about the middle of the body, not the board.
  turn.position.y = 0.62;
  rider.root.position.y = -0.62;
  turn.add(rider.root);
  tilt.add(turn);
  place.add(tilt);
  place.scale.setScalar(1.0);
  scene.add(place);
  const sun = new THREE.DirectionalLight(0xffd9a4, 4.2);
  sun.position.copy(SUN).multiplyScalar(100);
  const fill = new THREE.HemisphereLight(0xbfdcf5, 0x1f6f7c, 0.85);
  scene.add(sun, sun.target, fill);

  // ---- state ----
  let time = 0;
  let [x, s, y] = [0, 0, 0];
  let head = 0;
  let turning = 0;
  let v = 19;
  let [driftX, driftS] = [0, 0];
  let vy = 0;
  let air = false;
  let airFor = 0;
  /** Thrown harder by a push of the legs, m/s. */
  let thrown = 0;
  /** 1 on the water … 0 in the air, and how far its nose is up or down in the air: neither may jump. */
  let [wet, climb] = [1, 0];
  let [flip, spin, flipV, spinV] = [0, 0, 0, 0];
  let stance = 0;
  let [grab, held, hold] = [0, 0, 0];
  let combo = 0;
  let score = 0;
  let over = false;
  let lost = 0;
  let told = false;
  /** Why it ended. */
  let why = "";
  /** A wave has it: it goes with the wave. */
  let swept = 0;
  /** Seconds and waves of this run; both make the next ones harder. */
  let rode = 0;
  let wave = 0;
  let seed = 1;
  let from = { x: 0, s: 0 };
  let rocks: (Rock & { d: number })[] = [];
  const passed = new Map<string, number>();
  /** 0 at the start … 1: faster, stricter landings, more reef. */
  const tough = () => 1 - Math.exp(-rode / 55);
  let tube = 0;
  let crouch = 0.3;
  let bend = 0;
  let shake = 0;
  let slow = 1;
  /** The page's picture moves slowly; the ride takes over at that pace and comes up to speed. */
  let pace = 1;
  const cam = { yaw: 0, y: 6, x: 0, s: -10, look: 1, roll: 0, back: 9.5 };
  const nrm = new THREE.Vector3(0, 1, 0);
  const wreck = { x: 0, y: 0, s: 0, vx: 0, vy: 0, vs: 0 };

  // ---- input ----
  let steer = 0;
  let press: { x: number; y: number; dx: number; dy: number; at: number } | null = null;
  const keys = new Set<string>();
  // Until someone plays, and when they have gone back to the form, it rides by itself, at half the frames, and nothing counts.
  let engaged = false;
  let left = Infinity;
  const tell = (n: number) => engaged && hooks.score(n);
  const say = (title: string) => engaged && hooks.done(title);
  const engage = () => {
    left = Infinity;
    if (engaged || !ready) return;
    engaged = true;
    if (over) return restart();
    score = combo = rode = tube = steer = 0;
    from = { x, s };
    passed.clear();
    tell(0);
  };
  const typing = (e: Event) => !!(e.target as Element).closest?.("input, button, a, textarea");
  const point = (e: PointerEvent) => {
    const b = el.getBoundingClientRect();
    if (press) {
      press.dx = clamp((e.clientX - press.x) / (b.height * 0.16), -1, 1);
      press.dy = clamp((e.clientY - press.y) / (b.height * 0.16), -1, 1);
    }
    // The middle keeps the course, the sides turn: the further out, the tighter, all the way round.
    const p = clamp(((e.clientX - b.left) / b.width - 0.5) * 2.4, -1, 1);
    steer = Math.sign(p) * Math.max(0, (Math.abs(p) - 0.1) / 0.9) ** 1.3;
  };
  const NAMES: Record<string, string> = { ArrowLeft: "l", KeyA: "l", ArrowRight: "r", KeyD: "r", ArrowUp: "u", KeyW: "u", ArrowDown: "d", KeyS: "d", Space: "g" };
  const on: [EventTarget, string, (e: never) => void][] = [
    [el, "pointermove", (e: PointerEvent) => (engage(), point(e))],
    [el, "pointerleave", () => !press && ((steer = 0), (left = performance.now()))],
    [el, "pointerdown", (e: PointerEvent) => {
      if (e.button !== 0) return;
      engage();
      point(e);
      press = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, at: performance.now() };
      el.setPointerCapture?.(e.pointerId);
    }],
    [window, "pointerup", () => (press = null)],
    [window, "pointercancel", () => (press = null)],
    [window, "blur", () => ((press = null), keys.clear(), sleep())],
    [window, "focus", () => wake_()],
    [el, "pointerenter", () => wake_()],
    [window, "keydown", (e: KeyboardEvent) => {
      const k = NAMES[e.code];
      if (!k || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      if (!over) engage();
      keys.add(k);
    }],
    [r.domElement, "webglcontextlost", () => !gone && stop()],
    [window, "keyup", (e: KeyboardEvent) => keys.delete(NAMES[e.code] ?? "")],
  ];
  for (const [to, type, f] of on) to.addEventListener(type, f as EventListener);

  const billow = (px: number, ps: number) => swell(px, ps, time).h;
  const surface = (px: number, ps: number) => billow(px, ps) + (ripples ? ripples.height(px, ps, time) : 0);
  const hull = makeHull(billow, (px, ps) => (ripples ? ripples.long(px, ps, time) : 0));

  const restart = () => {
    // Begin on the flat, where this wave and the next stay open the longest: two waves peel opposite ways, so not every pair has such a place.
    const first = Math.floor((s + SPEED * time) / GAP) + 1;
    let [k, pick, open] = [first, 0, -1e9];
    for (let q = first; q < first + 4; q++) for (let px = -PEEL; px < PEEL; px += 6) {
      const [a, b] = [breaking(px, q, time + 3).m, breaking(px, q + 1, time + 7.5).m];
      // Near enough to the curl to see it, far enough to live.
      const good = Math.min(a, b + 15) - Math.max(0, a - 85) * 2;
      if (good > open) [k, pick, open] = [q, px, good];
    }
    s = (k + 0.5) * GAP - SPEED * time - 78;
    x = pick;
    hull.start(x, s);
    y = hull.height(x, s, 0);
    head = turning = driftX = driftS = vy = airFor = flip = spin = flipV = spinV = stance = grab = held = combo = score = lost = tube = bend = shake = 0;
    v = 19;
    rode = swept = 0;
    why = "";
    wave = Math.floor((s + SPEED * time) / GAP - 0.5);
    seed = Math.random() * 50;
    from = { x, s };
    passed.clear();
    air = over = told = false;
    press = null;
    slow = wet = 1;
    climb = 0;
    rider.board.position.set(0, 0, 0);
    rider.board.rotation.set(0, 0, 0);
    rider.person.position.set(0, 0, 0);
    rider.person.rotation.set(0, 0, 0);
    Object.assign(cam, { yaw: 0, x, s: s - 10, y: y + 4, look: y + 2, roll: 0, back: 9.5 });
    wake.clear();
    spray.clear();
    white.cut();
    lens.cut();
    tell(0);
  };

  /** A splash: most of the water slow and low, a little of it fast and far; the faster the finer. */
  const burst = (n: number, power: number, vx: number, vs: number) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const q = Math.random() ** 1.6;
      const p = power * (0.16 + q * 1.05);
      const [out, lift] = [p * (0.3 + Math.random() * 0.4), p * (0.4 + Math.random() * 0.65)];
      const keep = 0.3 + Math.random() * 0.3;
      const throw_ = [x + Math.cos(a) * 0.55, y + 0.1, -s + Math.sin(a) * 0.55, vx * keep + Math.cos(a) * out, lift, -vs * keep + Math.sin(a) * out] as const;
      spray.add(...throw_, mix(0.5, 0.38, q) * (0.6 + Math.random() * 0.8), 0.28 + q * 0.35 + Math.random() * 0.45, 0.62 + q * 0.2, true);
      if (i % 3 === 0) spray.add(x + Math.cos(a) * 0.5, y + 0.1, -s + Math.sin(a) * 0.5, vx * keep + Math.cos(a) * out * 0.6, lift * 0.6, -vs * keep + Math.sin(a) * out * 0.6, 0.5 + Math.random() * 0.8, 0.35 + Math.random() * 0.5, 0.11);
      for (let k = 0; k < 6; k++) spray.bead(throw_[0] + j(0.2), throw_[1] + j(0.1), throw_[2] + j(0.2), throw_[3] * 1.1 + j(1.2), lift * (0.8 + Math.random() * 0.6), throw_[5] * 1.1 + j(1.2), 0.009 + Math.random() ** 4 * 0.036, 0.6 + Math.random() * 0.8);
    }
  };

  const fall = (reason: string, carried = false) => {
    if (over) return;
    over = true;
    air = false;
    why = reason;
    swept = carried ? 1 : 0;
    lost = 0.001;
    Object.assign(wreck, { x: 0, y: 0, s: 0, vx: j(3), vy: 5 + Math.random() * 2, vs: 3 });
    shake = 1;
    press = null;
    burst(120, 11, v * Math.sin(head), v * Math.cos(head));
    lens.drop(26, 1.4);
    wake.stamp(x, s, 3.6, 3.6, 0, 1, -1.2, 1);
    if (carried) {
      // Thrown back over the board and held down.
      Object.assign(wreck, { vx: j(4), vy: 2.5, vs: -5 });
      burst(160, 15, 0, -SPEED);
      lens.drop(40, 1.7);
      v = 3;
    }
  };

  /** The thrown lip comes down on it. Its head is this high. */
  const HEAD = 1.2;
  const buried = () => {
    const { u, k } = swell(x, s, time);
    const sheet = curtain(x, k, time, 0.2 - u);
    return sheet !== null && y + HEAD > sheet - 0.25 && y < sheet + 0.35;
  };
  /** Fresh white water; old foam only slows. */
  const churned = () => {
    const { u, k } = swell(x, s, time);
    const { m, broken } = breaking(x, k, time);
    return u > -19 && u < 1 && broken > 0.5 && m > -70;
  };
  const stranded = () => {
    for (const q of rocks) {
      if (q.d > 40) break;
      const d = Math.hypot(q.x - x, q.s - s);
      if (d < q.r + 0.25 && y < rockHeight(q, Math.max(0, d - 0.25)) + 0.1) return true;
      // Close by, or over the top: worth something, once.
      if (d < q.r + 2.6) passed.set(q.key, air && d < q.r ? 2 : Math.max(1, passed.get(q.key) ?? 0));
      else if (d > q.r + 4 && (passed.get(q.key) ?? 0) > 0) {
        const over_ = passed.get(q.key) === 2;
        passed.set(q.key, 0);
        const points = over_ ? 150 : 50;
        score += points;
        tell(score);
        say(`${over_ ? "Over the reef" : "Close call"} +${points}`);
      }
    }
    return false;
  };
  const survive = (dt: number) => {
    rode += dt;
    const n = Math.floor((s + SPEED * time) / GAP - 0.5);
    if (n > wave) {
      wave = n;
      score += 20;
      tell(score);
    }
  };

  const land = (hard: number) => {
    if (airFor < 0.3) return;
    const flips = Math.round(flip / TAU);
    const halves = Math.round(spin / Math.PI);
    const off = Math.max(Math.abs(flip - flips * TAU) / (1.05 - tough() * 0.3), Math.abs(spin - halves * Math.PI) / (0.95 - tough() * 0.25));
    if (off > 1) return fall("You came down wrong");
    if (churned()) return fall("You landed in the white water", true);
    const done = trick(flip, spin, held, hold);
    burst(34 + hard * 2.6, 4 + hard * 0.32, v * Math.sin(head), v * Math.cos(head));
    lens.drop(4 + Math.round(hard * 0.5));
    wake.stamp(x, s, 1.6 + hard * 0.07, 1.8 + hard * 0.09, 0, 1, -1, 1);
    shake = clamp(hard / 36, 0.1, 0.55);
    crouch = 1;
    rider.board.updateMatrix();
    if (done.points) {
      combo = Math.min(5, combo + 1);
      const points = done.points * combo;
      score += points;
      tell(score);
      say(`${done.name} +${points}${combo > 1 ? ` (x${combo})` : ""}`);
      v += 3;
    } else combo = 0;
    stance = (((stance + halves * Math.PI) % TAU) + TAU) % TAU;
    flip -= flips * TAU;
    spin -= halves * Math.PI;
    grab = held = 0;
  };

  // ---- how much is drawn ----
  let level = 1;
  /** Less than 1 when even the lowest level is late. */
  let squeeze = 1;
  let scale = 1;
  const size = () => {
    const { clientWidth: w, clientHeight: h } = el;
    if (!w || !h) return;
    const full = Math.min(devicePixelRatio, 1.5);
    scale = full * Math.min(1, Math.sqrt((LEVELS[level]!.pixels * squeeze) / (w * h * full * full)));
    r.setSize(w * scale, h * scale, false);
    lens.size(w * scale, h * scale);
    camera.aspect = w / h;
    lens.cut();
    white.cut();
  };
  /** three.js sets it only with the picture's data, which is gone by then. */
  const filter = (n: number) => {
    const gl = r.getContext() as WebGL2RenderingContext;
    const e = gl.getExtension("EXT_texture_filter_anisotropic");
    if (!e || !ripples) return;
    for (const t of ripples.slope) {
      r.initTexture(t);
      r.state.bindTexture(gl.TEXTURE_2D_ARRAY, (r.properties.get(t) as { __webglTexture: WebGLTexture }).__webglTexture);
      gl.texParameterf(gl.TEXTURE_2D_ARRAY, e.TEXTURE_MAX_ANISOTROPY_EXT, n);
    }
  };
  const draw = (n: number) => {
    level = n;
    const q = LEVELS[n]!;
    lens.quality(q.samples, q.blur);
    white.quality(q.foam);
    rider.size(q.rider);
    filter(q.filter);
    sea?.mesh(q.mesh);
    size();
  };
  draw(1);
  const ro = new ResizeObserver(size);
  ro.observe(el);
  const governor = makeGovernor();
  /** True when there is nothing left to take away. */
  const late = (real: number) => {
    if (!engaged) return false;
    const next = governor.frame(real, level, squeeze);
    if (next === "stop") return true;
    if (next) {
      squeeze = next.squeeze;
      if (next.level === level) size();
      else draw(next.level);
    }
    return false;
  };

  /** Its own way: to the open side of the wave ahead, round the rocks. */
  const pilot = () => {
    const { u, k } = swell(x, s, time);
    const n = u < 0 ? k : k + 1;
    const to = (n + 0.5) * GAP + crest(x, n) - s - SPEED * time;
    const m = breaking(x, n, time).m - (9 * to) / 27;
    let want = m < 62 ? (m < -50 ? -1.2 : 1.2) * peelWay(n) : 0.35 * Math.sin(time * 0.5);
    for (const q of rocks.slice(0, 3)) if (q.s - s > -2 && q.s - s < 45 && Math.abs(q.x - x) < q.r + 4) want += q.x > x ? -0.6 : 0.6;
    steer = clamp((want - head) * 1.6, -1, 1);
  };
  const water = (dt: number) => {
    if (!engaged) pilot();
    survive(dt);
    const { u, k } = swell(x, s, time);
    const { lip, broken } = breaking(x, k, time);
    const wish = (keys.has("l") ? -1 : 0) + (keys.has("r") ? 1 : 0) || steer;
    turning = mix(turning, wish * 2.1, near(dt, 6));
    head = wrap(head + turning * dt);
    const [sx, cs] = [Math.sin(head), Math.cos(head)];
    const e = 0.8;
    const gx = (billow(x + e, s) - billow(x - e, s)) / (2 * e);
    const gs = (billow(x, s + e) - billow(x, s - e)) / (2 * e);
    const charge = keys.has("g") || !!press;
    // Going their way, the waves carry it: it overtakes them as fast as it meets them coming out.
    const along = Math.max(0, -cs);
    v += ((19.5 + tough() * 8.5 + along * SPEED * 1.5 + (charge ? 1.5 : 0) - v) * 0.9 - G * (gx * sx + gs * cs) * 0.34 * (1 - along * 0.5)) * dt;
    v = clamp(v * (1 - broken * dt * 0.7), 11 + along * 9, 40);
    driftX += (-G * gx * 0.55 - driftX) * dt;
    driftS += (-G * gs * 0.6 * (1 - along * 0.8) - driftS) * dt;
    const [vx, vs] = [v * sx + driftX, v * cs + driftS];
    x += vx * dt;
    s += vs * dt;
    time += dt;
    hull.step(x, s, dt);
    const h = hull.height(x, s, head);
    const rise = (h - y) / dt;
    const fly = y + vy * dt - 0.5 * G * dt * dt;
    // Coming from behind a wave: off its crest, over the drop.
    const drop = cs < -0.5 && u > -5 && u < 3 && vy > -4;
    const up_ = Math.max(vy, POP);
    const gap = () => y + up_ * AHEAD - 0.5 * G * AHEAD * AHEAD - swell(x + vx * AHEAD, s + vs * AHEAD, time + AHEAD).h - hull.lift.x;
    if (drop ? fly > h + 0.03 : cs > -0.5 && leaves(vy, rise, gap())) {
      vy = drop ? Math.max(vy, 0) + 4.6 : up_;
      air = true;
      airFor = 0;
      y = Math.max(fly, h);
      thrown = charge ? 1.6 : 0;
      flip = spin = flipV = spinV = grab = held = 0;
      if (press) Object.assign(press, { x: press.x + press.dx, dx: 0, dy: 0 });
      lens.drop(3);
      // The board takes water off the crest with it: a torn tail after it, wider the further it is left behind.
      for (let i = 0; i < 120; i++) {
        const q = Math.random();
        const [keep, side] = [0.95 - q * 0.6, j(0.5 + q * 4)];
        const throw_ = [x - sx * q * 1.6 + j(0.35), y - q * 0.5 + 0.1, -(s - cs * q * 1.6) + j(0.35), vx * keep + side * cs, vy * (keep - 0.05) + j(0.8), -(vs * keep - side * sx)] as const;
        if (i % 2) spray.add(...throw_, 0.26 + Math.random() * 0.4, 0.45 + Math.random() * 0.6, 0.8, true);
        else if (i % 8 === 0) spray.add(...throw_, 0.5 + Math.random() * 0.7, 0.5 + Math.random() * 0.5, 0.12);
        for (let k = 0; k < 4; k++) spray.bead(throw_[0] + j(0.2), throw_[1] + j(0.2), throw_[2] + j(0.2), throw_[3] + j(1), throw_[4] + j(1.2), throw_[5] + j(1), 0.009 + Math.random() ** 4 * 0.034, 0.7 + Math.random() * 0.7);
      }
      return;
    }
    vy = mix(vy, clamp(rise, -24, 30), near(dt, 30));
    y = h;
    if (stranded()) return fall("You hit the reef");
    if (buried()) return fall("The lip came down on you", true);
    if (churned()) return fall("The white water took you", true);
    // In the tube: under a thrown lip, on the face.
    if (lip > 0.5 && broken < 0.4 && u > -15 && u < -2.5) {
      tube += dt;
      if (tube > 0.45 && Math.random() < dt * 12) lens.drop(1);
    } else {
      if (tube > 0.7) {
        const points = Math.round(tube * 25) * 10;
        score += points;
        tell(score);
        say(`In the tube, ${tube.toFixed(1)} s +${points}`);
      }
      tube = 0;
    }
    // ---- what the board throws up ----
    const lean = clamp(turning / 2.1, -1, 1);
    const hard = Math.abs(lean);
    const out = -Math.sign(lean || 1);
    // To the right of the way it goes: (cos, -sin) in (x, s).
    const rate = 60 * dt;
    for (let i = 0; i < rate * (2 + hard * 20); i++) {
      // A sheet off the rail, torn at its edge: the fastest of it the finest.
      const q = Math.random();
      const away = out * hard * (3 + q * 12);
      const back = 0.15 + Math.random() * 0.5;
      const behind = 0.8 + Math.random() * 1.2;
      const throw_ = [x - sx * behind + out * cs * 0.25, y + 0.1, -(s - cs * behind - out * sx * 0.25), vx * back + away * cs + j(1), 0.6 + Math.random() * 1.2 + hard * (1.5 + (0.4 + q) * Math.random() * 6), -(vs * back - away * sx) + j(1)] as const;
      if (i % 4) spray.add(...throw_, (0.18 + hard * 0.42) * (0.7 + Math.random() * 0.8), 0.35 + Math.random() * (0.3 + hard * 0.75), 0.65 + hard * 0.25, true);
      else spray.add(...throw_, 0.3 + Math.random() * (0.4 + hard * 1.1), 0.4 + Math.random() * (0.3 + hard * 0.7), 0.1 + hard * 0.12);
      for (let k = 0; k < 2; k++) spray.bead(throw_[0] + j(0.15), throw_[1] + j(0.1), throw_[2] + j(0.15), throw_[3] * 1.05 + j(1), throw_[4] * (0.8 + Math.random() * 0.6), throw_[5] * 1.05 + j(1), 0.008 + Math.random() ** 4 * 0.03, 0.4 + Math.random() * (0.3 + hard * 0.6));
    }
    if (hard > 0.6 && Math.random() < dt * 5) lens.drop(1);
    if (broken > 0.5 && u > -20 && u < 2) burst(rate * 3, 6, vx, vs);
    const l = Math.hypot(vx, vs);
    wake.stamp(x - (vx / l) * 0.9, s - (vs / l) * 0.9, 0.42 + hard * 0.7, l * dt * 1.5 + 0.3, vx / l, vs / l, 0.92, 0.95);
    crouch = mix(crouch, 0.34 + hard * 0.5 + (charge ? 0.35 : 0) + clamp(gs, 0, 1) * 0.15, near(dt, 7));
    bend = mix(bend, lean, near(dt, 9));
    // Over a wind wave its nose goes the way it goes itself.
    const nose = hull.lift.v / v;
    nrm.set(-gx - nose * sx, 1, gs + nose * cs).normalize();
  };

  const flight = (dt: number) => {
    airFor += dt;
    time += dt;
    const [vx, vs] = [v * Math.sin(head) + driftX, v * Math.cos(head) * 0.86 + driftS * 0.3];
    x += (vx + steer * 1.5 * Math.cos(head)) * dt;
    s += (vs - steer * 1.5 * Math.sin(head)) * dt;
    vy = soar(vy, dt, thrown);
    y += vy * dt;
    const byKey = { f: (keys.has("d") ? 1 : 0) - (keys.has("u") ? 1 : 0), s: (keys.has("r") ? 1 : 0) - (keys.has("l") ? 1 : 0) };
    const big = (n: number) => (Math.abs(n) < 0.22 ? 0 : n);
    const f = clamp(byKey.f || (press ? big(press.dy) : 0), -1, 1);
    const q = clamp(byKey.s || (press ? big(press.dx) : 0), -1, 1);
    const holding = !!press || keys.has("g");
    const want = [f * 6.6, q * 7.4] as const;
    // Winds up fast; let go, it opens out and looks for its feet.
    const settle = (angle: number, unit: number, vel: number, w: number) => {
      if (w) return mix(vel, w, near(dt, 7));
      const to = Math.round((angle + vel * 0.16) / unit) * unit;
      const d = to - angle;
      return Math.abs(d) < unit * 0.4 ? mix(vel, d * 7.5, near(dt, 10)) : mix(vel, Math.sign(vel || 1) * 1.1, near(dt, 2.2));
    };
    flipV = settle(flip, TAU, flipV, want[0]);
    spinV = settle(spin, Math.PI, spinV, want[1]);
    flip += flipV * dt;
    spin += spinV * dt;
    if (holding && !grab) hold = f < 0 ? 1 : f > 0 ? 0 : q ? 2 : 0;
    grab = mix(grab, holding ? 1 : 0, near(dt, holding ? 9 : 12));
    if (!holding && grab < 0.05) grab = 0;
    if (holding && airFor > 0.15) held += dt;
    crouch = mix(crouch, holding || f || q ? 0.95 : airFor < 0.25 ? 0.1 : 0.45, near(dt, 8));
    bend = mix(bend, clamp(q * 0.6, -1, 1), near(dt, 5));
    nrm.lerp(up, near(dt, 2.5)).normalize();
    survive(dt);
    if (stranded()) return fall("You hit the reef");
    if (buried()) return fall("You flew into the lip", true);
    // Water still running off the board.
    if (airFor < 0.9) for (let i = 0; i < 260 * (1 - airFor) * dt; i++) spray.bead(x + j(0.3), y + 0.05 + j(0.1), -s + j(0.8), vx * 0.9 + j(0.7), vy * 0.8 + j(0.7), -vs * 0.9 + j(0.7), 0.009 + Math.random() ** 4 * 0.03, 0.6 + Math.random() * 0.5);
    hull.step(x, s, dt);
    const h = hull.height(x, s, head);
    // Just off, the crest may still come up under it.
    if (y <= h && vy > 0 && airFor < 0.2) y = h;
    else if (y <= h) {
      const e = 0.8;
      const falling = ((billow(x, s + e) - billow(x, s - e)) / (2 * e)) * (vs + SPEED) - vy;
      y = h;
      air = false;
      hull.land(Math.max(0, falling));
      land(clamp(falling, 0, 30));
      vy = 0;
    }
  };
  const up = new THREE.Vector3(0, 1, 0);

  const wind = (dt: number) => {
    // Off the crests, where the lip lands, over the broken water.
    const here = Math.floor((s + SPEED * time) / GAP);
    const n = 60 * dt;
    // Only near by: further off the foam is all in the cloud, and single puffs there only flicker.
    for (let i = 0; i < n * 9; i++) {
      const k = here + (Math.random() < 0.55 ? 0 : Math.random() < 0.5 + Math.cos(cam.yaw) * 0.5 ? 1 : -1);
      const px = x + j(1) ** 3 * 130 + Math.sin(cam.yaw) * 45;
      const { lip, broken, m } = breaking(px, k, time);
      const c = (k + 0.5) * GAP + crest(px, k) - SPEED * time;
      if ((c - cam.s) * Math.cos(cam.yaw) + (px - cam.x) * Math.sin(cam.yaw) < -10) continue;
      if (Math.hypot(c - cam.s, px - cam.x) > 105) continue;
      const h = tall(px, k) * (1 - 0.4 * broken);
      const roll = Math.random();
      if (lip > 0.6 && m < 22 && roll < 0.75) {
        const l = Math.min(1, lip);
        const tip = roll < 0.4;
        spray.add(px, tip ? h * (0.97 - 0.74 * l * l) : Math.max(0.6, h * (0.38 - 0.35 * l)), -(c - l * 11 - j(1)), j(2.4), tip ? 1 + j(2) : 3 + Math.random() * 9 * l, 3 + Math.random() * 4, (1 + Math.random() * 1.9) , 0.7 + Math.random() * 0.9, tip ? 0.5 : 0.4);
      } else if (broken > 0.35) {
        if (roll < 0.7) spray.add(px, h * 0.5 + Math.random() * 3, -(c - 8 + j(6)), j(2), 1.5 + Math.random() * 6, 4 + Math.random() * 3, 1.5 + Math.random() * 2.8, 0.8 + Math.random(), 0.3);
      } else if (roll < 0.25 + lip * 0.5)
        spray.add(px, h * (1 - 0.55 * lip * lip) + 0.35, -(c - lip * 9 - 0.4), j(1), 1.6 + Math.random() * 3.4, -(1.5 + Math.random() * 5), (0.6 + Math.random() * 1.8) * (roll < 0.06 ? 0.4 : 1), 0.7 + Math.random() * 1.1, 0.15 + lip * 0.16, roll < 0.06);
    }
  };

  /** Seconds a frame, when it is not the clock that says. */
  let paced: number | null = null;
  let ready = false;
  let gone = false;
  let shown = 0;
  let raf = 0;
  let last = performance.now();
  const env = new THREE.PMREMGenerator(r);
  let light: THREE.WebGLRenderTarget | null = null;
  const view = new THREE.Vector3();
  const lastCam = new THREE.Vector3();
  const aim = new THREE.Matrix4();
  const [ax, ay, az] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  let asleep = false;
  let stopped = false;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (!engaged && now - last < 31) return;
    const real = (now - last) / 1000;
    last = now;
    if (engaged && !over && now - left > 4000 && !keys.size) engaged = false;
    if (!engaged && over && lost > 0.9) {
      shown = 0;
      restart();
    }
    act(real, now);
    if (late(real)) stop();
  };
  /** The machine cannot: the page keeps its picture. */
  const stop = () => {
    cancelAnimationFrame(raf);
    stopped = true;
    hooks.ready(false);
  };
  const sleep = () => {
    if (!ready || gone || stopped) return;
    cancelAnimationFrame(raf);
    asleep = true;
  };
  const wake_ = () => {
    if (!asleep || gone || stopped) return;
    asleep = false;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const act = (real: number, now: number, blind = false) => {
    pace = Math.min(1, pace + real * 0.65);
    const step = paced ?? Math.min(real, 1 / 25) * pace * pace;
    slow = mix(slow, over ? 0.55 : air && airFor > 0.2 && (Math.abs(flipV) + Math.abs(spinV) > 2 || grab > 0.4) ? 0.74 : 1, near(step, 6));
    const dt = step * slow;
    // Small steps: the lip is steep.
    const parts = Math.max(1, Math.ceil(dt / 0.009));
    for (let i = 0; i < parts; i++) {
      const h = dt / parts;
      if (over) {
        time += h;
        v *= 1 - h * 1.6;
        x += v * Math.sin(head) * h;
        s += (v * Math.cos(head) - SPEED * (swept ? 1 : 0.2)) * h;
        hull.step(x, s, h);
        y = hull.height(x, s, head);
        if (swept && Math.random() < h * 40) burst(4, 9, 0, -SPEED);
      } else if (air) flight(h);
      else water(h);
    }
    wind(dt);

    // ---- the rider ----
    wet = mix(wet, air ? 0 : 1, near(dt, 9));
    climb = mix(climb, air ? clamp(vy / 24, -0.28, 0.3) : 0, near(dt, air ? 4 : 9));
    // Its bottom is just in the water. It leans about the middle of the body, which would lift the board out of a turn.
    place.position.set(x, y + 0.045 - (over ? 0 : 0.62 * (1 - Math.cos(bend * 0.72)) * 0.7 * wet), -s);
    az.set(-Math.sin(head), 0, Math.cos(head)); // behind it
    ay.copy(nrm);
    ax.crossVectors(ay, az).normalize();
    az.crossVectors(ax, ay);
    aim.makeBasis(ax, ay, az);
    tilt.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(aim), near(dt, air ? 6 : 18));
    turn.rotation.set(0, 0, 0);
    turn.rotateY(-(stance + spin));
    if (Math.cos(stance) < 0) {
      turn.rotateX(-(flip + climb));
      turn.rotateZ(bend * mix(0.25, 0.72, wet));
    } else {
      turn.rotateX(flip + climb);
      turn.rotateZ(-bend * mix(0.25, 0.72, wet));
    }
    if (over) {
      lost += dt;
      wreck.vy -= 11 * dt;
      wreck.x += wreck.vx * dt;
      wreck.y = Math.max(-1.6, wreck.y + wreck.vy * dt);
      wreck.s += wreck.vs * dt;
      rider.person.position.set(wreck.x, wreck.y, -wreck.s);
      rider.person.rotation.set(lost * 5, lost * 2, 0);
      rider.board.position.set(-wreck.x * 1.4, Math.max(-0.1, wreck.y * 1.2), -wreck.s * 1.5);
      rider.board.rotation.set(lost * 3.1, lost * 4, Math.min(1.4, lost * 2));
      if (lost > 0.5 && !told) {
        told = true;
        if (engaged) hooks.over(why);
      }
    }
    const flipped = Math.cos(stance) < 0 ? -1 : 1;
    rider.pose({ crouch, lean: bend * flipped, air: air ? 1 : 0, grab, hold, lost: over ? 1 : 0, glow: Math.max(0, Math.cos(cam.yaw - 0.16)), t: time }, dt);

    // ---- the camera ----
    shake = Math.max(0, shake - step * 1.9);
    cam.yaw = wrap(cam.yaw + wrap(head - cam.yaw) * near(step, air ? 1.4 : 3.1));
    cam.back = mix(cam.back, air ? 14 : 10.6 + (v - 19) * 0.12, near(step, 2.2));
    const [fx, fs] = [Math.sin(cam.yaw), Math.cos(cam.yaw)];
    const [tx, ts] = [x - fx * cam.back, s - fs * cam.back];
    cam.x = mix(cam.x + (v * Math.sin(head) + driftX) * dt, tx, near(step, 9));
    cam.s = mix(cam.s + v * Math.cos(head) * dt, ts, near(step, 9));
    const floor = Math.max(surface(cam.x, cam.s), surface(cam.x + fx * 2, cam.s + fs * 2)) + 1.15;
    const wantY = air ? y - 0.6 - clamp(airFor, 0, 1) * 0.9 : y + 2.35;
    cam.y = Math.max(floor, mix(cam.y + (air ? vy * dt * 0.55 : 0), wantY, near(step, air ? 2.4 : 6)));
    cam.look = mix(cam.look, y + (air ? 0.9 : 1.75), near(step, 11));
    cam.roll = mix(cam.roll, air ? spinV * 0.012 : -bend * 0.17, near(step, 4));
    const w = time * 23;
    camera.position.set(cam.x + Math.sin(w * 1.3) * shake * 0.16, cam.y + Math.sin(w) * shake * 0.2, -cam.s);
    camera.up.set(Math.sin(cam.roll) * Math.cos(cam.yaw), Math.cos(cam.roll), Math.sin(cam.roll) * Math.sin(cam.yaw));
    camera.lookAt(x + fx * 5, cam.look, -(s + fs * 5));
    camera.fov = mix(camera.fov, 57 + (v - 19) * 0.9 + (air ? 3 : 0), near(step, 3));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    view.copy(camera.position);
    spray.camV.copy(view).sub(lastCam).divideScalar(Math.max(0.001, dt));
    if (spray.camV.length() > 90) spray.camV.set(0, 0, 0);
    lastCam.copy(view);

    rocks = rocksAround(x, s, 330, (rs, rx) => (Math.hypot(rs - from.s, rx - from.x) < 150 ? 0 : 0.14 + 0.3 * Math.min(1, (Math.abs(rs - from.s) + Math.abs(rx - from.x)) / 1600)), seed);
    reef.show(rocks);
    for (let i = 0; i < NEAREST; i++) {
      const q = rocks[i];
      sea!.uniforms.uRocks.value[i]!.set(q?.x ?? 0, q ? -q.s : 0, q?.r ?? 0, q ? clamp((330 - q.d) / 60, 0, 1) : 0);
      // The swell slaps against the near ones.
      if (q && q.d < 90 && surface(q.x, q.s) < q.top && Math.random() < dt * 7) {
        const a = Math.random() * TAU;
        spray.add(q.x + Math.cos(a) * q.r * 0.85, 0.4, -q.s + Math.sin(a) * q.r * 0.85, Math.cos(a) * 1.5, 3 + Math.random() * 4, Math.sin(a) * 1.5 + 2, 0.5 + Math.random() * 0.8, 0.6 + Math.random() * 0.5, 0.4, Math.random() < 0.5);
      }
    }
    wake.step(dt, x, s);
    spray.step(dt, view, (1.3 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, (el.clientHeight * scale) / 2));
    const u = sea!.uniforms;
    u.uWakeAt.value.copy(wake.place);
    const above = clamp((y - hull.height(x, s, head)) / 2.5, 0, 1);
    u.uBoard.value.set(x, s, hull.lift.x, 1 - above * above * (3 - 2 * above));
    const tall_ = 1.75;
    turn.getWorldPosition(ax);
    ay.set(0, 1, 0).applyQuaternion(turn.getWorldQuaternion(new THREE.Quaternion()));
    u.uFeet.value.set(ax.x - ay.x * 0.6, ax.y - ay.y * 0.6, ax.z - ay.z * 0.6, 0);
    u.uHead.value.set(ax.x + ay.x * (tall_ - 0.85), ax.y + ay.y * (tall_ - 0.85), ax.z + ay.z * (tall_ - 0.85), 0);
    if (over) u.uFeet.value.y = u.uHead.value.y = -99;
    white.time.value = time;
    camera.getWorldDirection(ax);
    sea!.update(time, view.x, -view.z, Math.atan2(ax.x, -ax.z), Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect));
    shown = Math.min(1, shown + step * 1.4);
    lens.fade.value = shown * shown * (3 - 2 * shown);
    if (blind) return;
    rider.draw(camera, el.clientWidth * scale, el.clientHeight * scale);
    lens.draw(camera, dt, now / 1000, () => r.render(scene, camera), spray.scene, (to) => white.draw(r, camera, to));
  };

  /** The first ride begins at the moment of the page's picture, so the picture starts to move. Always the same: a second
   *  and a half of its own way from here, unseen. */
  const begin = (at = MOMENT) => {
    restart();
    ({ x, s, head, time } = at);
    seed = at.seed;
    hull.start(x, s);
    y = hull.height(x, s, head);
    from = { x: x + 400, s };
    Object.assign(cam, { yaw: head, x: x - Math.sin(head) * 10, s: s - Math.cos(head) * 10, y: y + 3, look: y + 2 });
    wake.clear();
    spray.clear();
    const was = paced;
    paced = 1 / 60;
    for (let i = 0; i < 90; i++) act(1 / 60, performance.now(), true);
    paced = was;
    lens.dry();
    lens.cut();
    white.cut();
    shown = 1;
  };

  /** Made in pieces, the page free in between, and the GPU never given more than it has done: then the level it can draw. */
  const make = async () => {
    await compiled(r, [spray.scene, camera]);
    if (gone) return;
    const from = performance.now();
    sky.bake();
    spray.bake();
    const speed = await finished(r, from);
    sky.size(speed < 130 ? 6144 : speed < 400 ? 4096 : 2560);
    for (let done = false; !done; ) {
      done = sky.step();
      await finished(r);
      if (gone) return;
    }
    rider.bake();
    await finished(r);
    if (gone) return;
    ripples = makeRipples(await sums);
    if (gone) return;
    sea = makeSea(r, scene, sky.target.texture, ripples, wake.uniform);
    const dome = makeDome(sky.target.texture);
    scene.add(dome);
    const world = new THREE.Scene();
    world.add(makeDome(sky.target.texture));
    light = env.fromScene(world, 0.02, 0.1, 100);
    scene.environment = light.texture;
    scene.environmentIntensity = 0.75;
    await compiled(r, [scene, camera], rider.own);
    if (gone) return;
    sea.bake();
    draw(1);
    time = 40;
    restart();
    for (let i = 0; i < 3; i++) act(1 / 60, performance.now());
    await finished(r);
    // The best of a few: a GPU at rest needs a moment to come up to speed.
    let one = Infinity;
    for (let k = 0; k < 4 && one > 6; k++) {
      const t = performance.now();
      for (let i = 0; i < 3; i++) act(1 / 60, performance.now());
      one = Math.min(one, (await finished(r, t)) / 3);
      if (gone) return;
      if (one > 40) break;
    }
    const first = firstDraw(one);
    squeeze = first.squeeze;
    draw(first.level);
    begin();
    pace = 0.25;
    ready = true;
    // The first moment is on the canvas before it is shown: a window without the focus stays at it.
    last = performance.now();
    act(1 / 60, last);
    raf = requestAnimationFrame(frame);
    if (!document.hasFocus()) sleep();
    hooks.ready(true);
  };
  // A part that cannot be made (a lost context, a worker that does not start): the page keeps its picture.
  make().catch((e: unknown) => {
    if (gone) return;
    console.warn("surf: not started", e);
    stop();
  });

  // What `scripts/surf-poster.mjs` takes the page's picture with; not in a build.
  if (import.meta.env.DEV) Object.assign(el, {
    /** The first moment as it is drawn at its best, held still for so many frames (the foam gathers over them). */
    still(frames: number) {
      draw(2);
      begin();
      paced = 1e-5;
      for (let i = 0; i < frames; i++) act(1 / 60, performance.now());
      cancelAnimationFrame(raf);
    },
    /** Where each point of the water goes on the screen (right, down), and 1 where water is. */
    flow: (w: number, h: number) => {
      const out: number[] = [];
      const [o, d, p, q] = [camera.position, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      const [gx, gs] = [v * Math.sin(head) * 0.02, v * Math.cos(head) * 0.02];
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        d.set(((i + 0.5) / w) * 2 - 1, 1 - ((j + 0.5) / h) * 2, 0.5).unproject(camera).sub(o).normalize();
        let hit = 0;
        for (let t = 1; t < 700 && !hit; t += 0.05 + t * 0.012) if (o.y + d.y * t < surface(o.x + d.x * t, -(o.z + d.z * t))) hit = t;
        if (!hit) { out.push(0, 0, 0); continue; }
        p.copy(o).addScaledVector(d, hit);
        q.copy(p).project(camera);
        p.x -= gx; p.z += gs;
        p.project(camera);
        out.push((p.x - q.x) / 2, (q.y - p.y) / 2, 1);
      }
      q.set(x, y + 0.9, -s).project(camera);
      return { out, rider: [q.x / 2 + 0.5, 0.5 - q.y / 2] };
    },
  });


  return {
    restart: () => {
      if (!ready || stopped) return;
      engaged = true;
      restart();
    },
    dispose() {
      if (gone) return;
      gone = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      for (const [to, type, f] of on) to.removeEventListener(type, f as EventListener);
      sea?.dispose();
      for (const x2 of [sky, wake, spray, reef, white, lens, rider]) x2.dispose();
      light?.dispose();
      env.dispose();
      r.dispose();
      r.forceContextLoss();
      r.domElement.remove();
    },
  };
};
