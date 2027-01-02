import { wrap, type IDBPDatabase } from "idb";
import { LIFE_PHOTOS_DB } from "../blob/name";

// Where a device keeps the files of the life pages: the pictures (pinboard, book covers) in one IndexedDB database, the
// person's own books in another, so that neither can hold up the planner's. A file is written here before it is sent, and
// stays for reading offline.


const STORE = "photos";

export interface StoredPhoto {
  id: string;
  blob: Blob;
  /** `refused`: the server will never take it; it stays on this device. */
  state: "unsent" | "sent" | "refused";
}

export interface PhotoDisk {
  get(id: string): Promise<StoredPhoto | undefined>;
  put(photo: StoredPhoto): Promise<void>;
  unsent(): Promise<StoredPhoto[]>;
  ids(): Promise<string[]>;
  drop(id: string): Promise<void>;
  close(): void;
}

export async function openPhotoDisk(factory: IDBFactory = indexedDB, name = LIFE_PHOTOS_DB): Promise<PhotoDisk> {
  const db = await open(factory, name);
  let isClosed = false;
  // A deletion (sign-out) or a newer page: let go at once, or it would wait for this one.
  db.addEventListener("versionchange", () => {
    isClosed = true;
    db.close();
  });
  const alive = (): IDBPDatabase => {
    if (isClosed) throw new DOMException("The pictures' database is closed", "InvalidStateError");
    return db;
  };
  return {
    get: async (id) => (await alive().get(STORE, id)) as StoredPhoto | undefined,
    put: async (photo) => void (await alive().put(STORE, photo)),
    unsent: async () => ((await alive().getAll(STORE)) as StoredPhoto[]).filter(({ state }) => state === "unsent"),
    ids: async () => (await alive().getAllKeys(STORE)) as string[],
    drop: async (id) => void (await alive().delete(STORE, id)),
    close() {
      isClosed = true;
      db.close();
    },
  };
}

function open(factory: IDBFactory, name: string): Promise<IDBPDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(wrap(request.result) as IDBPDatabase);
    request.onerror = () => reject(request.error ?? new Error("The pictures' database did not open"));
    request.onblocked = () => reject(new Error("The pictures' database is held by another page"));
  });
}
