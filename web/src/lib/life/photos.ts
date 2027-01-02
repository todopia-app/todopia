import { uuidv7 } from "../core/id";
import type { PhotoApi } from "./photo-api";
import type { Photos } from "./planner.svelte";
import { shrinkPicture, type SmallPicture } from "./shrink";
import { StoredFiles, type StoredFilesOptions } from "./stored-files";

// The pictures of the pinboard and the book covers (spec 2026-12-31 §4), made small before they are kept.

/** Why a picture did not come in. */
export class PictureError extends Error {
  constructor(readonly reason: "not-a-picture" | "not-reached" | "offline") {
    super(`picture: ${reason}`);
  }
}

export interface PhotoStoreOptions extends Omit<StoredFilesOptions, "api"> {
  api: PhotoApi;
  shrink?: (file: Blob) => Promise<SmallPicture>;
  /** When a picture that is not there is asked for again: the record can be here before another device has sent it. */
  retries?: readonly number[];
}

const RETRIES_MS = [2_000, 8_000, 30_000];

export class PhotoStore extends StoredFiles implements Photos {
  readonly #api: PhotoApi;
  readonly #shrink: (file: Blob) => Promise<SmallPicture>;
  readonly #retries: readonly number[];
  readonly #urls = new Map<string, Promise<string | null>>();

  constructor({ shrink = shrinkPicture, retries = RETRIES_MS, ...options }: PhotoStoreOptions) {
    super(options);
    this.#api = options.api;
    this.#shrink = shrink;
    this.#retries = retries;
  }

  async add(file: Blob): Promise<{ id: string; ar: number }> {
    const small = await this.#shrink(file).catch(() => {
      throw new PictureError("not-a-picture");
    });
    const id = uuidv7();
    await this.take(id, small.blob);
    return { id, ar: small.ar };
  }

  /** The picture behind a link, from then on one like any other. */
  async addFrom(url: string): Promise<{ id: string; ar: number }> {
    const answer = await this.#api.fetch(url);
    if (!answer.ok) throw new PictureError(answer.error === "unavailable" ? "offline" : "not-reached");
    return this.add(answer.value);
  }

  /** The same address for the same picture while the page is open. */
  url(id: string): Promise<string | null> {
    let url = this.#urls.get(id);
    if (!url) {
      url = this.find(id, undefined, this.#retries).then((found) => {
        if (found.ok && !this.isClosed) return URL.createObjectURL(found.value);
        this.#urls.delete(id); // offline: ask again next time
        return null;
      });
      this.#urls.set(id, url);
    }
    return url;
  }

  override close(): void {
    super.close();
    for (const url of this.#urls.values()) void url.then((address) => address && URL.revokeObjectURL(address));
    this.#urls.clear();
  }
}
