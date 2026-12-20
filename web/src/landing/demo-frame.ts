// The hands of the live demo under the hero (`features.ts` puts the app in the frame): the demo fills the page's width
// (owner 2026-11-26), so a wheel over it would scroll the calendar and the page would seem stuck. Until the visitor presses
// inside the frame (a click, the start of a drag: that press itself works), an up or down wheel over it scrolls the page;
// once pressed, the calendar takes the wheel, until the pointer leaves the frame or Esc hands it back (and the keyboard
// focus with it, so the arrows and Space scroll the page). An Esc that finds something open in the demo (a popup: an
// editor, a menu, ⌘K, a list; a new task's draft; typing in a field: `busy`) only does the demo's part, closing or
// cancelling it; the next one hands back.
// Taken, the frame glides fully into view (owner 2026-11-27: a visitor who scrolled past saw half a demo), after the press
// ends, since a page moving under a press would break its click or drag. Only a press takes it (owner 2026-12-19: a swipe
// that went a little sideways stopped the show): until then sideways wheels and pinches do nothing. On a touch screen a cover over
// the frame lets a swipe scroll the page; a tap lifts it, and the frame scrolled out of view puts it back. The frame is
// same-origin (`/app/demo`), so its window takes the listeners.
//
// The page scroll it makes feels like the browser's own: a trackpad's stream of small deltas (its momentum included)
// moves the page as it comes; a mouse wheel's notch (a line or page delta, or a legacy `wheelDeltaY` in steps of 120)
// glides there over a few frames, and quick notches add up to one glide.

/** A mouse wheel's notch, not a trackpad's stream. */
export const isNotch = (e: WheelEvent) => {
  const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  return e.deltaMode !== 0 || (legacy !== undefined && legacy !== 0 && legacy % 120 === 0);
};

/** What an Esc in the demo closes or cancels first: its popovers and dialogs, menus, option lists and drafts. */
const OPEN = '[role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"], [data-draft]';
/** A field that takes typing: an Esc in it cancels the typing (a draft, a search, a rename). */
const TYPING = "textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range])";
const LINE_PX = 16;

/** "Click to try" beside the visitor's own pointer while a scene plays under it (owner 2026-12-20): it looks like a video. Called
 *  with the pointer's place in the window; with none it goes. */
export function tryNote(): (at?: { x: number; y: number }) => void {
  const note = document.createElement("div");
  note.className = "demo-hand";
  note.ariaHidden = "true";
  note.append(Object.assign(document.createElement("span"), { textContent: "Click to try" }));
  document.body.append(note);
  return (at) => {
    note.classList.toggle("on", !!at);
    if (at) note.style.transform = `translate(${Math.min(at.x + 16, window.innerWidth - note.offsetWidth - 8)}px, ${at.y + 20}px)`;
  };
}

export interface Hands {
  /** Takes the listeners of `frame`'s window, once its document is the demo's. */
  listen(frame: HTMLIFrameElement): void;
  /** The demo is the visitor's, or not any more. */
  engage(on: boolean): void;
}

/**
 * `taken`: the visitor took the demo (a press, a tap). `reveal`: the page shows it whole. `wheel` hears the wheel over it
 * first; true: it is not to scroll the page. `pressed`: the page is to hold still. `acted`: a press of theirs in the demo has ended (a click, a drag, a tap).
 */
