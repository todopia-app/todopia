import { uuidv7 } from "../core/id";
import type { PhotoApi } from "./photo-api";
import type { PhotoDisk, StoredPhoto } from "./photo-disk";
import type { Photos } from "./planner.svelte";
import { shrinkPicture, type SmallPicture } from "./shrink";

// The pictures of the pinboard and the book covers: on this device first, on the server in the background (spec
// 2026-12-31 §4). What no record names any more the server clears away itself.

/** Why a picture did not come in. */
export class PictureError extends Error {
  constructor(readonly reason: "not-a-picture" | "not-reached" | "offline") {
    super(`picture: ${reason}`);
  }
}

export interface PhotoStoreOptions {
  /** Opened on first use. */
  disk: () => Promise<PhotoDisk>;
  api: PhotoApi;
  shrink?: (file: Blob) => Promise<SmallPicture>;
  /** A picture stays on this device only: the storage is full, or the server refuses it. */
  onRefused?: (why: "full" | "refused") => void;
  /** When a picture that is not there is asked for again: the record can be here before another device has sent it. */
  retries?: readonly number[];
}

const RETRIES_MS = [2_000, 8_000, 30_000];

export class PhotoStore implements Photos {
  readonly #o: Required<PhotoStoreOptions>;
  #disk: Promise<PhotoDisk> | undefined;
  /** The only copy where the disk is full or closed. */
  readonly #memory = new Map<string, StoredPhoto>();
  readonly #urls = new Map<string, Promise<string | null>>();
  #sending: Promise<void> | undefined;
  /** Something came in since the waiting pictures were last looked up. */
  #hasMore = false;
  #isClosed = false;
  #saidFull = false;

  constructor(options: PhotoStoreOptions) {
    this.#o = { shrink: shrinkPicture, onRefused: () => {}, retries: RETRIES_MS, ...options };
  }

  async add(file: Blob): Promise<{ id: string; ar: number }> {
    const small = await this.#o.shrink(file).catch(() => {
      throw new PictureError("not-a-picture");
    });
    const id = uuidv7();
    await this.#keep({ id, blob: small.blob, state: "unsent" });
    void this.send();
    return { id, ar: small.ar };
  }

  /** The picture behind a link, from then on one like any other. */
  async addFrom(url: string): Promise<{ id: string; ar: number }> {
    const answer = await this.#o.api.fetch(url);
    if (!answer.ok) throw new PictureError(answer.error === "unavailable" ? "offline" : "not-reached");
    return this.add(answer.value);
  }

  /** The same address for the same picture while the page is open. */
  url(id: string): Promise<string | null> {
    let url = this.#urls.get(id);
    if (!url) {
      url = this.#blob(id).then((blob) => {
        if (blob && !this.#isClosed) return URL.createObjectURL(blob);
        this.#urls.delete(id); // offline: ask again next time
        return null;
      });
      this.#urls.set(id, url);
    }
    return url;
  }

  /** Sends what waits. Call it whenever the server may be there again. */
  send(): Promise<void> {
    this.#hasMore = true;
    return (this.#sending ??= this.#sendAll());
  }

  close(): void {
    this.#isClosed = true;
    for (const url of this.#urls.values()) void url.then((address) => address && URL.revokeObjectURL(address));
    this.#urls.clear();
    this.#memory.clear();
    void this.#disk?.then((disk) => disk.close(), () => {});
  }

  async #blob(id: string): Promise<Blob | null> {
    const kept = this.#memory.get(id) ?? (await this.#open().then((disk) => disk.get(id)).catch(reported));
    // iOS has been seen to give back something that is no picture any more.
    if (kept?.blob instanceof Blob) return kept.blob;
    let answer = await this.#o.api.get(id);
    for (const wait of this.#o.retries) {
      if (answer.ok || this.#isClosed) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (!this.#isClosed) answer = await this.#o.api.get(id);
    }
    if (!answer.ok) return null;
    await this.#keep({ id, blob: answer.value, state: "sent" });
    return answer.value;
  }

  async #sendAll(): Promise<void> {
    try {
      while (this.#hasMore) {
        this.#hasMore = false;
        if (!(await this.#sendWaiting())) return;
      }
    } finally {
      // Before anybody waiting for this one goes on, or their own call would join a finished one.
      this.#sending = undefined;
    }
  }

  /** False when the server takes nothing now. */
  async #sendWaiting(): Promise<boolean> {
    const stored = (await this.#open().then((disk) => disk.unsent()).catch(reported)) ?? [];
    const waiting = new Map([...stored, ...this.#memory.values()].filter(({ state }) => state === "unsent").map((photo) => [photo.id, photo]));
    for (const photo of waiting.values()) {
      if (this.#isClosed) return false;
      const answer = await this.#o.api.put(photo.id, photo.blob);
      if (answer.ok) {
        this.#saidFull = false;
        await this.#keep({ ...photo, state: "sent" });
      }
      else if (answer.error === "unavailable") return false; // the next call tries again
      else {
        if (answer.error === "refused") await this.#keep({ ...photo, state: "refused" });
        // A full storage may have room later: it is asked again each time, and told of once.
        if (answer.error === "refused" || !this.#saidFull) this.#o.onRefused(answer.error);
        if (answer.error === "full") {
          this.#saidFull = true;
          return false;
        }
      }
    }
    return true;
  }

  async #keep(photo: StoredPhoto): Promise<void> {
    if (this.#isClosed) return;
    try {
      await (await this.#open()).put(photo);
      this.#memory.delete(photo.id);
    } catch (error) {
      reported(error);
      this.#memory.set(photo.id, photo);
    }
  }

  #open(): Promise<PhotoDisk> {
    if (!this.#disk) {
      this.#disk = this.#o.disk();
      this.#disk.catch(() => (this.#disk = undefined));
    }
    return this.#disk;
  }
}

/** The device's store failed: the picture lives in memory and on the server. */
function reported(error: unknown): undefined {
  console.warn("life: the pictures' store on this device does not answer", error);
}
