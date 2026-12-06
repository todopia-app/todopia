// The live demo fills the page's width (owner 2026-11-26), so a wheel over it would scroll the calendar and the page
// would seem stuck. Until the visitor presses inside the frame (a click, the start of a drag: that press itself works),
// an up or down wheel over it scrolls the page; once pressed, the calendar takes the wheel, until the pointer leaves the
// frame or Esc hands it back (and the keyboard focus with it, so the arrows and Space scroll the page). An Esc that
// finds something open in the demo (a popup: an editor, a menu, ⌘K, a list; a new task's draft; typing in a field:
// `busy`) only does the demo's part, closing or cancelling it; the next one hands back.
// Taken, the frame glides fully into view (owner 2026-11-27: a visitor who scrolled past saw half a demo); after the
// press ends, since a page moving under a press would break its click or drag. Sideways wheels (the days) and pinches (the hours' zoom) always reach the calendar;
// a sideways wheel also takes the demo as a press does (owner 2026-11-28: scrolling the days is using it), with the
// keyboard focus, and glides it into view at once (no press to wait for); so does a theme swatch's click (the
// `tp:take-demo` event, owner 2026-11-30). On a touch screen a cover
// over the frame lets a swipe scroll the page; a tap lifts it (`Tap to try it`), and the frame scrolled out of view puts
// it back. The frame is same-origin (`/app/demo`), so its window takes the listeners. Independent of the other scripts.
//
// The page scroll it makes feels like the browser's own: a trackpad's stream of small deltas (its momentum included)
// moves the page as it comes; a mouse wheel's notch (a line or page delta, or a legacy `wheelDeltaY` in steps of 120)
// glides there over a few frames, and quick notches add up to one glide.

const box = document.querySelector<HTMLElement>(".demo");
const frame = box?.querySelector<HTMLIFrameElement>('iframe[name="demo"]');

/** What an Esc in the demo closes or cancels first: its popovers and dialogs, menus, option lists and drafts. */
const OPEN = '[role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"], [data-draft]';
/** A field that takes typing: an Esc in it cancels the typing (a draft, a search, a rename). */
const TYPING = "textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range])";

if (box && frame) {
  let engaged = false;
  /** A press took the demo: the frame is revealed once it ends. */
  let revealOnRelease = false;
  const engage = (on: boolean) => {
    engaged = on;
    box.classList.toggle("engaged", on);
  };

  const LINE_PX = 16;
  /** The glide's target scroll position while a notch's glide runs, and its frame. */
  let target: number | undefined;
  let glide = 0;
  const step = () => {
    const left = (target ?? window.scrollY) - window.scrollY;
    if (target === undefined || Math.abs(left) <= 1) {
      if (target !== undefined) window.scrollTo({ top: target, behavior: "instant" });
      target = undefined;
      glide = 0;
      return;
    }
    // A quarter of the way each frame (about a quarter of a second for one notch), at least a pixel.
    window.scrollBy({ top: Math.sign(left) * Math.max(1, Math.abs(left) / 4), behavior: "instant" });
    glide = requestAnimationFrame(step);
  };
  const glideBy = (by: number) => {
    const end = document.documentElement.scrollHeight - window.innerHeight;
    target = Math.min(end, Math.max(0, (target ?? window.scrollY) + by));
    if (!glide) glide = requestAnimationFrame(step);
  };
  const stopGlide = () => {
    if (glide) cancelAnimationFrame(glide);
    target = undefined;
    glide = 0;
  };
  const scrollNow = (by: number) => {
    // A trackpad's deltas take over from a glide in flight.
    stopGlide();
    window.scrollBy({ top: by, behavior: "instant" });
  };
  /** Glides the page so the whole frame shows under the sticky top bar (centred in the room left), if it does not.
      `ownGlide`: by this script's frames, which a sideways swipe's stream of wheel events does not cut short as it does
      the browser's smooth scroll. */
  const reveal = (ownGlide = false) => {
    const bar = document.querySelector<HTMLElement>(".top")?.getBoundingClientRect().bottom ?? 0;
    const r = box.getBoundingClientRect();
    if (r.top >= bar && r.bottom <= window.innerHeight) return;
    const room = window.innerHeight - bar;
    const top = bar + Math.max(0, (room - r.height) / 2);
    stopGlide();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (ownGlide && !calm) glideBy(r.top - top);
    else window.scrollBy({ top: r.top - top, behavior: calm ? "instant" : "smooth" });
  };
  const released = () => {
    if (!revealOnRelease) return;
    revealOnRelease = false;
    reveal();
  };
  /** Something in the demo an Esc closes or cancels: an open popup or draft, or text being typed. */
  const busy = (doc: Document) => {
    // Not `instanceof HTMLElement`: the frame's elements come from its own window's classes.
    const at = doc.activeElement as HTMLElement | null;
    if (at && (at.isContentEditable || at.matches(TYPING))) return true;
    return [...doc.querySelectorAll<HTMLElement>(OPEN)].some((el) => el.checkVisibility?.() ?? el.isConnected);
  };
  const isNotch = (e: WheelEvent) => {
    const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
    return e.deltaMode !== 0 || (legacy !== undefined && legacy !== 0 && legacy % 120 === 0);
  };
  const listen = () => {
    const w = frame.contentWindow;
    if (!w || w.location.href === "about:blank") return;
    w.addEventListener(
      "wheel",
      (e) => {
        if (engaged || e.ctrlKey) return;
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          // The days scroll on (not prevented); the demo is taken and comes fully into view.
          engage(true);
          frame.focus({ preventScroll: true });
          reveal(true);
          return;
        }
        e.preventDefault();
        const by = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
        if (isNotch(e)) glideBy(by);
        else scrollNow(by);
      },
      { passive: false, capture: true },
    );
    // A press stops a glide in flight: the page holds still under the pointer that took the calendar.
    w.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "mouse") return;
        stopGlide();
        if (!engaged) revealOnRelease = true;
        engage(true);
      },
      { capture: true },
    );
    w.addEventListener("pointerup", released, { capture: true });
    w.addEventListener("pointercancel", released, { capture: true });
    // Esc: the demo's own Esc runs first (it closes an editor, clears a focus ring), then the page takes over, unless
    // something was open when it was pressed (looked at here, in the capture phase, before the demo closes it).
    w.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape" || !engaged || e.isComposing || busy(w.document)) return;
        setTimeout(() => {
          engage(false);
          frame.blur();
          window.focus();
        });
      },
      { capture: true },
    );
    // The pointer left the frame's window (not while a button is held: a drag may cross its edge and come back).
    w.document.documentElement.addEventListener("mouseleave", (e) => {
      if (e.buttons === 0) engage(false);
    });
  };
  // A drag released outside the frame ends its press here.
  window.addEventListener("pointerup", released, { capture: true });
  frame.addEventListener("load", listen);
  if (frame.contentDocument?.readyState === "complete") listen();

  // A theme swatch or tile takes the demo (owner 2026-11-30, app mascot): the frame glides fully into view with the
  // keyboard focus, as a sideways wheel takes it, to show the theme and its mascot (`mascot.ts` dispatches it).
  document.addEventListener("tp:take-demo", () => {
    engage(true);
    frame.focus({ preventScroll: true });
    reveal(true);
  });

  // Touch: the cover lifts on a tap and comes back once the frame has left the screen.
  const cover = box.querySelector<HTMLButtonElement>(".demo-cover");
  cover?.addEventListener("click", () => {
    engage(true);
    reveal();
  });
  new IntersectionObserver(([entry]) => {
    if (entry && !entry.isIntersecting) engage(false);
  }).observe(box);
}
