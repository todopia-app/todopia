import type { PhotoDisk, StoredPhoto } from "./photo-disk";
import type { PhotoAnswer, PhotoError } from "./photo-api";

// Files of the life pages on this device first, on the server in the background: the pictures (`photos.ts`) and the books
// (`book-files.ts`). What no record names any more the server clears away itself.

export interface StoredFilesOptions {
  /** Opened on first use. */
  disk: () => Promise<PhotoDisk>;
  api: {
    put(id: string, blob: Blob): Promise<PhotoAnswer<null>>;
    get(id: string, onprogress?: (share: number) => void): Promise<PhotoAnswer<Blob>>;
  };
  /** A file stays on this device only: the storage is full, or the server refuses it. */
  onRefused?: (why: "full" | "refused") => void;
}

export class StoredFiles {
  readonly #o: Required<StoredFilesOptions>;
  #disk: Promise<PhotoDisk> | undefined;
  /** The only copy where the disk is full or closed. */
  readonly #memory = new Map<string, StoredPhoto>();
  #sending: Promise<void> | undefined;
  /** Something came in since the waiting files were last looked up. */
  #hasMore = false;
  #isClosed = false;
  #saidFull = false;

  constructor(options: StoredFilesOptions) {
    this.#o = { onRefused: () => {}, ...options };
  }

  protected get isClosed(): boolean {
    return this.#isClosed;
  }

  /** Sends what waits. Call it whenever the server may be there again. */
  send(): Promise<void> {
    this.#hasMore = true;
    return (this.#sending ??= this.#sendAll());
  }

  close(): void {
    this.#isClosed = true;
    this.#memory.clear();
    void this.#disk?.then((disk) => disk.close(), () => {});
  }

  /** A new one: kept, then sent. */
  protected async take(id: string, blob: Blob): Promise<void> {
    await this.#keep({ id, blob, state: "unsent" });
    void this.send();
  }

  /** From this device, else from the server, and then kept here. */
  protected async find(id: string, onprogress?: (share: number) => void, retries: readonly number[] = []): Promise<PhotoAnswer<Blob>> {
    const kept = this.#memory.get(id) ?? (await this.#open().then((disk) => disk.get(id)).catch(reported));
    // iOS has been seen to give back something that is no file any more.
    if (kept?.blob instanceof Blob) return { ok: true, value: kept.blob };
    let answer = await this.#o.api.get(id, onprogress);
    for (const wait of retries) {
      if (answer.ok || this.#isClosed) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (!this.#isClosed) answer = await this.#o.api.get(id, onprogress);
    }
    if (answer.ok) await this.#keep({ id, blob: answer.value, state: "sent" });
    return answer;
  }

  /** Lets go of the files on this device that nothing names any more. Their records must all be here. */
  async keepOnly(isNamed: (id: string) => boolean): Promise<void> {
    try {
      const disk = await this.#open();
      for (const id of await disk.ids()) if (!isNamed(id) && !this.#isClosed) await disk.drop(id);
    } catch (error) {
      reported(error);
    }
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
    const waiting = new Map([...stored, ...this.#memory.values()].filter(({ state }) => state === "unsent").map((file) => [file.id, file]));
    for (const file of waiting.values()) {
      if (this.#isClosed) return false;
      const answer = await this.#o.api.put(file.id, file.blob);
      if (answer.ok) {
        this.#saidFull = false;
        await this.#keep({ ...file, state: "sent" });
      } else if (answer.error === "unavailable") return false; // the next call tries again
      else {
        if (answer.error === "refused") await this.#keep({ ...file, state: "refused" });
        this.#tell(answer.error);
        if (answer.error === "full") return false;
      }
    }
    return true;
  }

  /** A full storage may have room later: it is asked again each time, and told of once. */
  #tell(why: Exclude<PhotoError, "unavailable">): void {
    if (why === "refused" || !this.#saidFull) this.#o.onRefused(why);
    if (why === "full") this.#saidFull = true;
  }

  async #keep(file: StoredPhoto): Promise<void> {
    if (this.#isClosed) return;
    try {
      await (await this.#open()).put(file);
      this.#memory.delete(file.id);
    } catch (error) {
      reported(error);
      this.#memory.set(file.id, file);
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

/** The device's store failed: the file lives in memory and on the server. */
function reported(error: unknown): undefined {
  console.warn("life: the files' store on this device does not answer", error);
}
