import { HalfFloatType, NoToneMapping, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from "three";

/**
 * Compiles the scene's shaders beside the page and resolves when the first frame can be drawn. Compiled by the first frame
 * instead, they hold the page until the graphics driver is done: 30 ms on a fast laptop, seconds on some drivers. Two sets,
 * as three.js draws the scene twice: what is seen through the glass, into a linear half-float picture without tone mapping
 * (its transmission pass), and the frame itself, last, since its shaders are the ones the wait looks at.
 */
export async function compileBeside(renderer: WebGLRenderer, scene: Scene, camera: Camera): Promise<void> {
  // The check asks the driver for each program's log, and that answer waits for the compile.
  renderer.debug.checkShaderErrors = false;
  const { toneMapping } = renderer;
  const behindGlass = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  try {
    renderer.setRenderTarget(behindGlass);
    renderer.toneMapping = NoToneMapping;
    renderer.compile(scene, camera);
  } finally {
    renderer.toneMapping = toneMapping;
    renderer.setRenderTarget(null);
    behindGlass.dispose();
  }
  await renderer.compileAsync(scene, camera);
}
