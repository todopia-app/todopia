import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "./tokens.css";
import TimeField from "./TimeField.svelte";

const SUGGESTIONS = [
  { minute: 540, label: "09:00" },
  { minute: 555, label: "09:15" },
  { minute: 570, label: "09:30" },
  { minute: 585, label: "09:45" },
];

function props(extra: Record<string, unknown> = {}) {
  return { value: 540, hour12: false, suggestions: SUGGESTIONS, onchange: () => {}, ...extra };
}

beforeEach(async () => {
  await page.viewport(600, 600);
});

describe("TimeField", () => {
  it("is a combobox showing the value in the clock format", async () => {
    const screen = await render(TimeField, { props: props() });
    await expect.element(screen.getByRole("combobox")).toHaveValue("09:00");
    await screen.rerender(props({ hour12: true, value: 570 }));
    await expect.element(screen.getByRole("combobox")).toHaveValue("9:30 AM");
  });

  it("typing 930 and Enter commits 570", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    await screen.getByRole("combobox").fill("930");
    await userEvent.keyboard("{Enter}");
    expect(onchange).toHaveBeenCalledExactlyOnceWith(570);
  });

  it("typing a 12-hour time commits it", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange, hour12: true }) });
    await screen.getByRole("combobox").fill("2:15pm");
    await userEvent.keyboard("{Enter}");
    expect(onchange).toHaveBeenCalledExactlyOnceWith(14 * 60 + 15);
  });

  it("commits a valid typed time when it is removed while focused (the owner closed around it; no blur fires)", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    await screen.getByRole("combobox").fill("1015");
    expect(onchange).not.toHaveBeenCalled();
    await screen.unmount();
    expect(onchange).toHaveBeenCalledExactlyOnceWith(615);
  });

  it("drops an invalid typed time and an untouched field when it is removed", async () => {
    const onchange = vi.fn();
    const typed = await render(TimeField, { props: props({ onchange }) });
    await typed.getByRole("combobox").fill("abc");
    await typed.unmount();
    const untouched = await render(TimeField, { props: props({ onchange }) });
    (untouched.getByRole("combobox").element() as HTMLElement).focus();
    await untouched.unmount();
    expect(onchange).not.toHaveBeenCalled();
  });

  it("blur commits what was typed", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    await screen.getByRole("combobox").fill("1015");
    await userEvent.tab();
    expect(onchange).toHaveBeenCalledExactlyOnceWith(615);
  });

  it("does not call onchange when the typed time is the current value", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    await screen.getByRole("combobox").fill("9");
    await userEvent.keyboard("{Enter}");
    expect(onchange).not.toHaveBeenCalled();
  });

  it("abc shows an error and keeps the value", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    const input = screen.getByRole("combobox");
    await input.fill("abc");
    await userEvent.keyboard("{Enter}");
    expect(onchange).not.toHaveBeenCalled();
    await expect.element(input).toHaveAttribute("aria-invalid", "true");
    await expect.element(screen.getByText("Not a time")).toBeVisible();
  });

  it("shows the error the owner passes", async () => {
    const screen = await render(TimeField, { props: props({ error: "End must be after start" }) });
    await expect.element(screen.getByRole("combobox")).toHaveAttribute("aria-invalid", "true");
    await expect.element(screen.getByText("End must be after start")).toBeVisible();
    await expect.element(screen.getByRole("combobox")).toHaveAccessibleDescription("End must be after start");
  });

  it("Esc reverts the typed text and clears the error", async () => {
    const screen = await render(TimeField, { props: props() });
    const input = screen.getByRole("combobox");
    await input.fill("abc");
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveValue("09:00");
    await expect.element(input).not.toHaveAttribute("aria-invalid");
  });

  it("opens the list on focus, marks the current value and names the options", async () => {
    const screen = await render(TimeField, { props: props({ value: 570 }) });
    const input = screen.getByRole("combobox");
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
    (input.element() as HTMLElement).focus();
    await expect.element(input).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByRole("listbox")).toBeVisible();
    expect(screen.getByRole("option").elements().map((o) => o.textContent?.trim())).toEqual(["09:00", "09:15", "09:30", "09:45"]);
    await expect.element(screen.getByRole("option", { name: "09:30" })).toHaveAttribute("aria-selected", "true");
    await expect.element(screen.getByRole("option", { name: "09:00" })).toHaveAttribute("aria-selected", "false");
  });

  it("picking a suggestion with the mouse commits it and closes the list", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    const input = screen.getByRole("combobox");
    (input.element() as HTMLElement).focus();
    await screen.getByRole("option", { name: "09:45" }).click();
    expect(onchange).toHaveBeenCalledExactlyOnceWith(585);
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
  });

  it("arrows walk the list and Enter picks the active option", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    const input = screen.getByRole("combobox");
    (input.element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(screen.getByRole("option", { name: "09:30" })).toHaveAttribute("data-active", "true");
    expect(input.element().getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "09:30" }).element().id);
    await userEvent.keyboard("{Enter}");
    expect(onchange).toHaveBeenCalledExactlyOnceWith(570);
  });

  it("the arrow keys wrap at both ends", async () => {
    const onchange = vi.fn();
    const screen = await render(TimeField, { props: props({ onchange }) });
    (screen.getByRole("combobox").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(onchange).toHaveBeenCalledExactlyOnceWith(585);
  });

  it("ArrowDown opens a closed list", async () => {
    const screen = await render(TimeField, { props: props() });
    const input = screen.getByRole("combobox");
    (input.element() as HTMLElement).focus();
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(input).toHaveAttribute("aria-expanded", "true");
  });

  it("Esc with the list open closes it and does not bubble", async () => {
    const onkeydown = vi.fn();
    window.addEventListener("keydown", onkeydown);
    try {
      const screen = await render(TimeField, { props: props() });
      const input = screen.getByRole("combobox");
      (input.element() as HTMLElement).focus();
      await userEvent.keyboard("{Escape}");
      await expect.element(input).toHaveAttribute("aria-expanded", "false");
      expect(onkeydown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", onkeydown);
    }
  });

  it("Esc with the list closed and nothing typed bubbles to the panel around it", async () => {
    const onkeydown = vi.fn();
    window.addEventListener("keydown", onkeydown);
    try {
      const screen = await render(TimeField, { props: props() });
      (screen.getByRole("combobox").element() as HTMLElement).focus();
      await userEvent.keyboard("{Escape}");
      await userEvent.keyboard("{Escape}");
      expect(onkeydown).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", onkeydown);
    }
  });

  it("Esc with the list closed and a rejected draft reverts it and does not bubble; the next one does", async () => {
    const onkeydown = vi.fn();
    window.addEventListener("keydown", onkeydown);
    try {
      const screen = await render(TimeField, { props: props() });
      const input = screen.getByRole("combobox");
      await input.fill("abc");
      await userEvent.keyboard("{Enter}");
      await expect.element(input).toHaveAttribute("aria-expanded", "false");
      onkeydown.mockClear();
      await userEvent.keyboard("{Escape}");
      expect(onkeydown).not.toHaveBeenCalled();
      await expect.element(input).toHaveValue("09:00");
      await userEvent.keyboard("{Escape}");
      expect(onkeydown).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", onkeydown);
    }
  });

  it("controls the listbox only while it renders", async () => {
    const screen = await render(TimeField, { props: props() });
    const input = screen.getByRole("combobox");
    await expect.element(input).not.toHaveAttribute("aria-controls");
    (input.element() as HTMLElement).focus();
    await expect.element(input).toHaveAttribute("aria-controls");
    const id = input.element().getAttribute("aria-controls");
    expect(document.getElementById(id!)?.getAttribute("role")).toBe("listbox");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toHaveAttribute("aria-controls");
  });

  it("anchors the list under the input, not under the error message", async () => {
    const screen = await render(TimeField, { props: props({ error: "End must be after start" }) });
    const input = screen.getByRole("combobox").element() as HTMLInputElement;
    input.focus();
    await expect.element(screen.getByRole("listbox")).toBeVisible();
    const list = screen.getByRole("listbox").element();
    await vi.waitFor(() => {
      const i = input.getBoundingClientRect();
      const l = list.getBoundingClientRect();
      expect(Math.round(l.top)).toBe(Math.round(i.bottom) + 4);
    });
  });

  it("a click that focuses the field selects its text", async () => {
    const screen = await render(TimeField, { props: props() });
    const input = screen.getByRole("combobox");
    await input.click();
    const el = input.element() as HTMLInputElement;
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, el.value.length]);
  });

  it("follows the value the owner passes after a change", async () => {
    const screen = await render(TimeField, { props: props() });
    await screen.getByRole("combobox").fill("930");
    await userEvent.keyboard("{Enter}");
    await screen.rerender(props({ value: 570 }));
    await expect.element(screen.getByRole("combobox")).toHaveValue("09:30");
  });

  it("snaps back when the owner refuses the change", async () => {
    const screen = await render(TimeField, { props: props() });
    await screen.getByRole("combobox").fill("930");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByRole("combobox")).toHaveValue("09:00");
  });

  it("shows the end of the day as 24:00", async () => {
    const screen = await render(TimeField, { props: props({ value: 1440 }) });
    await expect.element(screen.getByRole("combobox")).toHaveValue("24:00");
  });
});
