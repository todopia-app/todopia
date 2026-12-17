import { Color, type InstancedMesh, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { christmasTheme } from "./christmas";
import { forestTheme } from "./forest";
import { halloweenTheme } from "./halloween";
import { midnightTheme } from "./midnight";
import { nordicTheme } from "./nordic";
import { oledTheme } from "./oled";
import { createFrameEffects, createFrameInput, createMockHost } from "./compact-test-helpers";

function luminance(hex: number): number {
  const c = new Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function anyChildVisible(objs: readonly Object3D[]): boolean {
  return objs.some((o) => o.visible);
}

describe("mascot themes compact mode", () => {
  describe("christmas", () => {
    it("brightens crystal, core, and dome luminance above the old dark pine palette", () => {
      expect(luminance(christmasTheme.spec.glassColor)).toBeGreaterThan(luminance(0x2e8c5b));
      expect(luminance(christmasTheme.spec.coreColor)).toBeGreaterThan(luminance(0x1e6b42));
      expect(luminance(christmasTheme.spec.envDomeColor)).toBeGreaterThan(luminance(0x071a10));
    });

    it("starts compact with zero-flash hidden snow/snowballs/burst/splats while keeping Santa hat and scarf", () => {
      const { host, setCompact, cleanup } = createMockHost(true);
      const plugin = christmasTheme.createPlugin!(host, true);
      try {
        // spinPivot: [padMesh, faceGroup, santaHat, scarf, splatMesh]
        const santaHat = host.spinPivot.children[2]!;
        const scarf = host.spinPivot.children[3]!;
        const splatMesh = host.spinPivot.children[4]! as InstancedMesh;
        // scene: [mascotRoot, snowGroup, snowballsGroup, burstGroup]
        const exteriorScene = host.scene.children.slice(1);

        expect(santaHat.visible).toBe(true);
        expect(scarf.visible).toBe(true);
        expect(splatMesh.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Compact clicks defer to engine hop without launching snowballs
        expect(plugin.onClick?.(1, 1000, 160, 160)).toBe(false);
        plugin.onActivateSpin?.(1000);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(splatMesh.count).toBe(0);

        // Reveal in big mode: snow blooms in, click spawns snowball/splat
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 0.5 }), createFrameEffects());
        expect(exteriorScene[0]!.visible).toBe(true);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1, dt: 0.25 }), createFrameEffects());
        expect(plugin.onClick?.(1, 1200, 160, 160)).toBe(true);
        // Step flight until impact
        for (let i = 0; i < 20; i++) {
          plugin.onFrame(createFrameInput({ now: 1200 + i * 16, compact: false, surroundings: 1 }), createFrameEffects());
        }
        expect(splatMesh.count).toBeGreaterThan(0);

        // Return to compact resets splats and hides exterior
        setCompact(true);
        plugin.onCompactChange?.(true);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(splatMesh.count).toBe(0);
        expect(splatMesh.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Re-open restores ambient snow cleanly
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(exteriorScene[0]!.visible).toBe(true);

        // snapToRest respects surroundings (0 vs 1)
        plugin.snapToRest?.(2000, "neutral", 0);
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(santaHat.visible).toBe(true);
        plugin.snapToRest?.(2000, "neutral", 1);
        expect(exteriorScene[0]!.visible).toBe(true);
      } finally {
        plugin.dispose();
        cleanup();
      }
    });
  });

  describe("midnight", () => {
    it("brightens crystal, core, and dome luminance above the old dark navy palette", () => {
      expect(luminance(midnightTheme.spec.glassColor)).toBeGreaterThan(luminance(0x2c4899));
      expect(luminance(midnightTheme.spec.coreColor)).toBeGreaterThan(luminance(0x253e87));
      expect(luminance(midnightTheme.spec.envDomeColor)).toBeGreaterThan(luminance(0x060b21));
    });

    it("starts compact with zero-flash hidden sky/constellations while keeping owl", () => {
      const { host, setCompact, cleanup } = createMockHost(true);
      const plugin = midnightTheme.createPlugin!(host, true);
      try {
        // spinPivot: [padMesh, faceGroup, owlGroup, starInstanced, linkInstanced, ripplesGroup]
        const owlGroup = host.spinPivot.children[2]!;
        const starInstanced = host.spinPivot.children[3]! as InstancedMesh;
        const linkInstanced = host.spinPivot.children[4]! as InstancedMesh;
        const ripplesGroup = host.spinPivot.children[5]!;
        // scene: [mascotRoot, ambientStarsGroup, meteorsGroup, sparksGroup]
        const exteriorScene = host.scene.children.slice(1);

        expect(owlGroup.visible).toBe(true);
        expect(starInstanced.visible).toBe(false);
        expect(linkInstanced.visible).toBe(false);
        expect(ripplesGroup.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Compact click returns false and paints no constellations
        expect(plugin.onClick?.(1, 1000, 160, 160)).toBe(false);
        plugin.onActivateSpin?.(1000);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(starInstanced.count).toBe(0);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Reveal in big mode and paint constellation
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(exteriorScene[0]!.visible).toBe(true);
        expect(plugin.onClick?.(1, 1200)).toBe(true);
        plugin.onFrame(createFrameInput({ now: 1216, compact: false, surroundings: 1 }), createFrameEffects());
        expect(starInstanced.count).toBeGreaterThan(0);

        // Return to compact clears painted constellations and hides sky
        setCompact(true);
        plugin.onCompactChange?.(true);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(starInstanced.count).toBe(0);
        expect(starInstanced.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Re-open restores ambient stars cleanly
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(exteriorScene[0]!.visible).toBe(true);

        // snapToRest respects surroundings
        plugin.snapToRest?.(2000, "neutral", 0);
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(owlGroup.visible).toBe(true);
        plugin.snapToRest?.(2000, "neutral", 1);
        expect(exteriorScene[0]!.visible).toBe(true);
      } finally {
        plugin.dispose();
        cleanup();
      }
    });
  });

  describe("halloween", () => {
    it("hides ghosts, aura, lightning, sparks, and shockwaves in compact while keeping bolts, stitches, and face", () => {
      const { host, setCompact, cleanup } = createMockHost(true);
      const plugin = halloweenTheme.createPlugin!(host, true);
      try {
        // spinPivot: [padMesh, faceGroup, leftBolt, rightBolt, stitches, xraySkullGroup, blushShell, shockGroup]
        const leftBolt = host.spinPivot.children[2]!;
        const rightBolt = host.spinPivot.children[3]!;
        const stitches = host.spinPivot.children[4]!;
        const shockGroup = host.spinPivot.children[7]!;
        const auraSprite = host.mascotRoot.children[1]!;
        const exteriorScene = host.scene.children.slice(1);

        expect(leftBolt.visible).toBe(true);
        expect(rightBolt.visible).toBe(true);
        expect(stitches.visible).toBe(true);
        expect(shockGroup.visible).toBe(false);
        expect(auraSprite.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        expect(plugin.onClick?.(1, 1000, 160, 160)).toBe(false);
        plugin.onActivateSpin?.(1000);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(auraSprite.visible).toBe(false);

        // Reveal in big mode
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        const outerGhostsGroup = host.scene.children[2]!;
        expect(outerGhostsGroup.visible).toBe(true);

        // Return to compact resets and hides exterior
        setCompact(true);
        plugin.onCompactChange?.(true);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(shockGroup.visible).toBe(false);
        expect(auraSprite.visible).toBe(false);

        // Re-open restores ghosts
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(outerGhostsGroup.visible).toBe(true);

        plugin.snapToRest?.(2000, "neutral", 0);
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(leftBolt.visible).toBe(true);
        plugin.snapToRest?.(2000, "neutral", 1);
        expect(outerGhostsGroup.visible).toBe(true);
      } finally {
        plugin.dispose();
        cleanup();
      }
    });
  });

  describe("oled", () => {
    it("hides orbiters, voxel bursts, surface pixel matrix, and glitch shells in compact while keeping bezel and OLED face", () => {
      const { host, setCompact, cleanup } = createMockHost(true);
      const plugin = oledTheme.createPlugin!(host, true);
      try {
        // spinPivot: [padMesh, faceGroup, bezelGroup, ghostCyanGroup, ghostMagentaGroup, pixelMesh]
        const bezelGroup = host.spinPivot.children[2]!;
        const ghostCyanGroup = host.spinPivot.children[3]!;
        const ghostMagentaGroup = host.spinPivot.children[4]!;
        const pixelMesh = host.spinPivot.children[5]!;
        const oledFace = host.faceGroup.children.at(-1)!;
        const orbitersGroup = host.mascotRoot.children[1]!;
        const exteriorScene = host.scene.children.slice(1);

        expect(bezelGroup.visible).toBe(true);
        expect(oledFace.visible).toBe(true);
        expect(orbitersGroup.visible).toBe(false);
        expect(pixelMesh.visible).toBe(false);
        expect(ghostCyanGroup.visible).toBe(false);
        expect(ghostMagentaGroup.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        expect(plugin.onClick?.(1, 1000, 160, 160)).toBe(false);
        plugin.onActivateSpin?.(1000);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(orbitersGroup.visible).toBe(false);
        expect(pixelMesh.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Reveal in big mode and paint
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(orbitersGroup.visible).toBe(true);
        expect(plugin.onClick?.(1, 1200, 160, 160)).toBe(true);
        plugin.onFrame(createFrameInput({ now: 1216, compact: false, surroundings: 1 }), createFrameEffects());
        expect(pixelMesh.visible).toBe(true);

        // Return to compact clears surface pixels and hides orbiters
        setCompact(true);
        plugin.onCompactChange?.(true);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(orbitersGroup.visible).toBe(false);
        expect(pixelMesh.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Re-open restores orbiters cleanly without stale painted pixels
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(orbitersGroup.visible).toBe(true);
        expect(pixelMesh.visible).toBe(false);

        plugin.snapToRest?.(2000, "neutral", 0);
        expect(orbitersGroup.visible).toBe(false);
        expect(bezelGroup.visible).toBe(true);
        plugin.snapToRest?.(2000, "neutral", 1);
        expect(orbitersGroup.visible).toBe(true);
      } finally {
        plugin.dispose();
        cleanup();
      }
    });
  });

  describe("forest", () => {
    it("hides outer fireflies, inner chamber, lantern aura, and sparks in compact while keeping grove and acorn", () => {
      const { host, setCompact, cleanup } = createMockHost(true);
      const plugin = forestTheme.createPlugin!(host, true);
      try {
        // spinPivot: [padMesh, faceGroup, grove, acornGroup, innerChamberGroup]
        const grove = host.spinPivot.children[2]!;
        const acornGroup = host.spinPivot.children[3]!;
        const innerChamberGroup = host.spinPivot.children[4]!;
        const lanternAura = host.mascotRoot.children[1]!;
        const exteriorScene = host.scene.children.slice(1);

        expect(grove.visible).toBe(true);
        expect(acornGroup.visible).toBe(true);
        expect(innerChamberGroup.visible).toBe(false);
        expect(lanternAura.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        expect(plugin.onClick?.(1, 1000, 160, 160)).toBe(false);
        plugin.onActivateSpin?.(1000);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(innerChamberGroup.visible).toBe(false);

        // Reveal in big mode and catch fireflies
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(exteriorScene[0]!.visible).toBe(true);
        expect(innerChamberGroup.visible).toBe(true);
        expect(plugin.onClick?.(1, 1200)).toBe(true);
        for (let i = 0; i < 30; i++) {
          plugin.onFrame(createFrameInput({ now: 1200 + i * 16, compact: false, surroundings: 1 }), createFrameEffects());
        }
        expect(innerChamberGroup.children.some((c) => c.visible)).toBe(true);

        // Return to compact resets caught fireflies and hides exterior
        setCompact(true);
        plugin.onCompactChange?.(true);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(innerChamberGroup.visible).toBe(false);
        expect(innerChamberGroup.children.some((c) => c.visible)).toBe(false);
        expect(lanternAura.visible).toBe(false);
        expect(anyChildVisible(exteriorScene)).toBe(false);

        // Re-open restores outer fireflies cleanly with empty lantern
        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(exteriorScene[0]!.visible).toBe(true);
        expect(innerChamberGroup.children.some((c) => c.visible)).toBe(false);

        plugin.snapToRest?.(2000, "neutral", 0);
        expect(anyChildVisible(exteriorScene)).toBe(false);
        expect(grove.visible).toBe(true);
        plugin.snapToRest?.(2000, "neutral", 1);
        expect(exteriorScene[0]!.visible).toBe(true);
      } finally {
        plugin.dispose();
        cleanup();
      }
    });
  });

  describe("nordic", () => {
    it("hides outer compass-dial halo in compact while keeping pocket compass", () => {
      const { host, setCompact, cleanup } = createMockHost(true);
      const plugin = nordicTheme.createPlugin!(host, true);
      try {
        const compass = host.spinPivot.children[2]!;
        const halo = host.mascotRoot.children[1]!;

        expect(compass.visible).toBe(true);
        expect(halo.visible).toBe(false);

        expect(plugin.onClick?.(1, 1000, 160, 160)).toBe(false);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(compass.visible).toBe(true);
        expect(halo.visible).toBe(false);

        setCompact(false);
        plugin.onCompactChange?.(false);
        plugin.onFrame(createFrameInput({ compact: false, surroundings: 1 }), createFrameEffects());
        expect(halo.visible).toBe(true);

        setCompact(true);
        plugin.onCompactChange?.(true);
        plugin.onFrame(createFrameInput({ compact: true, surroundings: 0 }), createFrameEffects());
        expect(halo.visible).toBe(false);

        plugin.snapToRest?.(2000, "neutral", 0);
        expect(halo.visible).toBe(false);
        expect(compass.visible).toBe(true);
        plugin.snapToRest?.(2000, "neutral", 1);
        expect(halo.visible).toBe(true);
      } finally {
        plugin.dispose();
        cleanup();
      }
    });
  });
});
