// The AI block (owner 2026-12-20): a request from life in a chat, and the real app beside it doing what it says. The frame is the
// live demo's `assistant` scene (`src/app/demo/scenes/assistant.ts`): it hears `{ask: <id>}` and changes the calendar task by
// task, telling each (`did`), or `{ask: null}` and takes it all back. The chat's words are the page's own (`index.html`); what was done, and
// when, is what the app's cards say. One request after another plays while the block is on the screen, until the visitor picks one
// or takes one back. A press in the app takes it, as under the hero (`demo-frame.ts`; owner 2026-12-20: untouchable, it was a
// video): the request stops where it is, and the app is the visitor's until a request is picked, which starts a fresh one. With
// reduced motion nothing plays by itself.

import { demoHands, tryNote } from "./demo-frame";
import { toReveal } from "./reveal";
import { seasonOf, today } from "./season";

/** The app's window beside the chat: this wide, scaled to its stage. A phone's is the stage's own width, at its own size. */
const APP_WIDTH = 800;
/** This much of the window seen, and the first request is typed. */
const SEEN = 0.45;
const LETTER_MS = 26;
/** How long a finished request stays to be read. */
const READ_MS = 5200;

interface Did {
  title: string;
  when: string;
  subs: readonly string[];
}

interface Said {
  scene?: string;
  ready?: true;
  asked?: string | null;
  did?: Did;
  done?: true;
  /** The visitor's own pointer over the app, in its pixels. */
  hand?: [x: number, y: number];
}

const root = document.querySelector<HTMLElement>("[data-assistant]");
const stage = root?.querySelector<HTMLElement>("[data-assistant-stage]");

