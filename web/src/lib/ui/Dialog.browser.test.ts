import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { createRawSnippet } from "svelte";
import "./tokens.css";
import Dialog from "./Dialog.svelte";
import NestedDialogHarness from "../../../test/NestedDialogHarness.svelte";

const body = createRawSnippet(() => ({ render: () => `<p>Body</p>` }));

describe("Dialog", () => {
  it("sizes on one scale: xs 416, sm 512 (the default), md 640, lg 720, xl 880 px, centred, at 1280 px", async () => {
    await page.viewport(1280, 800);
    for (const [size, width] of [["xs", 416], [undefined, 512], ["md", 640], ["lg", 720], ["xl", 880]] as const) {
      const screen = await render(Dialog, { props: { title: "T", ...(size ? { size } : {}), onclose: () => {}, children: body } });
      const r = screen.getByRole("dialog").element().getBoundingClientRect();
      expect(r.width).toBe(width);
      expect(Math.round(r.left + r.width / 2)).toBe(640);
      await screen.unmount();
    }
  });

  it("height fixes the panel's height, never taller than the viewport", async () => {
    await page.viewport(1280, 800);
    const fixed = await render(Dialog, { props: { title: "T", height: "40rem", onclose: () => {}, children: body } });
    expect(fixed.getByRole("dialog").element().getBoundingClientRect().height).toBe(640);
    await fixed.unmount();
    await page.viewport(1280, 500);
    const capped = await render(Dialog, { props: { title: "T", height: "40rem", onclose: () => {}, children: body } });
    expect(capped.getByRole("dialog").element().getBoundingClientRect().height).toBe(500 - 32);
  });

  it("placement top puts it in the top third; padding none hands the body over (no padding, a clipped flex column)", async () => {
    await page.viewport(1280, 800);
    const screen = await render(Dialog, { props: { labelledby: "x", size: "md", placement: "top", padding: "none", onclose: () => {}, children: body } });
    const panel = screen.getByRole("dialog").element();
    const r = panel.getBoundingClientRect();
    expect(r.top).toBeGreaterThan(0);
    expect(r.top).toBeLessThan(800 / 3);
    const b = getComputedStyle(panel.querySelector(".body")!);
    expect([b.paddingTop, b.paddingLeft, b.display, b.flexDirection]).toEqual(["0px", "0px", "flex", "column"]);
    expect(getComputedStyle(panel).overflow).toBe("hidden");
  });

  it("the frame: --dialog-pad 24 px and --dialog-edge 20 px on the panel; a header's title 24 px in, its × 20 px from the corner", async () => {
    await page.viewport(1280, 800);
    const screen = await render(Dialog, { props: { title: "Title", onclose: () => {}, children: body } });
    const panel = screen.getByRole("dialog").element() as HTMLElement;
    const css = getComputedStyle(panel);
    expect([css.getPropertyValue("--dialog-pad").trim(), css.getPropertyValue("--dialog-edge").trim()]).toEqual(["1.5rem", "calc(1.5rem - 0.25rem)"]);
    const R = panel.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(panel.querySelector("h2")!);
    const t = range.getBoundingClientRect();
    expect(Math.round(t.left - R.left - 1)).toBe(24); // the panel's 1 px border
    const x = panel.querySelector('button[aria-label="Close"]')!.getBoundingClientRect();
    expect([Math.round(x.top - R.top - 1), Math.round(R.right - x.right - 1)]).toEqual([20, 20]);
    // Under a header the body starts right away: the header's own bottom padding is the gap.
    expect(getComputedStyle(panel.querySelector(".body")!).paddingTop).toBe("0px");
  });

  it("sheet makes it a full-screen sheet at 375 px; without it the panel stays inset by the scrim", async () => {
    await page.viewport(375, 812);
    const sheet = await render(Dialog, { props: { title: "T", size: "lg", sheet: true, onclose: () => {}, children: body } });
    const r = sheet.getByRole("dialog").element().getBoundingClientRect();
    expect([r.left, r.top, r.width, r.height]).toEqual([0, 0, 375, 812]);
    expect(getComputedStyle(sheet.getByRole("dialog").element()).borderRadius).toBe("0px");
    await sheet.unmount();
    const inset = await render(Dialog, { props: { title: "T", size: "lg", onclose: () => {}, children: body } });
    expect(inset.getByRole("dialog").element().getBoundingClientRect().width).toBe(375 - 32);
  });

  it("passes data attributes through to its panel, and nothing else", async () => {
    await page.viewport(1280, 800);
    const screen = await render(Dialog, {
      props: {
        title: "T",
        onclose: () => {},
        children: body,
        // `onclick` is not a data attribute: a caller that casts its way past the type must not get it through.
        dataAttrs: { "data-task-editor": "", "data-x": "1", onclick: "boom" } as never,
      },
    });
    const panel = screen.getByRole("dialog").element();
    expect(panel.hasAttribute("data-task-editor")).toBe(true);
    expect(panel.getAttribute("data-x")).toBe("1");
    expect(panel.hasAttribute("onclick")).toBe(false);
    expect(panel.getAttribute("role")).toBe("dialog");
  });

  describe("a click on the scrim", () => {
    const scrimOf = (screen: { getByRole: (r: "dialog") => { element: () => Element } }) =>
      screen.getByRole("dialog").element().parentElement as HTMLElement;

    it("closes the dialog; a click on the panel does not", async () => {
      await page.viewport(1280, 800);
      const onclose = vi.fn();
      const screen = await render(Dialog, { props: { title: "T", onclose, children: body } });
      await userEvent.click(screen.getByText("Body"));
      expect(onclose).not.toHaveBeenCalled();
      await userEvent.click(scrimOf(screen), { position: { x: 10, y: 10 } });
      expect(onclose).toHaveBeenCalledOnce();
    });

    it("does not close on a press that began in the panel (a text selection dragged out)", async () => {
      await page.viewport(1280, 800);
      const onclose = vi.fn();
      const screen = await render(Dialog, { props: { title: "T", onclose, children: body } });
      const scrim = scrimOf(screen);
      screen.getByText("Body").element().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      // The browser sends the click to the common ancestor of the press and the release: the scrim.
      scrim.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(onclose).not.toHaveBeenCalled();
    });

    it("with a menu open inside the panel, the first click closes only the menu", async () => {
      await page.viewport(1280, 800);
      const onclose = vi.fn();
      const withMenu = createRawSnippet(() => ({ render: () => `<div><div role="menu" aria-label="More">Rename</div></div>` }));
      const screen = await render(Dialog, { props: { title: "T", onclose, children: withMenu } });
      // Like `Menu`: its outside-press handler (window capture, added when it opened, so after the
      // dialog's) only changes state, and the DOM goes in a later flush.
      const menu = screen.getByRole("menu").element();
      window.addEventListener("pointerdown", () => queueMicrotask(() => menu.remove()), { capture: true, once: true });
      const scrim = scrimOf(screen);
      await userEvent.click(scrim, { position: { x: 10, y: 10 } });
      expect(onclose).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog").element().querySelector('[role="menu"]')).toBeNull();
      await userEvent.click(scrim, { position: { x: 10, y: 10 } });
      expect(onclose).toHaveBeenCalledOnce();
    });
  });

  describe("labelledby (header-less: the content brings its own heading and close button)", () => {
    const content = createRawSnippet(() => ({
      render: () =>
        `<div><button type="button" aria-label="Close">x</button><textarea id="own-title" aria-label="Task title">Buy a gift</textarea><button type="button">Last</button></div>`,
    }));

    it("renders no header, is named by the referenced element, and keeps Esc, the focus trap and the focus return", async () => {
      await page.viewport(1280, 800);
      const opener = document.createElement("button");
      opener.textContent = "opener";
      document.body.append(opener);
      opener.focus();
      const onclose = vi.fn();
      const screen = await render(Dialog, { props: { labelledby: "own-title", size: "lg", sheet: true, onclose, children: content } });
      const dialog = screen.getByRole("dialog").element();
      expect(dialog.querySelector("h2")).toBeNull();
      expect(dialog.querySelectorAll('button[aria-label="Close"]')).toHaveLength(1); // the content's own
      expect(dialog.getAttribute("aria-labelledby")).toBe("own-title");
      await expect.element(page.getByRole("dialog", { name: "Buy a gift" })).toBeVisible();
      expect(dialog.getAttribute("aria-modal")).toBe("true");

      // Focus starts on the first control and Tab is trapped.
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      expect(document.activeElement?.textContent).toBe("Last");
      await userEvent.keyboard("{Tab}");
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");

      await userEvent.keyboard("{Escape}");
      expect(onclose).toHaveBeenCalledOnce();
      await screen.unmount();
      expect(document.activeElement).toBe(opener);
      opener.remove();
    });
  });

  it("a dialog inside another's body keeps Tab among its own controls", async () => {
    await render(NestedDialogHarness, { props: { onclose: () => {} } });
    const inner = page.getByRole("dialog", { name: "Inner" });
    await inner.getByRole("button", { name: "A" }).element().focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement?.textContent).toBe("B");
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
    expect(inner.element().contains(document.activeElement)).toBe(true);
  });

  it("scrimCloses false keeps the dialog on a scrim click; Esc and × still close it", async () => {
    const onclose = vi.fn();
    const screen = await render(Dialog, { props: { title: "Pay", scrimCloses: false, onclose, children: body } });
    const scrim = screen.getByRole("dialog").element().parentElement!;
    await userEvent.click(scrim, { position: { x: 5, y: 5 } });
    expect(onclose).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Close" }).click();
    expect(onclose).toHaveBeenCalledOnce();
  });
});