export function demoHands(
  box: HTMLElement,
  { taken, reveal, wheel, pressed, acted }: { taken: () => void; reveal: () => void; wheel: (e: WheelEvent) => boolean; pressed: () => void; acted: () => void },
): Hands {
  let engaged = false;
  /** A press took the demo: the frame is revealed once it ends. */
  let revealOnRelease = false;
  const engage = (on: boolean) => {
    if (on === engaged) return;
    engaged = on;
    box.classList.toggle("engaged", on);
    if (on) taken();
  };

  /** What is left of a notch's glide, and its frame. Never a place to get to: the pointer may leave the frame on the way, and
   *  the browser's own scroll then adds to the glide instead of fighting it. */
  let left = 0;
  let glide = 0;
  const stopGlide = () => {
    cancelAnimationFrame(glide);
    left = 0;
    glide = 0;
  };
  const step = () => {
    const end = document.documentElement.scrollHeight - window.innerHeight;
    left = Math.min(end - window.scrollY, Math.max(-window.scrollY, left));
    // A quarter of the way each frame (about a quarter of a second for one notch), at least a pixel.
    const by = Math.abs(left) <= 1 ? left : Math.sign(left) * Math.max(1, Math.abs(left) / 4);
    window.scrollBy({ top: by, behavior: "instant" });
    left -= by;
    glide = left ? requestAnimationFrame(step) : 0;
  };
  const glideBy = (by: number) => {
    // A notch back drops what was left of the way there.
    left = Math.sign(by) === -Math.sign(left) ? by : left + by;
    if (!glide) glide = requestAnimationFrame(step);
  };
  window.addEventListener("wheel", (e) => Math.sign(e.deltaY) === -Math.sign(left) && stopGlide(), { passive: true });
  const scrollNow = (by: number) => {
    // A trackpad's deltas take over from a glide in flight.
    stopGlide();
    window.scrollBy({ top: by, behavior: "instant" });
  };
  const released = () => {
    if (!revealOnRelease) return;
    revealOnRelease = false;
    stopGlide();
    reveal();
  };
  /** Something in the demo an Esc closes or cancels: an open popup or draft, or text being typed. */
  const busy = (doc: Document) => {
    // Not `instanceof HTMLElement`: the frame's elements come from its own window's classes.
    const at = doc.activeElement as HTMLElement | null;
    if (at && (at.isContentEditable || at.matches(TYPING))) return true;
    return [...doc.querySelectorAll<HTMLElement>(OPEN)].some((el) => el.checkVisibility?.() ?? el.isConnected);
  };
  const listen = (frame: HTMLIFrameElement) => {
    const w = frame.contentWindow!;
    w.addEventListener(
      "wheel",
      (e) => {
        if (engaged) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || wheel(e)) return;
        const by = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
        if (isNotch(e)) glideBy(by);
        else scrollNow(by);
      },
      { passive: false, capture: true },
    );
    // A press stops a glide in flight: the page holds still under the pointer that took the calendar. A scene's own presses
    // (`isTrusted` false) are no visitor's.
    w.addEventListener(
      "pointerdown",
      (e) => {
        if (!e.isTrusted || e.pointerType !== "mouse") return;
        stopGlide();
        pressed();
        if (!engaged) revealOnRelease = true;
        engage(true);
      },
      { capture: true },
    );
    const release = (e: PointerEvent) => e.isTrusted && released();
    w.addEventListener("pointerup", release, { capture: true });
    w.addEventListener("pointerup", (e) => e.isTrusted && acted(), { capture: true });
    w.addEventListener("pointercancel", release, { capture: true });
    // Esc: the demo's own Esc runs first (it closes an editor, clears a focus ring), then the page takes over, unless
    // something was open when it was pressed (looked at here, in the capture phase, before the demo closes it).
    w.addEventListener(
      "keydown",
      (e) => {
        if (!e.isTrusted || e.key !== "Escape" || e.isComposing || busy(w.document)) return;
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
      if (e.isTrusted && e.buttons === 0) engage(false);
    });
  };
  // A drag released outside the frame ends its press here.
  window.addEventListener("pointerup", released, { capture: true });

  // Touch: the cover lifts on a tap and comes back once the frame has left the screen.
  box.querySelector<HTMLButtonElement>(".demo-cover")?.addEventListener("click", () => {
    engage(true);
    reveal();
  });
  new IntersectionObserver(([entry]) => {
    if (entry && !entry.isIntersecting) engage(false);
  }).observe(box);

  return { listen, engage };
}
