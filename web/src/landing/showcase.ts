import {
  aiView,
  DOCKER_SELFHOST_CMD,
  isAiScenarioId,
  type AiScenarioId,
} from "./showcase-state";

function initAiPlayground(): void {
  const root = document.querySelector<HTMLElement>("[data-ai-playground]");
  if (!root) return;

  const prompts = [...root.querySelectorAll<HTMLButtonElement>("[data-ai-prompt]")];
  const agentEl = root.querySelector<HTMLElement>("[data-ai-agent]");
  const promptEl = root.querySelector<HTMLElement>("[data-ai-prompt-text]");
  const replyEl = root.querySelector<HTMLElement>("[data-ai-reply]");
  const weekdayEl = root.querySelector<HTMLElement>("[data-ai-weekday]");
  const dayNumEl = root.querySelector<HTMLElement>("[data-ai-daynum]");
  const slotsEl = root.querySelector<HTMLElement>("[data-ai-slots]");
  const statusEl = root.querySelector<HTMLElement>("[data-ai-status]");
  const undoBtn = root.querySelector<HTMLButtonElement>("[data-ai-undo]");

  const TOTAL_MIN = 660; // 09:00 to 20:00
  let activeId: AiScenarioId = "plan";
  let undone = false;

  const render = () => {
    const view = aiView(activeId, undone);
    if (agentEl) agentEl.textContent = view.agent;
    if (promptEl) promptEl.textContent = view.prompt;
    if (replyEl) replyEl.textContent = view.reply;
    if (weekdayEl) weekdayEl.textContent = view.weekday;
    if (dayNumEl) dayNumEl.textContent = view.dayNum;
    if (statusEl) statusEl.textContent = view.status;
    if (undoBtn) undoBtn.textContent = view.actionLabel;
    for (const btn of prompts) {
      btn.setAttribute("aria-pressed", btn.dataset.aiPrompt === activeId ? "true" : "false");
    }
    if (!slotsEl) return;
    const frag = document.createDocumentFragment();
    for (const slot of view.slots) {
      const card = document.createElement("div");
      card.className = "ai-slot";
      card.dataset.kind = slot.kind;
      card.dataset.hue = slot.hue;
      card.style.top = `${((slot.startMin / TOTAL_MIN) * 100).toFixed(2)}%`;
      card.style.height = `${(((slot.endMin - slot.startMin) / TOTAL_MIN) * 100).toFixed(2)}%`;

      const box = document.createElement("span");
      box.className = "ai-slot-check";
      box.setAttribute("aria-hidden", "true");

      const body = document.createElement("div");
      body.className = "ai-slot-body";

      const title = document.createElement("span");
      title.className = "ai-slot-title";
      title.textContent = slot.title;

      const time = document.createElement("span");
      time.className = "ai-slot-time";
      time.textContent = slot.time;

      body.append(title, time);
      card.append(box, body);
      frag.append(card);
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

initAiPlayground();
initDockerCopy();
