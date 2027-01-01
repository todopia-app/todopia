import { WINDOW } from "./app-window";
import { PLACES, type PlaceId } from "./places";

// Today in a place, as the app shows it, in the page's language: a frame that stands still (`src/app/demo/day/still.ts`) over the
// picture of that place, which has no words. One set of pictures serves every language, and what is read is always the app itself.

/** From here on the page shows the wide picture. */
const WIDE = "(min-width: 768px)";
const hourOf = (id: PlaceId) => PLACES.find((place) => place.id === id)!.hour;

export const stillAddress = (language: string, id: PlaceId) => `/chill/day/#lang=${language}&theme=${id}&hour=${hourOf(id)}&still`;

export interface StillApp {
  /** It may be wanted soon. */
  prepare(id: PlaceId): void;
  /** Goes there; `ondressed` hears of it, once for each time it stands in a place. */
  enter(id: PlaceId): void;
  leave(): void;
}

/** Puts the frame over the picture in `view`, which it covers as the picture does: whole, and cut at the sides or at the foot. */
export function openStillApp(view: HTMLElement, before: Element | null, language: string, id: PlaceId, ondressed: (id: PlaceId) => void = () => {}, wideFrom = WIDE): StillApp {
  const wide = matchMedia(wideFrom);
  const frame = document.createElement("iframe");
  frame.className = "lp-still";
  // The picture below says what there is to see, and the button over it is what one presses.
  frame.tabIndex = -1;
  frame.ariaHidden = "true";
  frame.src = stillAddress(language, id);
  const aim = () => {
    const [width, height] = WINDOW[wide.matches ? "wide" : "phone"];
    const scale = Math.max(view.clientWidth / width, view.clientHeight / height);
    Object.assign(frame.style, { width: `${width}px`, height: `${height}px`, transform: `translateX(${(view.clientWidth - width * scale) / 2}px) scale(${scale})` });
  };
  const size = new ResizeObserver(aim);
  const tell = (message: object) => frame.contentWindow?.postMessage(message, location.origin);
  let isReady = false;
  let wanted = id;
  const hear = ({ origin, source, data }: MessageEvent<{ dressed?: PlaceId } | null>) => {
    if (origin !== location.origin || source !== frame.contentWindow || typeof data !== "object" || !data?.dressed) return;
    isReady = true;
    // While it loaded the page went on.
    if (data.dressed !== wanted) return tell({ theme: wanted, hour: hourOf(wanted) });
    frame.classList.add("on");
    ondressed(wanted);
  };
  addEventListener("message", hear);
  aim();
  view.insertBefore(frame, before);
  size.observe(view);
  return {
    prepare: (next) => isReady && tell({ prepare: next }),
    enter(next) {
      wanted = next;
      if (isReady) tell({ theme: next, hour: hourOf(next) });
    },
    leave() {
      size.disconnect();
      removeEventListener("message", hear);
      frame.remove();
    },
  };
}
