import type { MascotHandle } from "../lib/mascot/index";
import {
  aiView,
  DOCKER_SELFHOST_CMD,
  GOAL_INITIAL,
  GOAL_MILESTONES,
  GOAL_TARGET,
  goalView,
  isAiScenarioId,
  nextGoalCheckin,
  themeShowcaseOf,
  type AiScenarioId,
  type ThemeShowcaseId,
} from "./showcase-state";

function initGoals(): void {
  const stage = document.querySelector<HTMLElement>("[data-goal-stage]");
  if (!stage) return;

  const roadDone = stage.querySelector<SVGPathElement>("[data-goal-road-done]");
  const pin = stage.querySelector<SVGGElement>("[data-goal-pin]");
  const slider = stage.querySelector<HTMLInputElement>("[data-goal-slider]");
  const readout = stage.querySelector<HTMLElement>("[data-goal-readout]");
  const pace = stage.querySelector<HTMLElement>("[data-goal-pace]");
  const logBtn = stage.querySelector<HTMLButtonElement>("[data-goal-log]");
  const milestones = [...stage.querySelectorAll<SVGCircleElement>("[data-goal-milestone]")];
  const milestoneLabels = [...stage.querySelectorAll<SVGTextElement>("[data-goal-milestone-label]")];

  const totalLen = roadDone && typeof roadDone.getTotalLength === "function" ? roadDone.getTotalLength() : 0;
  if (roadDone && totalLen > 0 && typeof roadDone.getPointAtLength === "function") {
    milestones.forEach((circle, idx) => {
      const m = GOAL_MILESTONES[idx];
      if (m === undefined) return;
      const pt = roadDone.getPointAtLength(totalLen * (m / GOAL_TARGET));
      circle.setAttribute("cx", pt.x.toFixed(1));
      circle.setAttribute("cy", pt.y.toFixed(1));
      const label = milestoneLabels[idx];
      if (label) {
        label.setAttribute("x", pt.x.toFixed(1));
        label.setAttribute("y", (m === GOAL_TARGET ? pt.y - 20 : pt.y + 28).toFixed(1));
      }
    });
  }

  let current = Number(slider?.value ?? GOAL_INITIAL);

  const render = (raw: number) => {
    const view = goalView(raw);
    current = view.value;
    if (slider) slider.value = String(view.value);
    if (readout) readout.textContent = view.readout;
    if (pace) pace.textContent = view.pace;
    if (roadDone && totalLen > 0) {
      roadDone.setAttribute("pathLength", "100");
      roadDone.setAttribute("stroke-dasharray", `${(view.ratio * 100).toFixed(1)} 100`);
      if (pin && typeof roadDone.getPointAtLength === "function") {
        const pt = roadDone.getPointAtLength(totalLen * view.ratio);
        pin.setAttribute("transform", `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`);
      }
    }
    milestones.forEach((el, idx) => {
      el.dataset.reached = view.reached[idx] ? "true" : "false";
    });
  };

  slider?.addEventListener("input", () => render(Number(slider.value)));
  logBtn?.addEventListener("click", () => render(nextGoalCheckin(current)));
  render(current);
}

function initAiPlayground(): void {
  const root = document.querySelector<HTMLElement>("[data-ai-playground]");
  if (!root) return;

  const prompts = [...root.querySelectorAll<HTMLButtonElement>("[data-ai-prompt]")];
  const dayEl = root.querySelector<HTMLElement>("[data-ai-day]");
  const slotsEl = root.querySelector<HTMLElement>("[data-ai-slots]");
  const statusEl = root.querySelector<HTMLElement>("[data-ai-status]");
  const undoBtn = root.querySelector<HTMLButtonElement>("[data-ai-undo]");

  let activeId: AiScenarioId = "plan";
  let undone = false;

  const render = () => {
    const view = aiView(activeId, undone);
    if (dayEl) dayEl.textContent = view.day;
    if (statusEl) statusEl.textContent = view.status;
    if (undoBtn) undoBtn.textContent = view.actionLabel;
    for (const btn of prompts) {
      btn.setAttribute("aria-pressed", btn.dataset.aiPrompt === activeId ? "true" : "false");
    }
    if (!slotsEl) return;
    const frag = document.createDocumentFragment();
    for (const slot of view.slots) {
      const row = document.createElement("div");
      row.className = "ai-slot";
      row.dataset.kind = slot.kind;

      const time = document.createElement("span");
      time.className = "ai-slot-time";
      time.textContent = slot.time;

      const title = document.createElement("span");
      title.className = "ai-slot-title";
      title.textContent = slot.title;

      const tag = document.createElement("span");
      tag.className = "ai-slot-tag";
      tag.textContent = slot.tag;

      row.append(time, title, tag);
      frag.append(row);
    }
    slotsEl.replaceChildren(frag);
  };

  for (const btn of prompts) {
    btn.addEventListener("click", () => {
      const id = btn.dataset.aiPrompt;
      if (!isAiScenarioId(id)) return;
      activeId = id;
      undone = false;
      render();
    });
  }

  undoBtn?.addEventListener("click", () => {
    undone = !undone;
    render();
  });

  render();
}

