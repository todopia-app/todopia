import { mount, unmount } from "svelte";
import type { PlaceId } from "../places";
import Sheet, { type SheetWords } from "./Sheet.svelte";

/** Opens the purchase over the page; a phone's Back closes it instead of leaving the page (inside Instagram it would). */
export function openSheet(page: HTMLElement, o: { words: SheetWords; language: string; place: PlaceId; pictures: { wide: string; phone: string }; opener: HTMLElement | null }): void {
  const target = document.createElement("div");
  document.body.append(target);
  const { overflow } = document.documentElement.style;
  document.documentElement.style.overflow = "hidden";
  page.inert = true;
  history.pushState({ buying: true }, "");
  let isOpen = true;
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    removeEventListener("popstate", close);
    void unmount(sheet);
    target.remove();
    document.documentElement.style.overflow = overflow;
    page.inert = false;
    o.opener?.focus({ preventScroll: true });
  };
  addEventListener("popstate", close);
  // The entry goes with it; Back, which has taken it already, comes here through `popstate`.
  const sheet = mount(Sheet, { target, props: { words: o.words, language: o.language, place: o.place, pictures: o.pictures, onclose: () => history.back() } });
}
