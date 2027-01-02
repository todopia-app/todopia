import { uuidv7 } from "../core/id";
import { errorOf, type PhotoAnswer, type PhotoError } from "./photo-api";
import type { BookFiles, FileAnswer } from "./planner.svelte";
import { BOOK_MIME, type BookFormat } from "./reading/types";
import { StoredFiles, type StoredFilesOptions } from "./stored-files";

// The files of the person's own books (ADR 0114). They go to the store and come from it by presigned addresses that the
// server gives (`api/lifeapi/files.go`); the server itself never has the bytes.

export class BookFileStore extends StoredFiles implements BookFiles {
  constructor(options: Omit<StoredFilesOptions, "api"> & { api?: StoredFilesOptions["api"] }) {
    super({ api: bookFileApi(), ...options });
  }

  async add(file: Blob, format: BookFormat): Promise<string> {
    const id = uuidv7();
    // What a system calls it is often nothing at all; the address is signed for this name.
    await this.take(id, file.slice(0, file.size, BOOK_MIME[format]));
    return id;
  }

  async read(id: string, onprogress?: (share: number) => void): Promise<FileAnswer> {
    const found = await this.find(id, onprogress);
    return found.ok ? { file: found.value } : { missing: found.error === "refused" ? "absent" : "offline" };
  }
}

const failed = (error: PhotoError): { ok: false; error: PhotoError } => ({ ok: false, error });

export function bookFileApi(send: typeof fetch = (...a) => fetch(...a)): StoredFilesOptions["api"] {
  const ask = async <T>(id: string, init: RequestInit): Promise<PhotoAnswer<T>> => {
    const answer = await send(`/api/life/files/${id}`, { credentials: "same-origin", ...init });
    return answer.ok ? { ok: true, value: (await answer.json()) as T } : failed(errorOf(answer.status));
  };
  return {
    async put(id, blob) {
      try {
        const to = await ask<{ url: string; headers: Record<string, string> }>(id, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mime: blob.type, size: blob.size }),
        });
        if (!to.ok) return to;
        // The store's own refusals say nothing about the file: the address ran out, or it is busy.
        const { ok } = await send(to.value.url, { method: "PUT", headers: to.value.headers, body: blob });
        return ok ? { ok: true, value: null } : failed("unavailable");
      } catch {
        return failed("unavailable");
      }
    },
    async get(id, onprogress) {
      try {
        const from = await ask<{ url: string }>(id, {});
        if (!from.ok) return from;
        const answer = await send(from.value.url);
        return answer.ok ? { ok: true, value: await whole(answer, onprogress) } : failed("unavailable");
      } catch {
        return failed("unavailable");
      }
    },
  };
}

async function whole(answer: Response, onprogress?: (share: number) => void): Promise<Blob> {
  const size = Number(answer.headers.get("Content-Length"));
  if (!answer.body || !onprogress || !size) return answer.blob();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let here = 0;
  const reader = answer.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(part.value);
    onprogress(Math.min(1, (here += part.value.length) / size));
  }
  return new Blob(parts);
}
