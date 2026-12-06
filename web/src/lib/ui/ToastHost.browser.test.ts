import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "./tokens.css";
import ToastHost from "./ToastHost.svelte";

// The toast stack's `lift` (the selection bar's height and a gap, handed down by `Shell`): the host stands that much
// higher, on its own style alone (nothing on `<html>`).

const notices = [{ id: 1, message: "Moved 3 tasks", tone: "info" as const }];
const noop = () => {};

describe("ToastHost", () => {
  it("stands `lift` px above its resting place, on the host's own style", async () => {
    await page.viewport(1024, 700);
    const root = document.documentElement.getAttribute("style");
    const screen = await render(ToastHost, { props: { notices, onaction: noop, ondismiss: noop } });
    const host = screen.container.querySelector<HTMLElement>(".host")!;
    const rest = 700 - host.getBoundingClientRect().bottom;
    await screen.rerender({ notices, onaction: noop, ondismiss: noop, lift: 56 });
    expect(700 - host.getBoundingClientRect().bottom).toBeCloseTo(rest + 56, 0);
    await screen.rerender({ notices, onaction: noop, ondismiss: noop, lift: 0 });
    expect(700 - host.getBoundingClientRect().bottom).toBeCloseTo(rest, 0);
    expect(document.documentElement.getAttribute("style")).toBe(root);
  });
});
