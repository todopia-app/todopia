import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { BookError, type TocItem } from "./types";

// A PDF through Mozilla's pdf.js: its pages drawn on a canvas, with its words laid over them, unseen, for selecting, marking and
// searching. Only this chunk has the library.

/** Letter shapes and character maps that a PDF may leave out; `vite.config.ts` puts them there. Vitest has none. */
declare const __PDFJS_DATA__: string;
const DATA = typeof __PDFJS_DATA__ === "undefined" ? "/" : __PDFJS_DATA__;

export interface PdfLink {
  /** In shares of the page, from its top left corner. */
  box: { left: number; top: number; width: number; height: number };
  to: number | string;
}

export interface PdfBook {
  readonly kind: "pdf";
  readonly title: string;
  readonly author: string;
  readonly pages: number;
  readonly toc: readonly TocItem[];
  /** In points, at no zoom. */
  size(page: number): Promise<{ width: number; height: number }>;
  /** Draws a page in `scale` pixels a point. */
  draw(page: number, scale: number): Promise<HTMLCanvasElement>;
  /** Lays the words of a page over it, for a page shown in `scale`. */
  lay(page: number, scale: number, into: HTMLElement): Promise<void>;
  links(page: number): Promise<PdfLink[]>;
  /** The words as `lay` writes them. */
  text(page: number): Promise<string[]>;
  cover(): Promise<Blob | null>;
  close(): void;
}

/** A canvas has a largest size on phones; past it nothing is drawn. */
const MOST_PIXELS = 16_000_000;

export async function openPdf(file: Blob): Promise<PdfBook> {
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: `${DATA}cmaps/`,
    standardFontDataUrl: `${DATA}standard_fonts/`,
    wasmUrl: `${DATA}wasm/`,
    iccUrl: `${DATA}iccs/`,
    // Our Content-Security-Policy lets no WebAssembly run.
    useWasm: false,
    enableXfa: false,
  });
  const doc = await task.promise.catch((cause: unknown) => {
    void task.destroy();
    throw new BookError(cause instanceof Error && cause.name === "PasswordException" ? "protected" : "damaged", { cause });
  });
  const pageOf = (n: number) => doc.getPage(n + 1);
  const indexOf = async (dest: unknown): Promise<number | null> => {
    const found: unknown = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(found)) return null;
    const ref: unknown = found[0];
    if (typeof ref === "number") return ref;
    return doc.getPageIndex(ref as Parameters<typeof doc.getPageIndex>[0]).catch(() => null);
  };

  const toc: TocItem[] = [];
  type Outline = Awaited<ReturnType<typeof doc.getOutline>>;
  const walk = async (items: Outline | undefined, depth: number): Promise<void> => {
    for (const item of items ?? []) {
      const s = await indexOf(item.dest).catch(() => null);
      const title = item.title.replace(/\s+/g, " ").trim();
      if (s !== null && title) toc.push({ title, depth, s });
      if (depth < 5) await walk(item.items as Outline, depth + 1);
    }
  };
  await walk(await doc.getOutline().catch(() => undefined as unknown as Outline), 0);
  const info = (await doc.getMetadata().catch(() => null))?.info as { Title?: unknown; Author?: unknown } | undefined;
  const said = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

  const draw = async (n: number, scale: number): Promise<HTMLCanvasElement> => {
    const page = await pageOf(n);
    const natural = page.getViewport({ scale: 1 });
    const most = Math.sqrt(MOST_PIXELS / (natural.width * natural.height));
    const viewport = page.getViewport({ scale: Math.min(scale, most) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas;
  };

  return {
    kind: "pdf",
    title: said(info?.Title),
    author: said(info?.Author),
    pages: doc.numPages,
    toc,
    async size(n) {
      const { width, height } = (await pageOf(n)).getViewport({ scale: 1 });
      return { width, height };
    },
    draw,
    async lay(n, scale, into) {
      const page = await pageOf(n);
      into.style.setProperty("--total-scale-factor", String(scale));
      await new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: into, viewport: page.getViewport({ scale }) }).render();
    },
    async links(n) {
      const page = await pageOf(n);
      const viewport = page.getViewport({ scale: 1 });
      const found: PdfLink[] = [];
      for (const note of (await page.getAnnotations()) as { subtype?: string; url?: string; dest?: unknown; rect: number[] }[]) {
        if (note.subtype !== "Link") continue;
        const to = note.url && /^(https?|mailto):/i.test(note.url) ? note.url : note.dest ? await indexOf(note.dest).catch(() => null) : null;
        if (to === null) continue;
        const [x1, y1] = viewport.convertToViewportPoint(note.rect[0]!, note.rect[1]!) as [number, number];
        const [x2, y2] = viewport.convertToViewportPoint(note.rect[2]!, note.rect[3]!) as [number, number];
        found.push({
          to,
          box: { left: Math.min(x1, x2) / viewport.width, top: Math.min(y1, y2) / viewport.height, width: Math.abs(x2 - x1) / viewport.width, height: Math.abs(y2 - y1) / viewport.height },
        });
      }
      return found;
    },
    async text(n) {
      const { items } = await (await pageOf(n)).getTextContent();
      return items.flatMap((item) => ("str" in item && item.str ? [item.str] : []));
    },
    async cover() {
      const { width } = (await pageOf(0)).getViewport({ scale: 1 });
      const canvas = await draw(0, 600 / width);
      return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    },
    close: () => void task.destroy(),
  };
}
