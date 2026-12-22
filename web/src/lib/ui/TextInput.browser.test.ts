import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import "./tokens.css";
import "./themes/paper.css";
import Field from "./Field.svelte";

// A password field's eye (sign-up / sign-in polish 2026-12-11): it shows and hides the typed text, keeps the
// focus in the field, and stays out of the field's accessible name (e2e finds the input by `getByLabel("Password")`).

describe("TextInput password reveal", () => {
  it("toggles the input between hidden and shown text without taking focus", async () => {
    const screen = await render(Field, { props: { label: "Password", type: "password" } });
    const input = screen.getByLabelText("Password", { exact: true }).element() as HTMLInputElement;
    await userEvent.click(input);
    await userEvent.keyboard("hunter22");
    expect(input.type).toBe("password");

    const show = screen.getByRole("button", { name: "Show password" });
    await expect.element(show).toHaveAttribute("aria-pressed", "false");
    await show.click();
    expect(input.type).toBe("text");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("hunter22");

    const hide = screen.getByRole("button", { name: "Hide password" });
    await expect.element(hide).toHaveAttribute("aria-pressed", "true");
    await hide.click();
    expect(input.type).toBe("password");
  });

  it("keeps the field's accessible name its label alone", async () => {
    const screen = await render(Field, { props: { label: "Password", type: "password" } });
    expect(screen.getByLabelText("Password").elements()).toHaveLength(1);
  });

  it("draws no eye on other fields", async () => {
    const screen = await render(Field, { props: { label: "Email", type: "email" } });
    expect(screen.container.querySelectorAll("button")).toHaveLength(0);
  });
});

// The soft fill (owner 2026-12-21): focus is the fill alone, no ring, and it is instant: a field that mounts focused
// (the sidebar's task draft) faded from the resting fill to the focused one, a flash under "Add task".
describe("TextInput focus", () => {
  it("shows focus by its fill, at once", async () => {
    const screen = await render(Field, { props: { label: "Name" } });
    const input = screen.getByLabelText("Name").element() as HTMLInputElement;
    const rest = getComputedStyle(input).backgroundColor;
    expect(getComputedStyle(input).transitionDuration.split(", ").every((d) => d === "0s")).toBe(true);
    await userEvent.click(input);
    expect(getComputedStyle(input).backgroundColor).not.toBe(rest);
  });
});
