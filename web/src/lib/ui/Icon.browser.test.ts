import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { ICONS } from "./icons";
import Icon from "./Icon.svelte";

describe("Icon", () => {
  it("draws a shell icon by name", async () => {
    const screen = await render(Icon, { props: { name: "check", label: "Done" } });
    const svg = screen.getByRole("img", { name: "Done" }).element();
    expect(svg.innerHTML).toBe(ICONS.check);
  });

  it("draws raw inner markup given as `paths` (a lazy chunk's own icon), sized, decorative without a label", async () => {
    const paths = '<line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline>';
    const screen = await render(Icon, { props: { paths, size: 12 } });
    const svg = screen.container.querySelector("svg")!;
    expect(svg.innerHTML).toBe(paths);
    expect(svg.getAttribute("width")).toBe("12");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("role")).toBeNull();
  });
});
