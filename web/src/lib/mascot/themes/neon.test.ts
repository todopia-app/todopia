import { describe, expect, it } from "vitest";
import { loadMascotTheme } from ".";

describe("Neon's mascot", () => {
  it("is its own, told apart from OLED's by lit rings in three colours", async () => {
    const [neon, oled] = await Promise.all([loadMascotTheme("neon"), loadMascotTheme("oled")]);
    expect(neon!.spec.id).toBe("neon");
    expect(new Set(neon!.spec.ringLights).size).toBe(3);
    expect(oled!.spec.ringLights).toBeUndefined();
    expect(neon!.createPlugin).toBeDefined();
  });
});
