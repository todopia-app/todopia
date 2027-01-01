import type { Photos } from "./planner.svelte";
import { shrinkPicture, type SmallPicture } from "./shrink";

/** Pictures for a planner that keeps nothing. */
export function memoryPhotos(shrink: (file: Blob) => Promise<SmallPicture> = shrinkPicture): Photos {
  const urls = new Map<string, string>();
  const add = async (file: Blob) => {
    const { blob, ar } = await shrink(file);
    const id = crypto.randomUUID();
    urls.set(id, URL.createObjectURL(blob));
    return { id, ar };
  };
  return {
    add,
    addFrom: async (url) => add(await (await fetch(url)).blob()),
    url: (id) => Promise.resolve(urls.get(id) ?? null),
  };
}
