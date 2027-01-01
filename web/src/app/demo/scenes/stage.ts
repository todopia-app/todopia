import "./stage.css";

// The hands of a scene: a drawn pointer and keys that use the mounted app as a visitor's would, with the same events
// (pointer, mouse, keyboard, text). They are not `isTrusted`, so what the browser itself does on a real press is done here:
// the capture of the pointer, the focus, the click.

/** The scene was stopped: the visitor took the app over, or the page moved on. */
export class Stopped extends Error {}

/** No real pointer has this id: the browser's `setPointerCapture` refuses an id it does not know. */
const POINTER = 70_707;
const FOCUSABLE = 'a[href], button, input, textarea, select, summary, [tabindex], [contenteditable="true"], [contenteditable=""]';
const ARROW =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="29" viewBox="0 0 20 24"><path d="M2 1.5v18.2l4.6-4.4 2.9 6.6 3.1-1.4-2.9-6.5h6.4z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';

export interface Mods {
  alt?: boolean;
  mod?: boolean;
}

export type Point = { x: number; y: number };
type Find = () => Element | null | undefined;

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** An element's name as a visitor hears it: its label, else its text. */
const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const shown = (e: Element) => e.checkVisibility();

/** The first shown element matching `selector` whose name is `name`, or starts with it when it ends in "…". */
export function named(selector: string, name: string, root: ParentNode = document): HTMLElement | undefined {
  const is = name.endsWith("…") ? (s: string) => s.startsWith(name.slice(0, -1)) : (s: string) => s === name;
  return [...root.querySelectorAll<HTMLElement>(selector)].find((e) => is(nameOf(e)) && shown(e));
}

interface StageOptions {
  signal: AbortSignal;
  apple: boolean;
  onlook: (x: number) => void;
  /** Nothing happens any more but the pointer leaving: the next scene may load without a stutter in this one. */
  onclosing: () => void;
  /** The scene comes to the `n`th thing its caption names. */
  onstep: (n: number) => void;
  onzoom: (to: (Point & { k: number; w: number; phone?: number }) | null) => void;
  /** The scene never types: the focus stays where the visitor has it. */
  still?: boolean;
  /** A touch screen's: a thumb is seen while it presses or moves the page, and nothing is ever hovered. */
  touch?: boolean;
}

export type Stage = ReturnType<typeof createStage>;

/**
 * The stage of one scene. `apple`: the platform's `mod` is ⌘, else Ctrl. `signal` stops it: every wait throws `Stopped`.
 * `onzoom` hears what to bring close (the landing's camera); `onlook` hears where to look: at the pointer, or where `look` says (the landing's camera on a phone).
 */