function initDockerCopy(): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-copy-docker]");
  if (!btn) return;

  let resetTimer = 0;
  const flash = (label: string) => {
    btn.textContent = label;
    if (resetTimer) window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      btn.textContent = "Copy";
      resetTimer = 0;
    }, 1600);
  };

  btn.addEventListener("click", () => {
    const fallbackCopy = () => {
      const area = document.createElement("textarea");
      area.value = DOCKER_SELFHOST_CMD;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      flash(ok ? "Copied" : "Copy failed");
    };

    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(DOCKER_SELFHOST_CMD).then(
        () => flash("Copied"),
        () => fallbackCopy(),
      );
    } else {
      fallbackCopy();
    }
  });
}

function initThemesMascot(): void {
  const showcase = document.querySelector<HTMLElement>("[data-themes-showcase]");
  const stage = showcase?.querySelector<HTMLElement>("[data-themes-mascot]");
  if (!showcase || !stage) return;

  const tiles = [...showcase.querySelectorAll<HTMLAnchorElement>("[data-theme-tile]")];
  const nameEl = showcase.querySelector<HTMLElement>("[data-themes-name]");
  const moodEl = showcase.querySelector<HTMLElement>("[data-themes-mood]");
  const demoLink = showcase.querySelector<HTMLAnchorElement>("[data-themes-demo-link]");
  const desktop = window.matchMedia("(min-width: 768px)");

  let activeTheme: ThemeShowcaseId = "blossom";
  let started = false;
  let mountSeq = 0;
  let handle: MascotHandle | null = null;
  let observer: IntersectionObserver | null = null;

  const stopObserver = () => {
    observer?.disconnect();
    observer = null;
  };

  const unmount = () => {
    mountSeq += 1;
    stopObserver();
    started = false;
    handle?.dispose();
    handle = null;
    stage.classList.remove("is-ready", "is-over-mascot", "is-over-prop", "is-grabbing");
    stage.removeAttribute("data-mascot-theme");
  };

  const mount = () => {
    if (started || !desktop.matches) return;
    started = true;
    const seq = ++mountSeq;
    stopObserver();
    void import("../lib/mascot/index")
      .then((mod) => {
        if (seq !== mountSeq || !desktop.matches || !started) return;
        handle = mod.mountMascot3D(stage, activeTheme, undefined, { lighting: "classic" });
      })
      .catch(() => {
        if (seq === mountSeq) started = false;
      });
  };

  const observeDesktop = () => {
    if (!desktop.matches) {
      unmount();
      return;
    }
    if (started || observer) return;
    if (!("IntersectionObserver" in window)) {
      mount();
      return;
    }
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) mount();
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(stage);
  };

  const applyTheme = (id: string | undefined) => {
    const item = themeShowcaseOf(id);
    activeTheme = item.id;
    showcase.dataset.activeTheme = item.id;
    if (nameEl) nameEl.textContent = item.name;
    if (moodEl) moodEl.textContent = item.mood;
    if (demoLink) demoLink.setAttribute("href", item.demoHref);
    for (const tile of tiles) {
      if (tile.dataset.themeTile === item.id) tile.setAttribute("aria-current", "true");
      else tile.removeAttribute("aria-current");
    }
    if (desktop.matches) {
      if (!handle) {
        mount();
      } else {
        handle.preloadTheme(item.id);
        requestAnimationFrame(() => {
          if (activeTheme === item.id) handle?.setTheme(item.id);
        });
      }
    }
  };

  for (const tile of tiles) {
    const prefetch = () => {
      if (!desktop.matches) return;
      const id = tile.dataset.themeTile;
      if (id) handle?.preloadTheme(id);
    };
    tile.addEventListener("pointerover", prefetch, { passive: true });
    tile.addEventListener("focus", prefetch);
    tile.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!desktop.matches) return;
      event.preventDefault();
      applyTheme(tile.dataset.themeTile);
    });
  }

  desktop.addEventListener("change", observeDesktop);
  window.addEventListener("pagehide", () => {
    desktop.removeEventListener("change", observeDesktop);
    unmount();
  });

  observeDesktop();
}

initGoals();
initAiPlayground();
initDockerCopy();
initThemesMascot();
