import { afterEach, describe, expect, it, vi } from "vitest";
import { canPlay } from "./gate";

// Who gets the game: a machine that can draw it, whose owner has not asked for less. Everyone else keeps the picture.

function machine(o: { still?: boolean; saveData?: boolean; gl?: boolean; floats?: boolean; name?: string } = {}) {
  const lose = vi.fn();
  const gl = {
    RENDERER: 1,
    getParameter: (n: number) => (n === 2 ? (o.name ?? "ANGLE (Intel, Intel(R) UHD Graphics 620)") : "WebKit WebGL"),
    getExtension: (n: string) => {
      if (n === "WEBGL_debug_renderer_info") return { UNMASKED_RENDERER_WEBGL: 2 };
      if (n === "WEBGL_lose_context") return { loseContext: lose };
      return (o.floats ?? true) ? {} : null;
    },
  };
  const getContext = vi.fn(() => ((o.gl ?? true) ? gl : null));
  vi.stubGlobal("matchMedia", () => ({ matches: o.still ?? false }));
  vi.stubGlobal("navigator", { connection: { saveData: o.saveData ?? false } });
  vi.stubGlobal("document", { createElement: () => ({ getContext }) });
  return { lose, getContext };
}
afterEach(() => vi.unstubAllGlobals());

describe("canPlay", () => {
  it("lets a laptop's graphics through and gives the asked context back", () => {
    const m = machine();
    expect(canPlay()).toBe(true);
    expect(m.lose).toHaveBeenCalledOnce();
  });
  it("asks for no context when less motion or less data is wanted", () => {
    for (const o of [{ still: true }, { saveData: true }]) {
      const m = machine(o);
      expect(canPlay()).toBe(false);
      expect(m.getContext).not.toHaveBeenCalled();
    }
  });
  it("refuses no WebGL 2, no float targets, and a CPU that draws", () => {
    for (const o of [{ gl: false }, { floats: false }, { name: "ANGLE (Google, Vulkan (SwiftShader Device))" }, { name: "llvmpipe (LLVM 15)" }, { name: "Microsoft Basic Render Driver" }]) {
      machine(o);
      expect(canPlay(), JSON.stringify(o)).toBe(false);
    }
  });
});
