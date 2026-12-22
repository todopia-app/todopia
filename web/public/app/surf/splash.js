// @ts-check
// The sign-in screens' picture before the app is there: a frame of the surf, its water moving slowly, until the game is drawn
// under it. Loaded by the inline script of `app/index.html`; a plain script with a fixed name, revalidated as every /app path.
// `flow.png` says where each point of the water goes (red, green) and where water is (blue); `scripts/surf-poster.mjs` takes
// both from the game. `lib/surf/splash.ts` removes the box, which ends this.
(() => {
  const box = document.getElementById("surf-splash");
  const [soft, photo] = box?.querySelectorAll("img") ?? [];
  if (!box || !soft || !photo) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!still) {
    soft.animate([{ transform: "scale(1.12) translateY(-1%)" }, { transform: "scale(1.24) translateY(2%)" }], { duration: 5000, direction: "alternate", iterations: Infinity, easing: "ease-in-out" });
  }
  const flow = new Image();
  flow.src = "/app/surf/flow.png";
  const VERT = "attribute vec2 p; uniform vec2 crop; varying vec2 v; void main() { v = vec2(p.x, -p.y) * crop * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }";
  const FRAG = `precision highp float; varying vec2 v; uniform sampler2D photo, flow; uniform float t;
    void main() {
      vec2 u = 0.5 + (v - 0.5) * (1.0 - 0.012 * (1.0 - cos(t * 0.5)));
      vec3 f = texture2D(flow, u).rgb;
      // The rider rocks on the spot, the water under it runs.
      float body = 1.0 - smoothstep(0.55, 1.0, length((u - vec2(0.462, 0.605)) / vec2(0.062, 0.115)));
      float wet = smoothstep(0.35, 1.0, f.b) * (1.0 - body);
      vec2 go = (f.rg * 255.0 - 128.0) / 127.0 * wet * 0.085;
      u -= body * vec2(0.0016 * sin(t * 1.3), 0.0042 * sin(t * 1.9));
      u += wet * 0.0011 * vec2(sin(u.y * 70.0 + t * 1.7), cos(u.x * 60.0 + t * 1.3));
      // Two copies carried by the water, each unseen while it jumps back.
      float a = fract(t * 0.32 + 0.35 * sin(u.x * 6.0 + 1.0) * sin(u.y * 8.0));
      float b = fract(a + 0.5);
      vec3 c = mix(texture2D(photo, u - go * (a - 0.5)).rgb, texture2D(photo, u - go * (b - 0.5)).rgb, abs(a * 2.0 - 1.0));
      gl_FragColor = vec4(c, 1.0);
    }`;
  /** @param {HTMLElement} el */
  const show = (el) => {
    el.style.transition = "opacity 700ms ease";
    el.style.opacity = "1";
    box.dataset.clear = "";
  };
  const start = () => {
    if (!box.isConnected) return;
    const c = document.createElement("canvas");
    const gl = still ? null : c.getContext("webgl", { alpha: false, antialias: false, failIfMajorPerformanceCaveat: true });
    if (!gl) return show(photo);
    const prog = gl.createProgram();
    for (const [type, text] of /** @type {const} */ ([[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]])) {
      const s = /** @type {WebGLShader} */ (gl.createShader(type));
      gl.shaderSource(s, text);
      gl.compileShader(s);
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return show(photo);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    [photo, flow].forEach((image, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    });
    const at = (/** @type {string} */ name) => gl.getUniformLocation(prog, name);
    gl.uniform1i(at("flow"), 1);
    const [crop, t] = [at("crop"), at("t")];
    const from = performance.now();
    const draw = (/** @type {number} */ now) => {
      if (!box.isConnected) return gl.getExtension("WEBGL_lose_context")?.loseContext();
      requestAnimationFrame(draw);
      const [w, h] = [box.clientWidth, box.clientHeight];
      if (!w) return;
      const k = Math.min(devicePixelRatio, 1280 / w, 804 / h);
      const [cw, ch] = [Math.round(w * Math.max(k, 0.8)), Math.round(h * Math.max(k, 0.8))];
      if (c.width !== cw || c.height !== ch) gl.viewport(0, 0, (c.width = cw), (c.height = ch));
      const wide = w / h / (photo.naturalWidth / photo.naturalHeight);
      gl.uniform2f(crop, Math.min(1, wide), Math.min(1, 1 / wide));
      gl.uniform1f(t, (now - from) / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    draw(from);
    c.style.cssText = photo.style.cssText;
    photo.after(c);
    void c.offsetWidth; // the fade begins at nothing
    show(c);
  };
  Promise.all([photo.decode(), flow.decode()]).then(start, () => show(photo));
})();
