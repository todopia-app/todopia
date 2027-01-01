import grounds from "./media/grounds.json";
import { FIRST, type PlaceId } from "./places";
import { openStillApp, type StillApp } from "./still-app";
import { addressOf, isDark, nextPlace, placeIn } from "./theme-address";

// The places (the themes of the app): a tap on a round window, and its place opens from there over the whole picture. The
// page's own colours go with it. Built on radio buttons, so the keyboard and a screen reader have it for nothing.
//
// The pictures have no words, so that one set serves every language. What opens from the window is the picture, at once; then the app
// itself stands there (`still-app.ts`), and its words come up. Only the place the page opens in has a picture with words in each
// language: it is in the HTML.

const PICTURES = import.meta.glob<string>("./media/places/*-{wide,phone}.webp", { eager: true, query: "?url", import: "default" });
/** Once, when the block is first seen and nobody has touched it: what a tap does. */
const SHOWN: PlaceId = "blossom";
const SHOW_AFTER_MS = 1100;
const OPENS_MS = 950;
const WORDS_MS = 320;
/** How far from the screen the app is put away. */
const APP_STAYS = "700px";

const wide = matchMedia("(min-width: 768px)");
const still = matchMedia("(prefers-reduced-motion: reduce)");

export interface Places {
  /** Where the page stands. */
  readonly current: PlaceId;
  /** Its pictures, as a laptop and as a phone show it; without words, but for the first. */
  readonly pictures: { wide: string; phone: string };
}

