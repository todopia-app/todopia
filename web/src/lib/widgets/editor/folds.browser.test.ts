import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { isApplePlatform } from "../../commands";
import type { HeadingFolds } from "../../model/heading-folds";
// The app's stylesheet starts with Tailwind's preflight, which takes every list's markers away: the
// field must bring them back (owner 2026-11-24: bullets and numbers did not show).
import "tailwindcss/preflight.css";
import "../../ui/tokens.css";
import MarkdownEditor from "./MarkdownEditor.svelte";

// The description's lists and folded headings (owner 2026-11-24, `folds.ts`), through the Svelte field
// so its styles apply.

beforeEach(async () => {
  await page.viewport(800, 600);
});

const unmounts: (() => void)[] = [];
afterEach(() => {
  for (const u of unmounts.splice(0)) u();
});

const DOC = ["# Plan", "Intro", "## Steps", "- one\n- two", "1. first\n2. second", "## Notes", "Last words"].join("\n\n");
const mod = () => (isApplePlatform() ? "Meta" : "Control");

/** A device store in memory. */
function store(initial: Record<string, string[]> = {}): HeadingFolds & { all: Map<string, string[]> } {
  const all = new Map(Object.entries(initial));
  return {
    all,
    get: (id) => all.get(id) ?? [],
    set: (id, keys) => void (keys.length ? all.set(id, [...keys]) : all.delete(id)),
  };
}

async function field(markdown: string, folds?: HeadingFolds, doc = "t1") {
  const screen = await render(MarkdownEditor, {
    props: { doc, markdown, placeholder: "Description", label: "Description", onupdate: () => {}, onblur: () => {}, folds },
  });
  unmounts.push(() => void screen.unmount());
  // The editor's padding, where the chevrons sit.
  screen.container.style.padding = "1rem";
  const el = screen.container.querySelector<HTMLElement>(".md")!;
  await expect.poll(() => el.querySelector(".ProseMirror")).toBeTruthy();
  const pm = el.querySelector<HTMLElement>(".ProseMirror")!;
  const heading = (text: string) => [...pm.querySelectorAll<HTMLElement>("h1, h2, h3")].find((h) => h.textContent?.replace(/ …$/, "") === text)!;
  const toggle = (text: string) => heading(text).querySelector<HTMLButtonElement>(".fold-toggle");
  const shown = (text: string) => {
    const b = [...pm.children].find((c) => c.textContent?.includes(text)) as HTMLElement | undefined;
    return !!b && b.getBoundingClientRect().height > 0;
  };
  return { screen, el, pm, heading, toggle, shown, md: () => screen.component.getMarkdown() };
}

/** Focuses the field (TipTap focuses on the next frame) and waits for it. */
async function focus(f: { screen: { component: { focus(): void } }; pm: HTMLElement }) {
  f.screen.component.focus();
  await expect.poll(() => document.activeElement === f.pm).toBe(true);
  await new Promise((r) => setTimeout(r, 30));
}

/** Puts the caret at the end of `block`'s text. */
async function caretAtEnd(block: HTMLElement) {
  const text = [...block.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).at(-1)!;
  document.getSelection()!.collapse(text, text.textContent!.length);
  await new Promise((r) => setTimeout(r, 30));
}

describe("lists in the description", () => {
  it("bullet and numbered lists show their markers under the app's preflight", async () => {
    const f = await field("- one\n- two\n  - nested\n\n1. first\n2. second\n\n- [ ] task");
    const style = (sel: string) => getComputedStyle(f.pm.querySelector(sel)!).listStyleType;
    expect(style("ul:not([data-type]) > li")).not.toBe("none");
    expect(style("ul:not([data-type]) ul > li")).not.toBe("none");
    expect(style("ol > li")).toBe("decimal");
    // A checklist keeps its boxes and no bullet.
    expect(style("ul[data-type=taskList] > li")).toBe("none");
  });
});

