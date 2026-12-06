import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Segmented from "./Segmented.svelte";

const OPTIONS = [
  { value: "list", label: "List" },
  { value: "priority", label: "Priority" },
  { value: "tag", label: "Tag" },
] as const;

describe("Segmented with three options", () => {
  it("is a radiogroup with the chosen option the only tab stop", async () => {
    const screen = await render(Segmented, { props: { label: "Group by", options: OPTIONS, value: "priority", onselect: () => {} } });
    await expect.element(screen.getByRole("radiogroup", { name: "Group by" })).toBeInTheDocument();
    await expect.element(screen.getByRole("radio", { name: "Priority" })).toHaveAttribute("aria-checked", "true");
    await expect.element(screen.getByRole("radio", { name: "Priority" })).toHaveAttribute("tabindex", "0");
    await expect.element(screen.getByRole("radio", { name: "List" })).toHaveAttribute("tabindex", "-1");
    await expect.element(screen.getByRole("radio", { name: "Tag" })).toHaveAttribute("tabindex", "-1");
  });

  it("arrows choose the neighbour and wrap at both ends", async () => {
    const onselect = vi.fn();
    const screen = await render(Segmented, { props: { label: "Group by", options: OPTIONS, value: "tag", onselect } });
    (screen.getByRole("radio", { name: "Tag" }).element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onselect).toHaveBeenLastCalledWith("list");
    // Focus follows the arrow even though the owner has not applied the change: now on "List".
    await userEvent.keyboard("{ArrowLeft}");
    expect(onselect).toHaveBeenLastCalledWith("tag");
    await userEvent.keyboard("{ArrowDown}");
    expect(onselect).toHaveBeenLastCalledWith("list");
    await userEvent.keyboard("{ArrowUp}");
    expect(onselect).toHaveBeenLastCalledWith("tag");
  });

  it("walks the three options with the owner applying each change", async () => {
    let value = "list";
    const onselect = vi.fn((v: string) => (value = v));
    const screen = await render(Segmented, { props: { label: "Group by", options: OPTIONS, value, onselect } });
    (screen.getByRole("radio", { name: "List" }).element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await screen.rerender({ label: "Group by", options: OPTIONS, value, onselect });
    await expect.element(screen.getByRole("radio", { name: "Priority" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await screen.rerender({ label: "Group by", options: OPTIONS, value, onselect });
    await expect.element(screen.getByRole("radio", { name: "Tag" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(screen.getByRole("radio", { name: "List" })).toHaveFocus();
    expect(onselect.mock.calls.map((c) => c[0])).toEqual(["priority", "tag", "list"]);
  });

  it("clicking the chosen option does nothing; clicking another asks for it", async () => {
    const onselect = vi.fn();
    const screen = await render(Segmented, { props: { label: "Group by", options: OPTIONS, value: "list", onselect } });
    await screen.getByRole("radio", { name: "List" }).click();
    expect(onselect).not.toHaveBeenCalled();
    await screen.getByRole("radio", { name: "Tag" }).click();
    expect(onselect).toHaveBeenCalledExactlyOnceWith("tag");
  });
});