/** @param ongo told of every new place, and of the first. */
export function startPlaces(page: HTMLElement, language: string, ongo: (id: PlaceId) => void): Places {
  const find = <E extends Element>(selector: string) => page.querySelector<E>(selector)!;
  const block = find<HTMLElement>("#places");
  const view = find<HTMLElement>(".lp-view");
  const onward = find<HTMLButtonElement>(".lp-onward");
  const strip = find<HTMLElement>(".lp-windows");
  const where = find<HTMLElement>(".lp-where");
  const base = find<HTMLImageElement>(".lp-world img");
  const hero = find("[data-hero] picture");
  const labels = [...strip.querySelectorAll<HTMLLabelElement>("label")];
  const labelOf = (id: PlaceId) => labels.find((label) => label.dataset.place === id)!;

  const first = { wide: hero.querySelector("source")!.srcset, phone: hero.querySelector("img")!.src };
  const pictureOf = (id: PlaceId, layout: "wide" | "phone") => (id === FIRST ? first[layout] : PICTURES[`./media/places/${id}-${layout}.webp`]!);
  const urlOf = (id: PlaceId) => pictureOf(id, wide.matches ? "wide" : "phone");
  const loads = new Map<string, Promise<HTMLImageElement>>();
  /** The picture, decoded: what is shown next costs no frame. */
  function load(id: PlaceId): Promise<HTMLImageElement> {
    const url = urlOf(id);
    const known = loads.get(url);
    if (known) return known;
    const image = Object.assign(new Image(), { src: url });
    const loading = image.decode().then(() => image);
    loads.set(url, loading);
    // Asked for again after a broken connection.
    loading.catch(() => loads.delete(url));
    return loading;
  }
  /** Both the picture of a wide screen and of a phone: the screen can be turned. */
  function hang(picture: Element, id: PlaceId) {
    picture.querySelector("source")!.srcset = pictureOf(id, "wide");
    picture.querySelector("img")!.src = pictureOf(id, "phone");
  }

  let app: StillApp | undefined;
  /** What opened over the app, in turn: it goes when the app stands in the last of them, or the picture below is that one. */
  let opened: HTMLElement[] = [];
  function uncover(ms: number) {
    for (const world of opened) {
      if (ms === 0) world.remove();
      else world.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-out", fill: "forwards" }).onfinish = () => world.remove();
    }
    opened = [];
  }
  let isSeen = false;
  /** With saved data the first picture, which has its words, is enough. */
  function comeNear() {
    if (isSeen && !(saves && current === FIRST)) app ??= openStillApp(view, onward, language, current, onDressed);
  }
  /** The app stands in `id`. */
  function onDressed(id: PlaceId) {
    if (id === current && !opening) uncover(still.matches ? 0 : WORDS_MS);
  }

  const saves = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
  let current: PlaceId = FIRST;
  let touched = false;
  let opening: Animation | undefined;
  let turn = 0;

  function paint(id: PlaceId) {
    const ground = grounds[id];
    for (const layout of ["wide", "phone"] as const) {
      page.style.setProperty(`--${layout}-top`, ground[layout][0]!);
      page.style.setProperty(`--${layout}-bottom`, ground[layout][1]!);
    }
    page.toggleAttribute("data-night", isDark(ground.phone[1]!));
    where.textContent = labelOf(id).dataset.where!;
  }

  /** Opens a place from a point of the window (`clientX`, `clientY`), or from its own round window. */
  async function go(id: PlaceId, from?: { x: number; y: number }) {
    if (id === current) return;
    current = id;
    const mine = ++turn;
    const label = labelOf(id);
    label.querySelector("input")!.checked = true;
    reveal(label);
    let image: HTMLImageElement;
    try {
      image = await load(id);
    } catch (error) {
      console.warn(`chill: the picture of ${id} did not load`, error);
      return;
    }
    if (mine !== turn) return;
    // A tap during the last one: that one is there at once.
    opening?.finish();
    paint(id);
    ongo(id);
    // The first screen stands there, too, when somebody comes back up.
    hang(hero, id);
    comeNear();
    app?.prepare(id);
    const world = document.createElement("div");
    world.className = "lp-world";
    world.append(image);
    onward.before(world);
    opened.push(world);
    /** The picture below is this one, too; over it the app goes there. */
    const arrive = () => {
      hang(base.parentElement!, id);
      if (app) return app.enter(id);
      // It takes over once it is drawn.
      void base.decode().catch(() => {}).then(() => mine === turn && !app && uncover(0));
    };
    if (still.matches) return arrive();

    where.animate([{ opacity: 0, transform: "translateY(0.25em)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: "ease-out" });
    const box = view.getBoundingClientRect();
    const round = label.querySelector(".lp-window")!.getBoundingClientRect();
    const x = (from?.x ?? round.x + round.width / 2) - box.x;
    const y = (from?.y ?? round.y + round.height / 2) - box.y;
    const reach = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
    const circle = (radius: number) => `circle(${radius}px at ${x}px ${y}px)`;
    const mover = world.animate([{ clipPath: circle(from ? 0 : round.width / 2) }, { clipPath: circle(reach) }], { duration: OPENS_MS, easing: "cubic-bezier(0.45, 0.05, 0.2, 1)", fill: "forwards" });
    opening = mover;
    mover.onfinish = () => {
      if (opening === mover) opening = undefined;
      // Another one opens already: that one arrives for both.
      if (mine === turn) arrive();
    };
  }

  function reveal(label: HTMLElement) {
    strip.scrollTo({ left: label.offsetLeft - (strip.clientWidth - label.offsetWidth) / 2, behavior: still.matches ? "auto" : "smooth" });
  }

  function choose(id: PlaceId, from?: { x: number; y: number }) {
    touched = true;
    history.replaceState(history.state, "", addressOf(location.href, id));
    void go(id, from);
  }
  strip.addEventListener("change", (event) => choose((event.target as HTMLInputElement).value as PlaceId));
  onward.addEventListener("click", (event) => choose(nextPlace(current), event.detail ? { x: event.clientX, y: event.clientY } : undefined));
  // Under the pointer already: the tap that follows finds the picture here.
  strip.addEventListener("pointerover", (event) => {
    const id = (event.target as Element).closest<HTMLElement>("[data-place]")?.dataset.place as PlaceId | undefined;
    if (id) void load(id).catch(() => {});
  });

  // The address stands in a place: the page opens there, its first screen too.
  const asked = placeIn(location.search);
  if (asked && asked !== FIRST) {
    current = asked;
    labelOf(asked).querySelector("input")!.checked = true;
    hang(hero, asked);
    hang(base.parentElement!, asked);
    paint(asked);
  }
  ongo(current);
  void hero.querySelector("img")!.decode().catch(() => {}).then(() => hero.parentElement!.toggleAttribute("data-shown", true));

  // Near the block the pictures of the windows in sight are fetched one after another, so that a tap is answered at once.
  let queue = Promise.resolve();
  const inSight = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) if (isIntersecting) queue = queue.then(() => load((target as HTMLElement).dataset.place as PlaceId)).then(() => {}, () => {});
    },
    { root: strip },
  );
  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry!.isIntersecting) return;
      near.disconnect();
      reveal(labelOf(current));
      if (saves) return;
      queue = queue.then(() => load(nextPlace(current))).then(() => {}, () => {});
      for (const label of labels) inSight.observe(label);
    },
    { rootMargin: "200px" },
  );
  near.observe(block);
  // The app comes with the first of the picture in sight, which has its words until then, and stays while the block is near.
  new IntersectionObserver(([entry]) => {
    isSeen = entry!.isIntersecting;
    comeNear();
  }).observe(view);
  new IntersectionObserver(
    ([entry]) => {
      if (entry!.isIntersecting) return;
      app?.leave();
      app = undefined;
      if (!opening) uncover(0);
    },
    { rootMargin: APP_STAYS },
  ).observe(view);

  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry!.isIntersecting) return;
      seen.disconnect();
      setTimeout(() => {
        if (!touched && !asked && !still.matches) void go(SHOWN);
      }, SHOW_AFTER_MS);
    },
    { threshold: 0.7 },
  );
  seen.observe(view);

  return {
    get current() {
      return current;
    },
    get pictures() {
      return { wide: pictureOf(current, "wide"), phone: pictureOf(current, "phone") };
    },
  };
}
