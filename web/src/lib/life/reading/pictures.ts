// The pictures of a book: blobs taken out of its file, each shown by one address while the book is open.

export class Pictures {
  readonly #urls = new Map<string, Promise<{ url: string; width: number; height: number } | null>>();
  #isClosed = false;

  constructor(private readonly read: (name: string) => Promise<Blob | null>) {}

  /**
   * Gives every `img[data-src]` its picture with its size, so that the page is laid out once and whole. A picture that cannot be read is
   * left out.
   */
  async fill(root: HTMLElement): Promise<void> {
    await Promise.all(
      [...root.querySelectorAll<HTMLImageElement>("img[data-src]")].map(async (img) => {
        const found = await this.#url(img.dataset.src!);
        if (!found) return img.remove();
        delete img.dataset.src;
        img.src = found.url;
        img.width = found.width;
        img.height = found.height;
        img.draggable = false;
      }),
    );
  }

  close(): void {
    this.#isClosed = true;
    for (const one of this.#urls.values()) void one.then((found) => found && URL.revokeObjectURL(found.url));
    this.#urls.clear();
  }

  #url(name: string) {
    let url = this.#urls.get(name);
    if (!url) this.#urls.set(name, (url = this.#open(name)));
    return url;
  }

  async #open(name: string) {
    const blob = await this.read(name).catch(() => null);
    if (!blob || this.#isClosed) return null;
    const url = URL.createObjectURL(blob);
    try {
      const probe = new Image();
      probe.src = url;
      await probe.decode();
      // A drawing without a size of its own fills the page.
      return { url, width: probe.naturalWidth || 600, height: probe.naturalHeight || 600 };
    } catch {
      URL.revokeObjectURL(url);
      return null;
    }
  }
}

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", bmp: "image/bmp" };
/** A picture's type by its name; "" for what is none. Inside an `<img>` a drawing (SVG) runs nothing and fetches nothing. */
export const pictureType = (name: string): string => TYPES[/\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "";
