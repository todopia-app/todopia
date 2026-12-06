import { describe, expect, it } from "vitest";
import { isSoftwareRenderer } from "./webgl";

// A software WebGL (no GPU, a blocklisted one, a VM) mounts the mascot in one long task (1.6 s measured under
// SwiftShader) and draws every frame slowly: the app keeps its logo there.

describe("isSoftwareRenderer", () => {
  it("names the software rasterizers", () => {
    expect(isSoftwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)")).toBe(true);
    expect(isSoftwareRenderer("llvmpipe (LLVM 15.0.7, 256 bits)")).toBe(true);
    expect(isSoftwareRenderer("ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)")).toBe(true);
    expect(isSoftwareRenderer("Software Rasterizer")).toBe(true);
  });

  it("lets every GPU through, and an unknown or hidden name", () => {
    expect(isSoftwareRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M5, Unspecified Version)")).toBe(false);
    expect(isSoftwareRenderer("ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe(false);
    expect(isSoftwareRenderer("Apple GPU")).toBe(false);
    expect(isSoftwareRenderer("")).toBe(false);
  });
});
