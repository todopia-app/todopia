import type * as Live from "./live";
import { startFirstScreen, type FirstScreen } from "./first-screen";
import { startPlaces } from "./places-show";
import { languageOfTag } from "../lib/core/i18n/languages";
import { languageChoice, writeMirror } from "../lib/core/i18n/resolve";
import { decorateLinks, pageTouch, sendPageview } from "../lib/stats";

// The script of the page: the places, the live pieces of the app as they come near, the bar under the thumb. Without it the
// page reads completely and buys; the pieces are missing.

// The visit, counted on our own server without cookies, and the links into the app that carry where it came from (`landing/stats.ts`).
decorateLinks(document, pageTouch());
sendPageview(location.pathname.replace(/^\/chill(?=\/)/, ""), pageTouch());

const page = document.querySelector<HTMLElement>(".lp")!;
const tag = document.documentElement.lang;
/** As the app names it: the tag of Serbian says its letters, too. */
const language = tag.split("-")[0]!;

let live: Promise<typeof Live> | undefined;
/** Told of every place, the first one while it is not there yet. */
let first: FirstScreen | undefined = undefined as FirstScreen | undefined;
/** The pieces of the app, asked for once, dressed in the place where the page stands. */
const pieces = (): Promise<typeof Live> =>
  (live ??= import("./live")
    .then(async (loaded) => {
      // The app's words, which come along, named the browser's language here; the page is in its own.
      document.documentElement.lang = tag;
      await loaded.dress(places.current);
      return loaded;
    })
    .catch((error: unknown) => {
      live = undefined;
      throw error;
    }));
const places = startPlaces(page, language, (id) => {
  void live?.then(({ dress }) => dress(id));
  first?.dress(id);
});

/** How far below the screen a piece is fetched. */
const AHEAD = "900px";
const coming = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      coming.unobserve(target);
      pieces()
        .then(({ put }) => put(target as HTMLElement, language))
        .catch((error: unknown) => console.warn("chill: a piece of the app did not load", error));
    }
  },
  { rootMargin: `${AHEAD} 0px` },
);
for (const place of page.querySelectorAll("[data-live]")) coming.observe(place);
first = startFirstScreen(page.querySelector<HTMLElement>(".lp-device")!, language, () => places.current);

// Something of one's own goes into the week, once, when the week is in view.
const week = page.querySelector<HTMLElement>(".lp-week")!;
const looked = new IntersectionObserver(
  ([entry]) => {
    if (!entry!.isIntersecting) return;
    looked.disconnect();
    week.toggleAttribute("data-seen", true);
  },
  { threshold: 0.6 },
);
looked.observe(week);

// Buying, over the page; fetched with the first press. Where even that fails the button does what it does without a script: it
// leads to the price.
async function buy(opener: HTMLElement | null) {
  try {
    const { openSheet } = await import("./buy/open");
    openSheet(page, { words: JSON.parse(page.querySelector<HTMLElement>("[data-sheet]")!.dataset.sheet!), language, place: places.current, pictures: places.pictures, opener });
  } catch (error) {
    console.warn("chill: the purchase did not open", error);
    location.hash = "price";
  }
}
page.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-buy]");
  if (!button || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  void buy(button);
});
// `/?buy`, for a link in a message: the offer at once.
if (new URLSearchParams(location.search).has("buy")) {
  const address = new URL(location.href);
  address.searchParams.delete("buy");
  history.replaceState(history.state, "", address);
  void buy(null);
}

// The bar with the price on a phone: there once the first button is gone, away wherever another one is in sight.
const sticky = page.querySelector<HTMLElement>(".lp-sticky")!;
const near = new Set<Element>();
const buying = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) near[isIntersecting ? "add" : "delete"](target);
    const isUp = near.size === 0;
    sticky.toggleAttribute("data-up", isUp);
    sticky.inert = !isUp;
  },
  { rootMargin: "0px 0px 40px" },
);
for (const spot of page.querySelectorAll("#hero .lp-buy, .lp-midway .lp-buy, #places .lp-strip, .lp-offer, .lp-levels, #final .lp-buy, footer")) buying.observe(spot);

const languages = page.querySelector<HTMLDetailsElement>(".lp-languages")!;
function remember(language: string) {
  let kept: Storage | undefined;
  try {
    kept = localStorage;
  } catch {
    // Forbidden storage: the choice holds as long as the address does.
  }
  writeMirror(kept, languageChoice(language));
}
// The languages of the visitor's browser stand first.
const list = languages.querySelector("ul")!;
for (const tag of [...navigator.languages].reverse()) {
  const own = languageOfTag(tag);
  if (own) list.prepend(list.querySelector(`[data-language="${own}"]`)!.parentElement!);
}
// The choice holds for the next visit (`public/chill/first-visit.js`), and for the app.
list.addEventListener("click", (event) => {
  const chosen = (event.target as Element).closest<HTMLElement>("[data-language]")?.dataset.language;
  if (chosen) remember(chosen);
});
addEventListener("click", (event) => {
  if (!languages.contains(event.target as Node)) languages.open = false;
});
languages.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !languages.open) return;
  languages.open = false;
  languages.querySelector("summary")!.focus();
});
