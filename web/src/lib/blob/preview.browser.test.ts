import { describe, expect, it } from "vitest";
import { makePreview, probeSize } from "./preview";

// The preview maker (M5d spec §6.2, A13, A14) in real browsers: Chromium and WebKit (`browser-webkit`).

async function encode(w: number, h: number, type: string, paint: (c: CanvasRenderingContext2D) => void, quality?: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext("2d")!);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b!), type, quality));
}

/** The bitmap of a Blob, as the browser decodes it (orientation applied). */
async function pixels(b: Blob): Promise<{ w: number; h: number; at(x: number, y: number): [number, number, number] }> {
  const bmp = await createImageBitmap(b);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  return {
    w: bmp.width,
    h: bmp.height,
    at: (x, y) => {
      const d = ctx.getImageData(x, y, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!];
    },
  };
}

/** A JPEG with an EXIF APP1 segment (Orientation = `orientation`) inserted right after SOI. */
async function withOrientation(jpeg: Blob, orientation: number): Promise<Blob> {
  const src = new Uint8Array(await jpeg.arrayBuffer());
  // "Exif\0\0", a big-endian TIFF header, IFD0 with one entry: 0x0112 SHORT 1 = orientation.
  const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = payload.length + 2;
  const app1 = [0xff, 0xe1, len >> 8, len & 0xff, ...payload];
  return new Blob([src.slice(0, 2), new Uint8Array(app1), src.slice(2)], { type: "image/jpeg" });
}

const isWebKit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);

describe("makePreview", () => {
  it("a 4000 × 3000 PNG → the longer side 1600, WebP in Chromium (WebP or JPEG in WebKit), the original's dimensions", async () => {
    const png = await encode(4000, 3000, "image/png", (c) => {
      c.fillStyle = "#0a0";
      c.fillRect(0, 0, 4000, 3000);
    });
    const r = await makePreview(png);
    expect(r).not.toBeNull();
    expect(r!.width).toBe(4000);
    expect(r!.height).toBe(3000);
    expect(r!.preview).toBeDefined();
    if (isWebKit) expect(["image/webp", "image/jpeg"]).toContain(r!.previewMime);
    else expect(r!.previewMime).toBe("image/webp");
    expect(r!.preview!.type).toBe(r!.previewMime);
    const p = await pixels(r!.preview!);
    expect([p.w, p.h]).toEqual([1600, 1200]);
    const [red, green] = p.at(800, 600);
    expect(green).toBeGreaterThan(120);
    expect(red).toBeLessThan(60);
  });

  it("an EXIF-rotated JPEG comes out upright, and probeSize agrees", async () => {
    // Stored 3200 × 1600, left half red, right half blue; orientation 6 = rotate 90° clockwise to show:
    // shown 1600 × 3200, red on top.
    const stored = await encode(3200, 1600, "image/jpeg", (c) => {
      c.fillStyle = "#f00";
      c.fillRect(0, 0, 1600, 1600);
      c.fillStyle = "#00f";
      c.fillRect(1600, 0, 1600, 1600);
    });
    const jpeg = await withOrientation(stored, 6);
    expect(await probeSize(jpeg)).toEqual({ width: 1600, height: 3200 });
    const r = await makePreview(jpeg);
    expect(r).toMatchObject({ width: 1600, height: 3200 });
    const p = await pixels(r!.preview!);
    expect([p.w, p.h]).toEqual([800, 1600]);
    const [tr, , tb] = p.at(400, 200);
    expect(tr).toBeGreaterThan(180);
    expect(tb).toBeLessThan(80);
    const [br, , bb] = p.at(400, 1400);
    expect(bb).toBeGreaterThan(180);
    expect(br).toBeLessThan(80);
  });

  it("a 900 × 600 JPEG under 300 KB is its own preview: no preview Blob, its mime and dimensions", async () => {
    const jpeg = await encode(900, 600, "image/jpeg", (c) => {
      const g = c.createLinearGradient(0, 0, 900, 600);
      g.addColorStop(0, "#123");
      g.addColorStop(1, "#fc8");
      c.fillStyle = g;
      c.fillRect(0, 0, 900, 600);
      for (let i = 0; i < 4000; i++) {
        c.fillStyle = `hsl(${i % 360} 70% 50%)`;
        c.fillRect((i * 37) % 900, (i * 53) % 600, 6, 6);
      }
    }, 0.92);
    expect(jpeg.size).toBeLessThanOrEqual(300 * 1024);
    expect(await makePreview(jpeg)).toEqual({ previewMime: "image/jpeg", width: 900, height: 600 });
  });

  it("a small image over 300 KB, or of a type outside the allow-list, gets a preview", async () => {
    const big = await encode(1000, 800, "image/png", (c) => {
      const d = c.createImageData(1000, 800);
      for (let i = 0; i < d.data.length; i++) d.data[i] = (i * 2654435761) >>> 24; // noise does not compress
      c.putImageData(d, 0, 0);
    });
    expect(big.size).toBeGreaterThan(300 * 1024);
    const r = await makePreview(big);
    expect(r?.preview).toBeDefined();
    expect(r).toMatchObject({ width: 1000, height: 800 });
    expect((await pixels(r!.preview!)).w).toBe(1000); // never upscaled, never larger than the original
  });

  it("an SVG → null (a file card)", async () => {
    const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'], { type: "image/svg+xml" });
    expect(await makePreview(svg)).toBeNull();
  });

  it("a corrupt file → null; probeSize → null", async () => {
    const bad = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5])], { type: "image/png" });
    expect(await makePreview(bad)).toBeNull();
    expect(await probeSize(bad)).toBeNull();
  });
});
