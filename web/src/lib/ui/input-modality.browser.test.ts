import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { inputMode, trackInputMode } from "./input-modality";

const mode = () => document.documentElement.getAttribute("data-input");

describe("trackInputMode", () => {
  let stop: () => void;
  let button: HTMLButtonElement;
  let field: HTMLInputElement;
  beforeEach(() => {
    stop = trackInputMode();
    button = document.body.appendChild(document.createElement("button"));
    button.textContent = "Card";
    field = document.body.appendChild(document.createElement("input"));
  });
  afterEach(() => {
    stop();
    button.remove();
    field.remove();
  });

  it("starts as pointer, follows a press and a navigation key, and stops cleanly", async () => {
    expect(mode()).toBe("pointer");
    button.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(mode()).toBe("keyboard");
    await userEvent.click(button);
    expect(mode()).toBe("pointer");
    stop();
    expect(mode()).toBeNull();
    stop = trackInputMode();
  });

  it("inputMode reads the mode; a window capture listener of a press still reads the mode before it (the selection's read)", async () => {
    button.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(inputMode()).toBe("keyboard");
    const seen: string[] = [];
    const read = () => seen.push(inputMode());
    window.addEventListener("pointerdown", read, true);
    try {
      await userEvent.click(button);
    } finally {
      window.removeEventListener("pointerdown", read, true);
    }
    expect([seen, inputMode()]).toEqual([["keyboard"], "pointer"]);
    stop();
    expect(inputMode()).toBe("pointer"); // untracked: pointer
    stop = trackInputMode();
  });

  it("Escape takes the ring away from a keyboard user and leaves focus where it is (owner, 2026-11-22)", async () => {
    button.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(mode()).toBe("keyboard");
    await userEvent.keyboard("{Escape}");
    expect(mode()).toBe("pointer");
    expect(document.activeElement).toBe(button);
    await userEvent.keyboard("{ArrowDown}");
    expect(mode()).toBe("keyboard");
  });

  it("Escape and typing in a field leave a pointer user a pointer user", async () => {
    await userEvent.click(button);
    await userEvent.keyboard("{Escape}");
    expect(mode()).toBe("pointer");
    field.focus();
    await userEvent.keyboard("abc");
    expect(mode()).toBe("pointer");
    await userEvent.keyboard("{Tab}");
    expect(mode()).toBe("keyboard");
  });
});