describe("folded headings", () => {
  it("a folded section hides its table too", async () => {
    const f = await field("# Budget\n\n| What | Cost |\n| --- | --- |\n| Hotel | $320 |\n\n# Places\n\nLast words");
    await expect.poll(() => f.pm.querySelector(".tableWrapper")).toBeTruthy();
    await userEvent.click(f.toggle("Budget")!, { force: true });
    expect(f.pm.querySelector(".tableWrapper")!.getBoundingClientRect().height).toBe(0);
    expect(f.shown("Last words")).toBe(true);
  });

  it("a heading's chevron folds its section up to the next heading of its level, the markdown unchanged", async () => {
    const folds = store();
    const f = await field(DOC, folds);
    expect(f.toggle("Steps")!.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(f.toggle("Steps")!, { force: true });

    expect(f.shown("one")).toBe(false);
    expect(f.shown("first")).toBe(false);
    expect(f.shown("Notes")).toBe(true);
    expect(f.shown("Intro")).toBe(true);
    expect(f.toggle("Steps")!.getAttribute("aria-expanded")).toBe("false");
    expect(f.toggle("Steps")!.getAttribute("aria-label")).toBe("Expand section");
    expect(f.md()).toBe(DOC);
    expect(folds.all.get("t1")).toEqual(["2|0|Steps"]);

    await userEvent.click(f.toggle("Steps")!, { force: true });
    expect(f.shown("one")).toBe(true);
    expect(folds.all.has("t1")).toBe(false);
  });

  it("a level-1 fold hides the level-2 headings under it", async () => {
    const f = await field(DOC, store());
    await userEvent.click(f.toggle("Plan")!, { force: true });
    for (const t of ["Intro", "Steps", "one", "Notes", "Last words"]) expect(f.shown(t)).toBe(false);
  });

  it("only a heading with something under it has a chevron", async () => {
    const f = await field("## Empty\n\n## Full\n\ntext", store());
    expect(f.toggle("Empty")).toBeNull();
    expect(f.toggle("Full")).not.toBeNull();
  });

  it("the stored folds come back when the field opens the task again, and stay with their heading when text is added above", async () => {
    const folds = store({ t1: ["2|0|Steps"] });
    const f = await field(DOC, folds);
    expect(f.shown("one")).toBe(false);
    expect(f.shown("Last words")).toBe(true);

    // Another device adds a paragraph at the top: the field reloads (it has no focus), the fold holds.
    await f.screen.rerender({ markdown: `New first line\n\n${DOC}` });
    await expect.poll(() => f.shown("New first line")).toBe(true);
    expect(f.shown("one")).toBe(false);
  });

  it("another task's description shows that task's folds", async () => {
    const folds = store({ t2: ["2|0|Notes"] });
    const f = await field(DOC, folds);
    expect(f.shown("Last words")).toBe(true);
    await f.screen.rerender({ doc: "t2", markdown: DOC });
    await expect.poll(() => f.shown("Last words")).toBe(false);
    expect(f.shown("one")).toBe(true);
    expect(folds.all.get("t1")).toBeUndefined();
  });

  it("Mod-. folds the heading with the caret; Enter at a folded heading's end unfolds it before typing", async () => {
    const folds = store();
    const f = await field(DOC, folds);
    await focus(f);
    await caretAtEnd(f.heading("Steps"));
    await userEvent.keyboard(`{${mod()}>}.{/${mod()}}`);
    expect(f.shown("one")).toBe(false);

    await userEvent.keyboard("{Enter}x");
    expect(f.shown("one")).toBe(true);
    expect(folds.all.has("t1")).toBe(false);
    expect(f.md()).toContain("## Steps\n\nx\n\n- one");
  });

  it("folding the section with the caret in it moves the caret to the heading", async () => {
    const f = await field(DOC, store());
    await focus(f);
    await caretAtEnd(f.pm.querySelector("li p")!);
    await userEvent.click(f.toggle("Steps")!, { force: true });
    expect(f.shown("one")).toBe(false);
    const n = document.getSelection()!.anchorNode!;
    expect((n instanceof Element ? n : n.parentElement)!.closest("h2")?.textContent).toContain("Steps");
  });

  it("renaming a folded heading keeps it folded under its new name; turning it into text drops the fold", async () => {
    const folds = store();
    const f = await field(DOC, folds);
    await userEvent.click(f.toggle("Steps")!, { force: true });
    await focus(f);
    await caretAtEnd(f.heading("Steps"));
    await userEvent.keyboard("!");
    expect(folds.all.get("t1")).toEqual(["2|0|Steps!"]);
    expect(f.shown("one")).toBe(false);

    await userEvent.keyboard(`{${mod()}>}{Alt>}0{/Alt}{/${mod()}}`);
    expect(f.shown("one")).toBe(true);
    expect(folds.all.has("t1")).toBe(false);
  });
});
