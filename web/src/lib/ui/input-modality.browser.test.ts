import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { inputMode, setTabNavigation, trackInputMode } from "./input-modality";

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

  // Owner, 2026-12-23: with Tab navigation off a settings dialog opened with `g s` still had a ring.
  describe("with Tab navigation off", () => {
    beforeEach(() => setTabNavigation(false));
    afterEach(() => setTabNavigation(true));
    /** A key that hands the focus to `to`, as a shortcut or an arrow does. */
    const pressTo = async (key: string, to: HTMLElement) => {
      const move = (e: KeyboardEvent) => e.key !== "Meta" && to.focus();
      window.addEventListener("keydown", move);
      await userEvent.keyboard(key);
      window.removeEventListener("keydown", move);
      expect(document.activeElement).toBe(to);
    };

    it("a focus a shortcut brings has no ring, one an arrow, j / k or a delete brings has", async () => {
      const other = document.body.appendChild(document.createElement("button"));
      try {
        for (const [key, want] of [["s", "pointer"], ["{ArrowDown}", "keyboard"], ["{Enter}", "pointer"], ["j", "keyboard"], ["{Meta>}k{/Meta}", "pointer"], ["{Delete}", "keyboard"]] as const) {
          button.focus();
          await pressTo(key, other);
          expect([key, mode()]).toEqual([key, want]);
          other.blur();
        }
      } finally {
        other.remove();
      }
    });

    it("an arrow that moves no focus lights nothing, and a press takes the ring away", async () => {
      await userEvent.click(button);
      await userEvent.keyboard("{ArrowDown}");
      expect(mode()).toBe("pointer");
      await pressTo("{ArrowDown}", field);
      expect(mode()).toBe("keyboard");
      await userEvent.click(button);
      expect(mode()).toBe("pointer");
    });

    // The last task on screen has no next one: no focus moves, yet the selection's ring has to show (2027-01-02).
    it("j / k on a task lights its ring also where there is no next one to step to", async () => {
      button.dataset.taskId = "t1";
      for (const [key, want] of [["x", "pointer"], ["{Meta>}k{/Meta}", "pointer"], ["{ArrowDown}", "pointer"], ["j", "keyboard"], ["{Escape}", "pointer"], ["k", "keyboard"]] as const) {
        button.focus();
        await userEvent.keyboard(key);
        expect([key, mode()]).toEqual([key, want]);
      }
    });

    it("turning it off takes the ring in view away", async () => {
      setTabNavigation(true);
      button.focus();
      await userEvent.keyboard("{ArrowDown}");
      expect(mode()).toBe("keyboard");
      setTabNavigation(false);
      expect(mode()).toBe("pointer");
    });
  });
});
