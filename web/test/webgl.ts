import type { Browser } from "@playwright/test";

/**
 * Whether this browser draws WebGL in software (headless Chromium's SwiftShader, Mesa's llvmpipe): a machine without a
 * GPU, such as a hosted CI runner (ADR 0066). The specs that need a GPU's frame rate skip there; the maintainer's Mac
 * runs them.
 */
export async function softwareWebGL(browser: Browser): Promise<boolean> {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return /swiftshader|llvmpipe|software|basic render/i.test(info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "");
    });
  } finally {
    await page.close();
  }
}
