// Whether this machine gets the game or only its picture. Asked before anything of the game is loaded, so it imports nothing.

/** A CPU that plays the graphics card: SwiftShader, llvmpipe, Windows' basic renderer. */
const SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;

export function canPlay(): boolean {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return false;
  const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
  if (!gl) return false;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const ok = gl.getExtension("EXT_color_buffer_float") !== null && !SOFTWARE.test(name);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return ok;
}

/** When the page has nothing better to do, at most 2.5 s from now; returns the cancel. */
export function whenFree(run: () => void): () => void {
  if ("requestIdleCallback" in window) {
    const id = requestIdleCallback(run, { timeout: 2500 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 400);
  return () => clearTimeout(id);
}
