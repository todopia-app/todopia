// The self-host command's Copy button.

import { DOCKER_SELFHOST_CMD } from "./showcase-state";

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

initDockerCopy();
