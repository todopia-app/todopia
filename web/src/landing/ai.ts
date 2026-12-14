// The /ai page's one script: the visit's pageview and touch (`stats.ts`), the assistant tiles as one radio group
// (arrow keys, one tab stop, its steps beside it), and the Copy buttons. Without it the tiles are links to each
// assistant's steps, which all show, and the Copy buttons stay hidden.
import "./stats";

const tiles = [...document.querySelectorAll<HTMLAnchorElement>(".ai-tile")];
const panels = new Map([...document.querySelectorAll<HTMLElement>(".ai-panel")].map((p) => [p.dataset.key, p]));

function pick(tile: HTMLAnchorElement, focus: boolean): void {
  for (const t of tiles) {
    const on = t === tile;
    t.setAttribute("aria-checked", String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = panels.get(t.dataset.key);
    if (panel) panel.hidden = !on;
  }
  if (focus) tile.focus();
}

if (tiles.length > 0) {
  document.documentElement.classList.add("ai-js");
  const group = tiles[0].parentElement;
  group?.setAttribute("role", "radiogroup");
  for (const t of tiles) {
    t.setAttribute("role", "radio");
    t.removeAttribute("href");
    const panel = panels.get(t.dataset.key);
    if (panel) t.setAttribute("aria-controls", panel.id);
  }
  pick(tiles[0], false);
  group?.addEventListener("click", (e) => {
    const tile = (e.target as Element).closest<HTMLAnchorElement>(".ai-tile");
    if (tile) pick(tile, false);
  });
  group?.addEventListener("keydown", (e) => {
    const at = tiles.findIndex((t) => t === document.activeElement);
    if (at < 0) return;
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const target = e.key === "Home" ? 0 : e.key === "End" ? tiles.length - 1 : step ? (at + step + tiles.length) % tiles.length : -1;
    const tile = tiles[target];
    if (tile) {
      e.preventDefault();
      pick(tile, true);
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      pick(tiles[at], false);
    }
  });
}

/** Where the clipboard is refused, the text is selected and the button says how to copy it. */
async function copy(button: HTMLButtonElement): Promise<void> {
  const text = button.dataset.copy ?? "";
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    const code = button.closest(".ai-code")?.querySelector("code");
    if (code) getSelection()?.selectAllChildren(code);
    button.textContent = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "Press ⌘C" : "Press Ctrl+C";
  }
  setTimeout(() => (button.textContent = label), 2000);
}

for (const b of document.querySelectorAll<HTMLButtonElement>(".ai-copy")) {
  b.hidden = false;
  b.addEventListener("click", () => void copy(b));
}
