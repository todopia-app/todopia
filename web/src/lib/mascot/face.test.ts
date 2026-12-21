import { Group, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial } from "three";
import { describe, expect, it } from "vitest";
import { createDefaultFace } from "./face";
import type { MascotThemeSpec } from "./types";

const BASE_THEME: MascotThemeSpec = {
  id: "light",
  glassColor: 0xffffff,
  attenuationColor: 0x00ff88,
  attenuationDistance: 1,
  ringColor: 0xffffff,
  ringAttenuationColor: 0x00aa66,
  coreColor: 0x00ff88,
  coreEmissive: 0x00aa66,
  coreEmissiveIntensity: 0.4,
  envDomeColor: 0x111111,
  envMapIntensity: 1,
  ringEnvMapIntensity: 1,
  ambientColor: 0xffffff,
  ambientIntensity: 0.5,
  keyIntensity: 1,
  rimColor: 0xffffff,
  rimIntensity: 1,
  bounceColor: 0xffffff,
  bounceIntensity: 1,
  sparkleColor: 0xffffff,
  sparkleIntensity: 1,
  iridescenceThickness: [100, 400],
  envPanels: [],
  floatSpeed: 2,
  floatAmp: 0.05,
};

function makeFace(theme: MascotThemeSpec = BASE_THEME) {
  const faceGroup = new Group();
  const ink = new MeshPhysicalMaterial();
  const mouth = new MeshStandardMaterial();
  const catchlight = new MeshBasicMaterial();
  const face = createDefaultFace(faceGroup, ink, mouth, catchlight, theme);
  return {
    faceGroup,
    face,
    cleanup() {
      face.dispose();
      ink.dispose();
      mouth.dispose();
      catchlight.dispose();
    },
  };
}

describe("createDefaultFace adore expression", () => {
  it("keeps native pill eyes while morphing eye catchlights into 4-point sparkles with a quiet smile", () => {
    const { face, cleanup } = makeFace();
    try {
      face.snap("neutral", BASE_THEME);
      expect(face.leftEyeGroup.visible).toBe(true);
      expect(face.rightEyeGroup.visible).toBe(true);
      const leftSparkle = face.leftEyeGroup.children[3]!;
      const rightSparkle = face.rightEyeGroup.children[3]!;
      expect(leftSparkle.visible).toBe(false);
      expect(rightSparkle.visible).toBe(false);
      expect(face.getSmileWeight()).toBe(0);

      face.snap("adore", BASE_THEME);
      expect(face.leftEyeGroup.visible).toBe(true);
      expect(face.rightEyeGroup.visible).toBe(true);
      expect(leftSparkle.visible).toBe(true);
      expect(rightSparkle.visible).toBe(true);
      expect(face.getSmileWeight()).toBeCloseTo(0.68, 2);

      // Stepping while adoring keeps pill eyes and sparkle catchlights visible
      face.step("adore", BASE_THEME, 1, 0.25, 0.016);
      expect(face.leftEyeGroup.visible).toBe(true);
      expect(leftSparkle.visible).toBe(true);
      expect(rightSparkle.visible).toBe(true);

      face.snap("neutral", BASE_THEME);
      expect(leftSparkle.visible).toBe(false);
      expect(rightSparkle.visible).toBe(false);
      expect(face.getSmileWeight()).toBe(0);
    } finally {
      cleanup();
    }
  });

  it("stays hidden when the active theme replaces the default face", () => {
    const replaced: MascotThemeSpec = { ...BASE_THEME, replacesDefaultFace: true };
    const { faceGroup, face, cleanup } = makeFace(replaced);
    try {
      face.snap("adore", replaced);
      expect(faceGroup.children.filter((c) => c.visible)).toHaveLength(0);
    } finally {
      cleanup();
    }
  });
});
