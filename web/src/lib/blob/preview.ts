import type { PreviewAnswer, PreviewResult } from "./preview-worker";

// Previews (M5d spec §6.2, A13, A14): `makePreview` in a Web Worker (`createImageBitmap` +
// `OffscreenCanvas`) where the browser has both, else on the main thread, yielding between the
// decode, the scale and the encode. One worker per page, spawned on first use; a worker that fails to
// load or throws is dropped and the page renders from then on. The page's renderer is the worker
// module itself, imported on that first fallback only (its own chunk, `preview-render`): most pages
// never load it.

export type { PreviewResult };

let worker: Worker | null | undefined; // null: no worker on this page
let seq = 0;
const waiting = new Map<number, (a: Pick<PreviewAnswer, "result" | "failed">) => void>();

function spawn(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return (worker = null);
  try {
    worker = new Worker(new URL("./preview-worker.ts", import.meta.url), { type: "module" });
  } catch {
    return (worker = null);
  }
  worker.onmessage = (e: MessageEvent<PreviewAnswer>) => {
    waiting.get(e.data.seq)?.(e.data);
    waiting.delete(e.data.seq);
  };
  worker.onerror = () => {
    worker?.terminate();
    worker = null;
    for (const done of waiting.values()) done({ result: null, failed: true });
    waiting.clear();
  };
  return worker;
}

const slice = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * The preview of an image (see `render`): null for a file card; `preview` absent when the original
 * is its own preview. Rejects only when no renderer loads (offline before the worker or the
 * `preview-render` chunk was fetched): the image is not undecodable, so nothing is decided and the
 * caller asks again later.
 */
export async function makePreview(file: Blob): Promise<PreviewResult | null> {
  const w = spawn();
  if (w) {
    const a = await new Promise<Pick<PreviewAnswer, "result" | "failed">>((resolve) => {
      const s = ++seq;
      waiting.set(s, resolve);
      w.postMessage({ seq: s, file });
    });
    if (!a.failed) return a.result;
  }
  const { render } = await import("./preview-worker");
  try {
    return await render(file, slice);
  } catch {
    return null;
  }
}

/** The dimensions of an image, orientation applied (the block's box, A27); null when it does not decode. */
export async function probeSize(file: Blob): Promise<{ width: number; height: number } | null> {
  try {
    const b = await createImageBitmap(file, { imageOrientation: "from-image" });
    const size = { width: b.width, height: b.height };
    b.close();
    return size;
  } catch {
    return null;
  }
}
