// The preview renderer (M5d spec §6.2, A13, A14) and the Web Worker that runs it. `preview.ts` spawns
// this module as a worker (`new Worker(new URL("./preview-worker.ts", import.meta.url))`, its own file
// `assets/preview-worker-[hash].js`) and imports `render` for the main-thread fallback; the message
// handler is installed only when the module runs as a worker.

/** A preview: `preview` absent when the original is its own preview (A14). */
export interface PreviewResult {
  preview?: Blob;
  previewMime: string;
  /** The original's dimensions, orientation applied. */
  width: number;
  height: number;
}

/** The longer side of a preview (no upscaling). */
const MAX_SIDE = 1600;
/** An allow-listed original up to this size and MAX_SIDE is its own preview. */
const OWN_MAX_BYTES = 300 * 1024;
/** Larger images are a file card. */
const MAX_PIXELS = 100_000_000;
const OWN = new Set(["image/webp", "image/jpeg", "image/png", "image/gif", "image/avif"]);

async function encode(bmp: ImageBitmap, w: number, h: number, type: string, quality: number): Promise<Blob> {
  const onPage = typeof document !== "undefined";
  const canvas = onPage ? Object.assign(document.createElement("canvas"), { width: w, height: h }) : new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error("no 2d canvas"); // a worker without OffscreenCanvas 2d: the page renders instead
  if (type === "image/jpeg") {
    ctx.fillStyle = "#fff"; // JPEG has no alpha: transparent pixels on white, not black
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, w, h);
  if (canvas instanceof OffscreenCanvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), type, quality));
}

/**
 * Decodes `file` (orientation from its EXIF) and makes its preview: null for a non-raster type
 * (SVG is a file card), a decode failure or over 100 MP; an allow-listed original ≤ 1600 px and ≤
 * 300 KB is its own preview; else the longer side scaled to ≤ 1600 px, WebP 0.82, or JPEG 0.85 where
 * the browser encodes no WebP (it answers PNG). `pause` runs between the heavy steps (the main
 * thread yields there). Throws only when no canvas can draw.
 */
export async function render(file: Blob, pause: () => Promise<void> = async () => {}): Promise<PreviewResult | null> {
  const mime = file.type.split(";", 1)[0]!.trim().toLowerCase();
  if (!mime.startsWith("image/") || mime === "image/svg+xml") return null;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    const { width, height } = bmp;
    if (width < 1 || height < 1 || width * height > MAX_PIXELS) return null;
    if (OWN.has(mime) && Math.max(width, height) <= MAX_SIDE && file.size <= OWN_MAX_BYTES) return { previewMime: mime, width, height };
    const s = Math.min(1, MAX_SIDE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * s));
    const h = Math.max(1, Math.round(height * s));
    await pause();
    let out = await encode(bmp, w, h, "image/webp", 0.82);
    if (out.type !== "image/webp") {
      await pause();
      out = await encode(bmp, w, h, "image/jpeg", 0.85);
    }
    return out.type === "image/jpeg" || out.type === "image/webp" ? { preview: out, previewMime: out.type, width, height } : null;
  } finally {
    bmp.close();
  }
}

/** A request to the worker and its answer (`failed`: render threw; the page renders instead). */
export interface PreviewRequest {
  seq: number;
  file: Blob;
}
export interface PreviewAnswer {
  seq: number;
  result: PreviewResult | null;
  failed: boolean;
}

const scope = globalThis as unknown as {
  WorkerGlobalScope?: unknown;
  onmessage: ((e: MessageEvent<PreviewRequest>) => void) | null;
  postMessage(a: PreviewAnswer): void;
};
if (scope.WorkerGlobalScope !== undefined && typeof document === "undefined") {
  scope.onmessage = (e) => {
    const { seq, file } = e.data;
    render(file).then(
      (result) => scope.postMessage({ seq, result, failed: false }),
      () => scope.postMessage({ seq, result: null, failed: true }),
    );
  };
}
