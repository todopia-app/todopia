/**
 * Software WebGL (app mascot, make check 2026-11-30): with no usable GPU (a VM, a blocklisted driver, a headless
 * browser) WebGL runs on a CPU rasterizer. The mascot's mount is then one long task (1.6 s measured under SwiftShader)
 * and every frame is slow, so the app keeps its logo there.
 */

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render driver|software/i;

/** True for the renderer names of the software rasterizers (a hidden or unknown name is taken as a GPU). */
export function isSoftwareRenderer(name: string): boolean {
  return SOFTWARE.test(name);
}

/** Whether this browser's WebGL is a software rasterizer (no WebGL at all reads as false: the mount reports it). */
export function isSoftwareWebGL(): boolean {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (!gl) return false;
  try {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    return isSoftwareRenderer(name);
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
