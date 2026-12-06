import { afterEach, describe, expect, it, vi } from "vitest";
import { createRawSnippet } from "svelte";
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
    expect(settings.element().classList.contains("divided")).toBe(false);
    expect(screen.getByRole("menuitem", { name: "Sign out" }).element().classList.contains("divided")).toBe(true);
    const card = screen.getByTestId("card").element();
    expect(card.closest("[role=menuitem]")).toBeNull();
    expect(card.compareDocumentPosition(settings.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("menuitem").elements()).toHaveLength(2);
  });
});