export function createStage({ signal, apple, onlook, onzoom, onstep, onclosing, still, touch = false }: StageOptions) {
  const cursor = document.createElement("div");
  cursor.className = touch ? "scene-cursor scene-thumb" : "scene-cursor";
  if (!touch) cursor.innerHTML = ARROW;
  const keys = document.createElement("div");
  keys.className = "scene-keys";
  document.body.append(cursor, keys);

  /** Where the camera looks while it does not follow the pointer. */
  let aim: number | undefined;
  const at: Point = { x: innerWidth * 0.6, y: innerHeight + 40 };
  const held: Mods = {};
  let over: Element | null = null;
  let buttons = 0;
  let pressed: Element | null = null;
  let captured: Element | null = null;

  // The browser's capture knows real pointers only; this one's is kept here.
  const proto = Element.prototype;
  const { setPointerCapture, releasePointerCapture, hasPointerCapture, scrollIntoView } = proto;
  const capture = (e: Element) => void (captured = e);
  const release = () => {
    const was = captured;
    captured = null;
    was?.dispatchEvent(new PointerEvent("lostpointercapture", { ...init(), bubbles: true }));
  };
  proto.setPointerCapture = function (id) {
    if (id === POINTER) capture(this);
    else setPointerCapture.call(this, id);
  };
  proto.releasePointerCapture = function (id) {
    if (id !== POINTER) releasePointerCapture.call(this, id);
    else if (captured === this) release();
  };
  proto.hasPointerCapture = function (id) {
    return id === POINTER ? captured === this : hasPointerCapture.call(this, id);
  };
  // A focus or a reveal inside the frame must not scroll the landing around it.
  const { focus } = HTMLElement.prototype;
  HTMLElement.prototype.focus = function (o) {
    // What it opens takes no focus: no one is typing there, and the keys are the page's.
    if (still) return;
    // Nor draw the keyboard's ring where a press of the mouse draws none (a field keeps its own).
    const ring = this.matches("input:not([type=checkbox]), textarea, [contenteditable]") ? {} : { focusVisible: false };
    focus.call(this, { ...o, ...ring, preventScroll: true });
  };

  proto.scrollIntoView = function () {
    const r = this.getBoundingClientRect();
    for (let p = this.parentElement; p; p = p.parentElement) {
      if (p.scrollHeight <= p.clientHeight || !/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
      const box = p.getBoundingClientRect();
      p.scrollTop += Math.min(0, r.top - box.top) + Math.max(0, r.bottom - box.bottom);
      return;
    }
  };

  function init(button = -1): PointerEventInit {
    return {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: at.x,
      clientY: at.y,
      screenX: at.x,
      screenY: at.y,
      pointerId: POINTER,
      pointerType: touch ? "touch" : "mouse",
      isPrimary: true,
      button,
      buttons,
      altKey: !!held.alt,
      metaKey: !!held.mod && apple,
      ctrlKey: !!held.mod && !apple,
    };
  }
  const target = () => captured ?? document.elementFromPoint(at.x, at.y) ?? document.body;
  const send = (type: string, e: Element, button = -1) => e.dispatchEvent(new PointerEvent(type, init(button)));
  const sendMouse = (type: string, e: Element, button = 0) => e.dispatchEvent(new MouseEvent(type, { ...init(button), detail: 1 }));

  function enter(next: Element) {
    if (next === over) return;
    const path = (e: Element | null) => {
      const all: Element[] = [];
      for (let n = e; n; n = n.parentElement) all.push(n);
      return all;
    };
    const [from, to] = [path(over), path(next)];
    const quiet = (type: string, e: Element) => {
      e.dispatchEvent(new PointerEvent(`pointer${type}`, { ...init(), bubbles: false }));
      e.dispatchEvent(new MouseEvent(`mouse${type}`, { ...init(), bubbles: false }));
    };
    if (over) {
      send("pointerout", over);
      sendMouse("mouseout", over);
      for (const e of from) if (!to.includes(e)) quiet("leave", e);
    }
    over = next;
    send("pointerover", next);
    sendMouse("mouseover", next);
    for (const e of to.reverse()) if (!from.includes(e)) quiet("enter", e);
  }

  function move(p: Point) {
    Object.assign(at, p);
    cursor.style.translate = `${p.x - 2}px ${p.y - 1}px`;
    if (aim === undefined) onlook(p.x);
    if (touch && !buttons) return;
    const e = target();
    enter(e);
    send("pointermove", e);
    sendMouse("mousemove", e);
  }

  const frame = () =>
    new Promise<number>((done, fail) =>
      requestAnimationFrame((t) => {
        if (signal.aborted) fail(new Stopped());
        else done(t);
      }),
    );
  /** Lets `ms` pass, `each` called on every frame with the share gone. */
  async function during(ms: number, each?: (share: number) => void) {
    const start = performance.now();
    for (;;) {
      await frame();
      const t = Math.min(1, (performance.now() - start) / ms);
      each?.(t);
      if (t === 1) return;
    }
  }

  const stage = {
    at,
    wait: (ms: number) => during(ms),

    step: onstep,

    /** Brings the camera `k` times closer to the middle of `to`, smoothly, while the scene goes on, with `w` px of the app around
     *  it still in view on a phone, which looks at `phone` (an x) when it cannot hold all of it; nothing: back to the whole app. */
    zoom(to?: Element | DOMRect | Point, k = 1.6, w = 340, phone?: number) {
      if (!to) return onzoom(null);
      const r = to instanceof Element ? to.getBoundingClientRect() : to;
      const box = r instanceof DOMRect ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : r;
      onzoom({ x: box.x, y: box.y, k, w, phone });
    },

    /** Holds the camera at `x`; nothing: it follows the pointer. */
    look(x?: number) {
      aim = x;
      onlook(x ?? at.x);
    },

    /** The element `find` names, once it is there and has stopped moving. */
    async see(find: Find, ms = 6000): Promise<HTMLElement> {
      const end = performance.now() + ms;
      let last = "";
      for (;;) {
        await frame();
        const e = find();
        if (e) {
          const r = e.getBoundingClientRect();
          const here = `${Math.round(r.x)} ${Math.round(r.y)} ${Math.round(r.width)}`;
          if (r.width > 0 && here === last) return e as HTMLElement;
          last = here;
        }
        if (performance.now() > end) throw new Error(`scene: not found: ${find.toString()}`);
      }
    },

    async glide(x: number, y: number, ms = 600) {
      const from = { ...at };
      // A thumb in the air is not seen.
      if (touch && !buttons) {
        await during(ms);
        return move({ x, y });
      }
      await during(ms, (t) => move({ x: from.x + (x - from.x) * ease(t), y: from.y + (y - from.y) * ease(t) }));
    },

    down() {
      cursor.classList.add("on");
      buttons = 1;
      const e = target();
      pressed = e;
      const free = send("pointerdown", e, 0);
      if (free && !sendMouse("mousedown", e)) return;
      const f = e.closest<HTMLElement>(FOCUSABLE);
      if (f) f.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    },

    up() {
      cursor.classList.remove("on");
      buttons = 0;
      const e = target();
      send("pointerup", e, 0);
      if (captured) release();
      sendMouse("mouseup", e);
      const both = pressed?.contains(e) ? pressed : e.contains(pressed) ? e : undefined;
      pressed = null;
      if (both) sendMouse("click", e.contains(both) ? both : e);
    },

    /** Glides to the middle of `e` (`dx`, `dy` from its corner instead) and presses it. */
    async click(e: Element, { ms = 600, dx, dy }: { ms?: number; dx?: number; dy?: number } = {}) {
      const r = e.getBoundingClientRect();
      await stage.glide(r.x + (dx ?? r.width / 2), r.y + (dy ?? r.height / 2), ms);
      await stage.wait(130);
      stage.down();
      await stage.wait(70);
      stage.up();
    },

    /** Presses where the pointer is, drags to `x`, `y` and lets go. */
    async drag(x: number, y: number, ms: number, hold = 260) {
      stage.down();
      await stage.wait(110);
      await stage.glide(x, y, ms);
      await stage.wait(hold);
      stage.up();
    },

    hold(mods: Mods) {
      Object.assign(held, mods);
    },

    /** Presses `key` where the focus is; a field's own Enter and Esc are the app's. */
    key(key: string, mods: Mods = {}) {
      const e = document.activeElement ?? document.body;
      const code = /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : key;
      const o = { key, code, bubbles: true, cancelable: true, composed: true, altKey: !!mods.alt, metaKey: !!mods.mod && apple, ctrlKey: !!mods.mod && !apple };
      const free = e.dispatchEvent(new KeyboardEvent("keydown", o));
      e.dispatchEvent(new KeyboardEvent("keyup", o));
      return free;
    },

    async type(text: string, each = 90) {
      for (const c of text) {
        // `insertText` is the one way to type that a field and the editor both hear as typing.
        if (stage.key(c)) document.execCommand("insertText", false, c);
        await stage.wait(each);
      }
    },

    /** Takes a file along under the pointer, as a drag from the desktop; with no name it is gone. */
    carry(name?: string) {
      cursor.querySelector(".scene-file")?.remove();
      if (name) cursor.append(Object.assign(document.createElement("div"), { className: "scene-file", textContent: name }));
    },

    /** The carried file over what is under the pointer (`dragover`), let go there (`drop`). */
    file(type: "dragover" | "drop", file: File) {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      target().dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, dataTransfer }));
    },

    caps(...caps: string[]) {
      if (caps.length) keys.replaceChildren(...caps.map((c) => Object.assign(document.createElement("kbd"), { textContent: c })));
      keys.classList.toggle("on", caps.length > 0);
    },

    /** Shows the keys, presses them a beat later (the cause before its effect) and keeps them up long enough to be read. */
    async press(key: string, caps: string[], mods: Mods = {}, hold = 1300, lead = 550) {
      stage.caps(...caps);
      await stage.wait(lead);
      keys.classList.add("down");
      stage.key(key, mods);
      await stage.wait(170);
      keys.classList.remove("down");
      await stage.wait(hold);
      stage.caps();
    },

    /** Scrolls `e` by `dy`, smoothly. */
    async scroll(e: Element, dy: number, ms = 700) {
      const from = e.scrollTop;
      if (!touch) return during(ms, (t) => (e.scrollTop = from + dy * ease(t)));
      // The thumb takes the page along.
      const y = innerHeight * (dy > 0 ? 0.72 : 0.3);
      move({ x: innerWidth * 0.62, y });
      cursor.classList.add("on");
      await during(ms, (t) => {
        e.scrollTop = from + dy * ease(t);
        move({ x: at.x, y: y - Math.sign(dy) * Math.min(Math.abs(dy), innerHeight * 0.42) * ease(t) });
      });
      cursor.classList.remove("on");
    },

    /** The pointer leaves; the camera stays with what it did. Every scene ends with it. */
    away(ms = 600) {
      onclosing();
      aim ??= at.x;
      return stage.glide(innerWidth * 0.6, innerHeight + 40, ms);
    },

    /** Takes the pointer and the keys away and gives the browser its own capture back. */
    strike() {
      if (buttons) {
        buttons = 0;
        send("pointercancel", target());
      }
      captured = null;
      cursor.remove();
      keys.remove();
      Object.assign(proto, { setPointerCapture, releasePointerCapture, hasPointerCapture, scrollIntoView });
      HTMLElement.prototype.focus = focus;
    },
  };
  return stage;
}
