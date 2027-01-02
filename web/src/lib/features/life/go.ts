import { getContext, setContext } from "svelte";
import { isLifeArea, pageOfPath, type LifeArea, type LifePage } from "../../life/pages";

/** Goes to a page beside the calendar, or to the calendar itself. */
export type Go = (page: LifePage | "calendar", area?: LifeArea) => void;

const KEY = Symbol("go");
export const provideGo = (go: Go): Go => setContext(KEY, go);
export const useGo = (): Go => getContext<Go>(KEY);

/** Opens a book with a file for reading. */
export type Read = (book: string) => void;
const READ = Symbol("read");
export const provideRead = (read: Read): Read => setContext(READ, read);
export const useRead = (): Read => getContext<Read>(READ);

/**
 * The page a plain click on a link of ours asks for; undefined for every other click: a new tab, another address. The
 * pages write real addresses (`/app/journal`), so a link can be opened beside this page like any other.
 */
export function pageOfClick(event: MouseEvent): { page: LifePage | "calendar"; area?: LifeArea } | undefined {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined;
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  const [, part = "", area] = link?.getAttribute("href")?.match(/^\/app\/([a-z]+)(?:\/([a-z]+))?$/) ?? [];
  if (part === "calendar") return { page: part };
  const page = pageOfPath(part);
  if (!page) return undefined;
  return { page, ...(isLifeArea(area) && { area }) };
}