if (root && stage) {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const stories = [...root.querySelectorAll<HTMLElement>("[data-ask]")];
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const phone = window.matchMedia("(max-width: 767px)");
  /** The season's theme, as the hero's demo puts on (owner 2026-12-20: Christmas in winter, OLED before), until the visitor
   *  picks one under the hero. The chat beside the app wears its colours: one window. */
  let theme = seasonOf(today());
  const box = root.querySelector<HTMLElement>(".ask")!;
  const TOKENS = ["--background", "--foreground", "--muted-foreground", "--primary", "--primary-foreground"] as const;
  /** The app's colours on the chat, once its theme's sheet is there. */
  const dress = () => {
    const html = frame?.contentDocument?.documentElement;
    if (!html || html.dataset.theme !== theme) return;
    const app = getComputedStyle(html);
    for (const token of TOKENS) box.style.setProperty(token, app.getPropertyValue(token));
    box.style.setProperty("--line", app.getPropertyValue("--border"));
    box.classList.add("dressed");
  };
  let dressing = 0;
  const redress = () => {
    cancelAnimationFrame(dressing);
    dressing = requestAnimationFrame(dress);
  };
  const hash = () => `scene=assistant&theme=${theme}`;

  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  const part = (story: HTMLElement, name: string) => story.querySelector<HTMLElement>(`[data-part=${name}]`)!;

  let frame: HTMLIFrameElement | undefined;
  let scale = 1;
  /** The app is the visitor's: its scene is over for good. */
  let taken = false;
  let ready = false;
  let visible = false;
  let current = 0;
  /** The visitor picked a request or took one back: no other comes by itself. */
  let theirs = false;
  /** The run on the stage; a newer one ends it at its next step. */
  let run = 0;
  let heard: (said: Said) => void = () => {};

  const fit = () => {
    if (!frame) return;
    scale = phone.matches ? 1 : stage.clientWidth / APP_WIDTH;
    frame.style.width = `${stage.clientWidth / scale}px`;
    frame.style.height = `${stage.clientHeight / scale}px`;
    frame.style.transform = `scale(${scale})`;
  };

  /** Tells the app, hears every change and is done when it is. */
  const tell = (ask: string | null, did?: (d: Did) => void) =>
    new Promise<void>((done) => {
      heard = (said) => {
        if (said.asked !== ask) return;
        if (said.did) did?.(said.did);
        if (said.done) done();
      };
      frame?.contentWindow?.postMessage({ ask }, location.origin);
    });

  const show = (n: number) => {
    current = n;
    tabs.forEach((t, i) => {
      t.setAttribute("aria-selected", String(i === n));
      t.tabIndex = i === n ? 0 : -1;
    });
    stories.forEach((s, i) => (s.hidden = i !== n));
    // Only the tabs' own row moves (a phone's does not hold them all), never the page.
    const [row, tab] = [tabs[n]!.parentElement!, tabs[n]!];
    if (row.scrollWidth > row.clientWidth) row.scrollTo({ left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2, behavior: calm.matches ? "auto" : "smooth" });
  };

  /** Types the request `n`, has the app do it, then says the answer. */
  const play = async (n: number) => {
    const mine = ++run;
    const over = () => mine !== run;
    show(n);
    const story = stories[n]!;
    const [you, did, reply, undo] = [part(story, "you"), part(story, "did"), part(story, "reply"), part(story, "undo")];
    did.replaceChildren();
    reply.classList.remove("on");
    undo.classList.remove("on");
    story.classList.remove("undone");
    const text = you.textContent!;
    if (!calm.matches) {
      // The whole request keeps its place from the first letter: only its ink comes.
      const ink = document.createElement("span");
      const rest = Object.assign(document.createElement("span"), { className: "unsaid" });
      you.replaceChildren(ink, rest);
      for (let i = 0; i <= text.length; i++) {
        ink.textContent = text.slice(0, i);
        rest.textContent = text.slice(i);
        await wait(LETTER_MS);
        if (over()) return void (you.textContent = text);
      }
      you.textContent = text;
      await wait(450);
    }
    if (over()) return;
    await tell(story.dataset.ask!, (d) => {
      if (over()) return;
      const line = document.createElement("li");
      line.append(Object.assign(document.createElement("span"), { textContent: d.title }), Object.assign(document.createElement("time"), { textContent: d.when }));
      did.append(line);
      for (const s of d.subs) did.append(Object.assign(document.createElement("li"), { className: "sub", textContent: s }));
    });
    if (over()) return;
    reply.classList.add("on");
    await wait(calm.matches ? 0 : 500);
    if (over()) return;
    undo.classList.add("on");
    if (theirs || calm.matches) return;
    await wait(READ_MS);
    while (!visible) {
      await wait(400);
      if (over()) return;
    }
    if (!over()) void play((n + 1) % stories.length);
  };

  const pick = (n: number) => {
    theirs = true;
    if (taken) {
      show(n);
      taken = false;
      root.classList.remove("taken");
      hands.engage(false);
      frame?.remove();
      frame = undefined;
      ready = begun = false;
      load();
    } else if (ready) void play(n);
    else show(n);
  };

  const note = tryNote();
  const point = (hand?: [x: number, y: number]) => {
    const r = hand && !taken && frame?.getBoundingClientRect();
    note(hand && r ? { x: r.left + hand[0] * scale, y: r.top + hand[1] * scale } : undefined);
  };
  stage.addEventListener("pointerleave", () => point());

  /** All of the block into view, where it fits. */
  const reveal = () => {
    const b = stage.parentElement!.getBoundingClientRect();
    const by = toReveal(b.top, b.bottom);
    if (by) window.scrollBy({ top: by, behavior: calm.matches ? "instant" : "smooth" });
  };
  const take = () => {
    if (taken) return;
    taken = theirs = true;
    run++;
    // What was being typed is said.
    for (const story of stories) part(story, "you").textContent = part(story, "you").textContent;
    root.classList.add("taken");
    point();
    frame?.contentWindow?.postMessage("stop", location.origin);
  };
  const hands = demoHands(stage, { taken: take, reveal, wheel: () => false, pressed: () => {}, acted: () => {} });
  stage.querySelector(".demo-try")!.addEventListener("click", () => {
    take();
    frame?.focus({ preventScroll: true });
    reveal();
  });

  tabs.forEach((tab, n) => tab.addEventListener("click", () => pick(n)));
  root.querySelector("[role=tablist]")!.addEventListener("keydown", (e) => {
    const step = (e as KeyboardEvent).key === "ArrowRight" ? 1 : (e as KeyboardEvent).key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (current + step + tabs.length) % tabs.length;
    pick(n);
    tabs[n]!.focus();
  });
  for (const story of stories) {
    part(story, "undo").addEventListener("click", () => {
      theirs = true;
      run++;
      story.classList.add("undone");
      void tell(null);
    });
  }

  window.addEventListener("message", (e: MessageEvent<Said>) => {
    if (e.origin !== location.origin || e.source !== frame?.contentWindow || typeof e.data !== "object" || e.data === null) return;
    if (e.data.ready) {
      ready = true;
      // A theme lands in the app with its sheet, after the attribute: the chat follows both.
      const doc = frame!.contentDocument!;
      new MutationObserver(redress).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      new MutationObserver(redress).observe(doc.head, { childList: true });
      dress();
      frame!.classList.add("on");
      hands.listen(frame!);
      if (visible) begin();
    } else if (e.data.hand) point(e.data.hand);
    else heard(e.data);
  });

  let begun = false;
  const begin = () => {
    if (begun || !ready || (calm.matches && !theirs)) return;
    begun = true;
    void play(current);
  };

  const repaint = () => frame?.contentWindow && (frame.contentWindow.location.hash = hash());
  document.addEventListener("tp:take-demo", (e) => {
    theme = (e as CustomEvent<string | null>).detail ?? theme;
    repaint();
  });

  // The app loads a screen before it is seen, after the page itself: most of its files the hero's demo has brought already.
  const load = () => {
    if (frame) return;
    frame = document.createElement("iframe");
    frame.title = "todopia changing as your assistant works";
    frame.src = `/app/demo#${hash()}`;
    stage.prepend(frame);
    fit();
  };
  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      if (document.readyState === "complete") load();
      else window.addEventListener("load", load, { once: true });
    },
    { rootMargin: "100% 0px" },
  );
  near.observe(stage);
  new ResizeObserver(fit).observe(stage);
  new IntersectionObserver(
    (entries) => {
      visible = entries.at(-1)!.intersectionRatio >= SEEN;
      if (visible) begin();
    },
    { threshold: [0, SEEN] },
  ).observe(stage);
  show(0);
}
