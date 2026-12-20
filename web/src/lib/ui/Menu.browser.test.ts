import { afterEach, describe, expect, it, vi } from "vitest";
import { createRawSnippet } from "svelte";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Menu from "./Menu.svelte";

describe("Menu", () => {
  afterEach(() => vi.restoreAllMocks());

  it("binds its rows without Svelte's non-reactive binding warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const screen = await render(Menu, {
      props: { items: [{ id: "a", label: "A" }, { id: "b", label: "B" }], at: { x: 10, y: 10 }, onselect: () => {}, onclose: () => {} },
    });
    await expect.element(screen.getByRole("menuitem", { name: "A" })).toBeInTheDocument();
    expect([...warn.mock.calls, ...error.mock.calls].flat().join(" ")).not.toContain("binding_property_non_reactive");
  });

  it("keeps a row's hint out of its name and states its key as aria-keyshortcuts", async () => {
    const screen = await render(Menu, {
      props: {
        items: [{ id: "d", label: "Delete task", hint: "⌫", keys: "Backspace" }, { id: "r", label: "Rename" }],
        at: { x: 10, y: 10 },
        onselect: () => {},
        onclose: () => {},
      },
    });
    const del = screen.getByRole("menuitem", { name: "Delete task", exact: true });
    await expect.element(del).toHaveAttribute("aria-keyshortcuts", "Backspace");
    expect(del.element().querySelector(".hint")?.getAttribute("aria-hidden")).toBe("true");
    await expect.element(screen.getByRole("menuitem", { name: "Rename" })).not.toHaveAttribute("aria-keyshortcuts");
  });

  it("draws a row's icon as decoration and a hairline above a divided row; `top` sits above the rows, never a row (the account card, owner 2026-11-30)", async () => {
    const top = createRawSnippet(() => ({ render: () => '<div data-testid="card">someone@example.test</div>' }));
    const screen = await render(Menu, {
      props: {
        items: [
          { id: "s", label: "Settings", icon: '<circle cx="12" cy="12" r="3"></circle>' },
          { id: "o", label: "Sign out", icon: '<line x1="21" y1="12" x2="9" y2="12"></line>', divided: true },
        ],
        top,
        at: { x: 10, y: 10 },
        onselect: () => {},
        onclose: () => {},
      },
    });
    const settings = screen.getByRole("menuitem", { name: "Settings", exact: true });
    await expect.element(settings).toHaveFocus(); // the card takes no focus: the first row does
    expect(settings.element().querySelector(".icon svg")?.getAttribute("aria-hidden")).toBe("true");
    const line = screen.getByRole("separator").element();
    expect(line.previousElementSibling).toBe(settings.element());
    expect(line.nextElementSibling).toBe(screen.getByRole("menuitem", { name: "Sign out" }).element());
    const card = screen.getByTestId("card").element();
    expect(card.closest("[role=menuitem]")).toBeNull();
    expect(card.compareDocumentPosition(settings.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("menuitem").elements()).toHaveLength(2);
  });

  it("`inline` items share one line, a named group of radios: ↑ / ↓ take it as one row, entered at its checked item, ← / → move inside it", async () => {
    const onselect = vi.fn();
    const screen = await render(Menu, {
      props: {
        items: [
          { id: "a", label: "Above" },
          { id: "r", label: "Red", inline: "Colour", dot: "var(--pop-red-ink)", checked: false },
          { id: "g", label: "Green", inline: "Colour", dot: "var(--pop-green-ink)", checked: true },
          { id: "b", label: "Blue", inline: "Colour", dot: "var(--pop-blue-ink)", checked: false },
          { id: "z", label: "Below" },
        ],
        at: { x: 10, y: 10 },
        onselect,
        onclose: () => {},
      },
    });
    const group = screen.getByRole("group", { name: "Colour" });
    const cells = group.getByRole("menuitemradio").elements();
    expect(cells).toHaveLength(3);
    expect(new Set(cells.map((c) => c.getBoundingClientRect().top)).size).toBe(1); // one line
    await expect.element(group.getByRole("menuitemradio", { name: "Green", exact: true })).toHaveAttribute("aria-checked", "true");
    const at = () => document.activeElement?.querySelector(".label")?.textContent;
    const walk = async (...keys: string[]) => {
      const out: (string | null | undefined)[] = [];
      for (const k of keys) {
        await userEvent.keyboard(`{${k}}`);
        out.push(at());
      }
      return out;
    };
    expect(at()).toBe("Above");
    expect(await walk("ArrowRight", "ArrowDown", "ArrowDown", "ArrowUp")).toEqual(["Above", "Green", "Below", "Green"]);
    expect(await walk("ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft", "ArrowUp")).toEqual(["Blue", "Red", "Blue", "Green", "Above"]);
    await walk("ArrowDown", "ArrowLeft");
    await userEvent.keyboard("{Enter}");
    expect(onselect).toHaveBeenCalledExactlyOnceWith("r");
  });

  it("a line without a checked item is entered at its first one that is not disabled", async () => {
    await render(Menu, {
      props: {
        items: [
          { id: "a", label: "Above" },
          { id: "1", label: "One", inline: "Level", disabled: true },
          { id: "2", label: "Two", inline: "Level" },
        ],
        at: { x: 10, y: 10 },
        onselect: () => {},
        onclose: () => {},
      },
    });
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement?.querySelector(".label")?.textContent).toBe("Two");
  });
});
