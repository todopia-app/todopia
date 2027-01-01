import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import type { Commands } from "../../commands";
import { catalog, errorText, type Action, type ActionPage, type AssistantResult, type AssistantsClient, type Grant } from "../../assistants";
import AssistantsSection from "./AssistantsSection.svelte";

// Settings → AI assistants (AI assistants spec §1.1, §6): Connect (the tiles and the chosen assistant's way in),
// Connected (the connections and their Disconnect) and Recent changes (the assistants' changes and their Undo). A fake
// client and fake commands: the section awaits the server for its lists and runs `assistants.disconnect` and
// `assistants.undo`, nothing else. Roles, names and copy, never geometry. A row's Disconnect and Undo carry its name or
// summary for screen readers, so a text locator of a name or a summary takes the first match: the row's visible text.

const ORIGIN = "https://todopia.app";
const ADDRESS = `${ORIGIN}/mcp`;
const NOW = Date.parse("2026-12-14T12:00:00Z");
/** Both private pages closed to assistants, as on a new account. */
const CLOSED = { money: false, journal: false };
const ok = <T,>(value: T): AssistantResult<T> => ({ ok: true, value });

const grant = (id: string, over: Partial<Grant> = {}): Grant => ({
  id,
  name: "Claude",
  known: "claude",
  native: false,
  write: true,
  createdAt: "2026-12-13T12:00:00Z",
  lastUsedAt: new Date(NOW - 2 * 60_000).toISOString(),
  ...over,
});

const action = (id: string, over: Partial<Action> = {}): Action => ({
  id,
  client: "Claude",
  known: "claude",
  tool: "update_tasks",
  summary: `Change ${id}`,
  titles: [],
  createdAt: new Date(NOW - 5 * 60_000).toISOString(),
  undone: false,
  ...over,
});

const page20 = (from: number, next: string): ActionPage => ({ actions: Array.from({ length: 20 }, (_, i) => action(`a${from + i}`)), next });

function setup(over: { client?: Partial<AssistantsClient>; grants?: Grant[]; actions?: ActionPage; chill?: boolean; commandsRun?: (id: string, a?: unknown) => unknown } = {}) {
  const client = {
    request: vi.fn(),
    decide: vi.fn(),
    grants: vi.fn(async () => ok(over.grants ?? [])),
    disconnect: vi.fn(),
    actions: vi.fn(async () => ok(over.actions ?? { actions: [], next: "" })),
    undo: vi.fn(),
    ...over.client,
  } as unknown as AssistantsClient & { grants: ReturnType<typeof vi.fn>; actions: ReturnType<typeof vi.fn> };
  const commandsRun = vi.fn(over.commandsRun ?? (() => "ran"));
  const commands = { run: commandsRun, title: (id: string) => id, available: () => over.chill ?? false } as unknown as Commands;
  const writeText = vi.fn(async (_s: string) => {});
  return { client, commandsRun, commands, clipboard: { writeText } };
}

async function mount(s: ReturnType<typeof setup>) {
  return render(AssistantsSection, { props: { sees: CLOSED, commands: s.commands, client: s.client, origin: ORIGIN, now: () => NOW, clipboard: s.clipboard } });
}

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const steps = (key: string) => catalog(ORIGIN).find((e) => e.key === key)!.steps;

beforeEach(async () => {
  await page.viewport(900, 900);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Connect", () => {
  it("shows a tile per assistant and, always, what an assistant can and cannot do", async () => {
    const s = setup();
    const screen = await mount(s);
    await expect.element(screen.getByRole("heading", { name: "Connect" })).toBeVisible();
    for (const name of ["Claude", "ChatGPT", "Gemini", "Claude Code", "Codex", "Gemini CLI", "Antigravity", "Cursor", "VS Code", "Another app"]) {
      await expect.element(screen.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "false");
    }
    // Each named assistant's tile carries its logo (an image, or a one-colour mask); "Another app" none.
    const tiles = screen.container.querySelectorAll('[role="group"][aria-label="Assistants"] button');
    expect(tiles).toHaveLength(9);
    for (const tile of tiles) expect(tile.querySelector("img, .mono"), tile.textContent ?? "").not.toBeNull();
    await expect.element(screen.getByText("Everything it changes shows up here and can be undone.", { exact: false })).toBeVisible();
    await expect.element(screen.getByText("It can't delete anything for good", { exact: false })).toBeVisible();
    // Nothing picked yet: no steps, no address.
    expect(screen.container.textContent).not.toContain(ADDRESS);
  });

  it("a tile shows its assistant's steps, the address and the sign-in line; another tile switches the panel", async () => {
    const s = setup();
    const screen = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Claude", exact: true }));
    await expect.element(screen.getByRole("button", { name: "Claude", exact: true })).toHaveAttribute("aria-pressed", "true");
    for (const step of steps("claude")) await expect.element(screen.getByText(step)).toBeVisible();
    await expect.element(screen.getByText(ADDRESS, { exact: true })).toBeVisible();
    await expect.element(screen.getByText("You'll sign in to todopia and press Allow — no keys to copy.")).toBeVisible();
    // A chat assistant has no message for an agent and, for now, no one-click button.
    expect(screen.getByRole("button", { name: "Copy a message for your agent" }).elements()).toHaveLength(0);
    expect(screen.getByRole("link").elements()).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "ChatGPT", exact: true }));
    await expect.element(screen.getByRole("button", { name: "ChatGPT", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect.element(screen.getByRole("button", { name: "Claude", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect.element(screen.getByText(steps("chatgpt")[0]!)).toBeVisible();
    expect(screen.container.textContent).not.toContain(steps("claude")[0]!);
  });

  it("Copy puts the address on the clipboard and says so", async () => {
    const s = setup();
    const screen = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Gemini", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Copy the address" }));
    expect(s.clipboard.writeText).toHaveBeenCalledWith(ADDRESS);
    await expect.element(screen.getByRole("status")).toHaveTextContent("Copied.");
  });

  it("a clipboard that refuses shows an alert line", async () => {
    const s = setup();
    s.clipboard.writeText.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    const screen = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Claude", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Copy the address" }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Couldn't copy. Select the text and copy it yourself.");
  });

  it("Cursor shows its one-click link", async () => {
    const s = setup();
    const screen = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Cursor", exact: true }));
    const cursor = catalog(ORIGIN).find((e) => e.key === "cursor")!;
    await expect.element(screen.getByRole("link", { name: "Add to Cursor" })).toHaveAttribute("href", cursor.oneClick!.href);
    await userEvent.click(screen.getByRole("button", { name: "VS Code", exact: true }));
    await expect.element(screen.getByRole("link", { name: "Add to VS Code" })).toBeVisible();
  });

  it("a coding agent shows its command and 'Copy a message for your agent', which copies the message", async () => {
    const s = setup();
    const screen = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Claude Code", exact: true }));
    const entry = catalog(ORIGIN).find((e) => e.key === "claude-code")!;
    await expect.element(screen.getByText(entry.command!.split("\n")[0]!, { exact: false })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Copy the commands" }));
    expect(s.clipboard.writeText).toHaveBeenLastCalledWith(entry.command);
    await userEvent.click(screen.getByRole("button", { name: "Copy a message for your agent" }));
    expect(s.clipboard.writeText).toHaveBeenLastCalledWith(entry.agentMessage);
    await expect.element(screen.getByRole("status")).toHaveTextContent("Copied.");
  });

  it("no tile's panel says the technical words (the address and a terminal command are exempt)", async () => {
    const s = setup();
    const screen = await mount(s);
    const banned = /\b(MCP|OAuth|tokens?|endpoints?|servers?|JSON|transport)\b/i;
    for (const e of catalog(ORIGIN)) {
      const name = e.key === "other" ? "Another app" : e.name;
      await userEvent.click(screen.getByRole("button", { name, exact: true }));
      let text = screen.container.textContent ?? "";
      for (const exempt of [e.command ?? "", ADDRESS]) text = text.split(exempt).join(" ");
      expect(text, e.key).not.toMatch(banned);
    }
  });

  it("the agent message can be read and selected: its disclosure opens when the clipboard refuses it", async () => {
    const s = setup();
    const entry = catalog(ORIGIN).find((e) => e.key === "codex")!;
    const screen = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Codex", exact: true }));
    const details = screen.container.querySelector<HTMLDetailsElement>("details")!;
    expect(details.open).toBe(false);
    s.clipboard.writeText.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await userEvent.click(screen.getByRole("button", { name: "Copy a message for your agent" }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Couldn't copy. Select the text and copy it yourself.");
    await expect.element(screen.getByText(entry.agentMessage!, { exact: true })).toBeVisible();
    expect(details.open).toBe(true);
    // Another tile starts closed again; the disclosure also opens by hand.
    await userEvent.click(screen.getByRole("button", { name: "Cursor", exact: true }));
    await expect.element(screen.getByText("Show the message")).toBeVisible();
    expect(screen.container.querySelector<HTMLDetailsElement>("details")!.open).toBe(false);
    await userEvent.click(screen.getByText("Show the message"));
    await expect.element(screen.getByText(entry.agentMessage!, { exact: true })).toBeVisible();
  });

  it("Another app shows the address and the browser sign-in", async () => {
    const s = setup();
    const screen = await mount(s);
    await userEvent.click(screen.getByRole("button", { name: "Another app", exact: true }));
    await expect.element(screen.getByText(ADDRESS, { exact: true })).toBeVisible();
    await expect.element(screen.getByText("If it asks how to sign in, choose the browser sign-in.")).toBeVisible();
  });
});

describe("What assistants may see", () => {
  it("Money and the Journal are closed, each says in a line what it opens, and its switch runs the command", async () => {
    const { client, commands, commandsRun, clipboard } = setup();
    const screen = await render(AssistantsSection, { props: { sees: { money: false, journal: true }, commands, client, origin: ORIGIN, now: () => NOW, clipboard } });
    const list = screen.getByRole("list", { name: "What assistants may see" });
    const money = list.getByRole("switch", { name: "Money" });
    await expect.element(money).not.toBeChecked();
    await expect.element(money).toHaveAccessibleDescription("They see your accounts and everything you spend and earn, and can write it down for you.");
    const journal = list.getByRole("switch", { name: "Journal" });
    await expect.element(journal).toBeChecked();
    await userEvent.click(money);
    expect(commandsRun).toHaveBeenCalledWith("settings.assistantsSee", { page: "money", on: true });
    await userEvent.click(journal);
    expect(commandsRun).toHaveBeenLastCalledWith("settings.assistantsSee", { page: "journal", on: false });
  });

  it("needs no connection to the server", async () => {
    const offline = { ok: false, code: "offline" } as const;
    const { client, commands, clipboard } = setup({ client: { grants: vi.fn(async () => offline), actions: vi.fn(async () => offline) } });
    const screen = await render(AssistantsSection, { props: { sees: CLOSED, commands, client, origin: ORIGIN, now: () => NOW, clipboard } });
    await expect.element(screen.getByText("AI assistants need a connection.")).toBeVisible();
    await expect.element(screen.getByRole("switch", { name: "Money" })).toBeEnabled();
  });
});

describe("Connected", () => {
  it("lists each connection with what it may do, when it connected and was last used, and its Disconnect", async () => {
    const s = setup({ grants: [grant("g1"), grant("g2", { name: "Claude Code", known: "claude-code", native: true, write: false })] });
    const screen = await mount(s);
    await expect.element(screen.getByRole("heading", { name: "Connected" })).toBeVisible();
    const list = screen.getByRole("list", { name: "Connected assistants" });
    await expect.element(list.getByText("Claude", { exact: true }).first()).toBeVisible();
    await expect.element(list.getByText("Can view and change")).toBeVisible();
    await expect.element(list.getByText("Claude Code · on a computer").first()).toBeVisible();
    await expect.element(list.getByText("Can view", { exact: true })).toBeVisible();
    await expect.element(list.getByText("Connected 13 Dec · last used 2 minutes ago").first()).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Disconnect Claude", exact: true })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Disconnect Claude Code · on a computer" })).toBeVisible();
  });

  it("Disconnect runs assistants.disconnect with the connection, then reloads the list", async () => {
    const d = deferred<{ ok: true }>();
    const s = setup({ grants: [grant("g1")], commandsRun: () => d.promise });
    const screen = await mount(s);
    const button = screen.getByRole("button", { name: "Disconnect Claude", exact: true });
    await userEvent.click(button);
    expect(s.commandsRun).toHaveBeenCalledWith("assistants.disconnect", { grantId: "g1", name: "Claude" });
    // Disabled while it is in flight: a second click opens no second question.
    await expect.element(button).toBeDisabled();
    expect(s.client.grants).toHaveBeenCalledTimes(1);
    s.client.grants.mockResolvedValueOnce(ok([]));
    d.resolve({ ok: true });
    await expect.element(screen.getByText("No assistant connected yet.")).toBeVisible();
    expect(s.client.grants).toHaveBeenCalledTimes(2);
  });

  it("an empty list says 'No assistant connected yet.'", async () => {
    const s = setup();
    const screen = await mount(s);
    await expect.element(screen.getByText("No assistant connected yet.")).toBeVisible();
  });

  it("a list that cannot load shows its alert in place of the list", async () => {
    const s = setup({ client: { grants: vi.fn(async (): Promise<AssistantResult<Grant[]>> => ({ ok: false, code: "failed" })) } });
    const screen = await mount(s);
    await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText("failed"));
    expect(screen.container.textContent).not.toContain("No assistant connected yet.");
  });
});

describe("Recent changes", () => {
  it("lists the changes newest first with their assistant, time and a disclosure of what they touched", async () => {
    const s = setup({ actions: { actions: [action("a1", { summary: "Moved 30 tasks to tomorrow", titles: ["Buy milk", ""] }), action("a2", { client: "Cursor", known: "cursor", summary: "Created 3 tasks", undone: true })], next: "" } });
    const screen = await mount(s);
    await expect.element(screen.getByRole("heading", { name: "Recent changes" })).toBeVisible();
    const items = screen.getByRole("list", { name: "Recent changes" }).getByRole("listitem").elements().filter((li) => li.matches("[data-action]"));
    expect(items.map((li) => li.getAttribute("data-action"))).toEqual(["a1", "a2"]);
    await expect.element(screen.getByText("Moved 30 tasks to tomorrow").first()).toBeVisible();
    await expect.element(screen.getByText("Claude · 5 minutes ago")).toBeVisible();
    await userEvent.click(screen.getByText("What it changed"));
    await expect.element(screen.getByText("Buy milk")).toBeVisible();
    await expect.element(screen.getByText("Untitled")).toBeVisible();
    // An undone change reads "Undone", with no Undo.
    await expect.element(screen.getByText("Undone", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Undo/ }).elements()).toHaveLength(1);
    await expect.element(screen.getByRole("button", { name: "Undo Moved 30 tasks to tomorrow" })).toBeVisible();
  });

  it("shows 20 at a time and 'Show more' loads the next page", async () => {
    const s = setup({ actions: page20(1, "c2") });
    const screen = await mount(s);
    await expect.element(screen.getByText("Change a20").first()).toBeVisible();
    expect(s.client.actions).toHaveBeenCalledWith(); // the first page: no cursor
    s.client.actions.mockResolvedValueOnce(ok({ actions: [action("a21")], next: "" }));
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(s.client.actions).toHaveBeenLastCalledWith("c2");
    await expect.element(screen.getByText("Change a21").first()).toBeVisible();
    await expect.element(screen.getByText("Change a1", { exact: true }).first()).toBeVisible();
    expect(screen.getByRole("button", { name: "Show more" }).elements()).toHaveLength(0);
  });

  it("a page that cannot load says so under the list, and Show more tries again", async () => {
    const s = setup({ actions: page20(1, "c2") });
    const screen = await mount(s);
    await expect.element(screen.getByText("Change a20").first()).toBeVisible();
    s.client.actions.mockResolvedValueOnce({ ok: false, code: "bad_cursor" });
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText("bad_cursor"));
    await expect.element(screen.getByText("Change a1", { exact: true }).first()).toBeVisible();
    s.client.actions.mockResolvedValueOnce(ok({ actions: [action("a21")], next: "" }));
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await expect.element(screen.getByText("Change a21").first()).toBeVisible();
    expect(screen.getByRole("alert").elements()).toHaveLength(0);
  });

  it("what was deleted for good is listed without an Undo", async () => {
    const screen = await mount(setup({ actions: { actions: [action("a1", { tool: "delete_forever", summary: "Deleted 2 items for good", titles: ["Old plan"], final: true })], next: "" } }));
    await expect.element(screen.getByText("Deleted 2 items for good", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Undo/ }).elements()).toHaveLength(0);
  });

  it("Undo runs assistants.undo with the change, and the row reads 'Undone'", async () => {
    const d = deferred<{ ok: true }>();
    const s = setup({ actions: { actions: [action("a1", { summary: "Moved 30 tasks to tomorrow" })], next: "" }, commandsRun: () => d.promise });
    const screen = await mount(s);
    const button = screen.getByRole("button", { name: "Undo Moved 30 tasks to tomorrow" });
    await userEvent.click(button);
    expect(s.commandsRun).toHaveBeenCalledWith("assistants.undo", { actionId: "a1", summary: "Moved 30 tasks to tomorrow" });
    await expect.element(button).toBeDisabled();
    d.resolve({ ok: true });
    await expect.element(screen.getByText("Undone", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Undo/ }).elements()).toHaveLength(0);
  });

  it("an undo that failed (the command said why) leaves Undo to try again", async () => {
    const s = setup({ actions: { actions: [action("a1")], next: "" }, commandsRun: async () => ({ ok: false, error: "unavailable" }) });
    const screen = await mount(s);
    const button = screen.getByRole("button", { name: "Undo Change a1" });
    await userEvent.click(button);
    await expect.element(button).toBeEnabled();
    expect(screen.container.textContent).not.toContain("Undone");
  });

  it("no changes yet says so", async () => {
    const s = setup();
    const screen = await mount(s);
    await expect.element(screen.getByText("No changes in the last 30 days.")).toBeVisible();
  });

  it("a list that cannot load shows its alert", async () => {
    const s = setup({ client: { actions: vi.fn(async (): Promise<AssistantResult<ActionPage>> => ({ ok: false, code: "unauthenticated" })) } });
    const screen = await mount(s);
    await expect.element(screen.getByRole("alert")).toHaveTextContent(errorText("unauthenticated"));
  });
});

describe("offline", () => {
  it("says 'AI assistants need a connection.' in place of the lists, keeps Connect, and loads again when back online", async () => {
    const s = setup({ client: { grants: vi.fn(async (): Promise<AssistantResult<Grant[]>> => ({ ok: false, code: "offline" })) } });
    const screen = await mount(s);
    await expect.element(screen.getByRole("alert")).toHaveTextContent("AI assistants need a connection.");
    expect(screen.getByRole("alert").elements()).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Connected" }).elements()).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "Recent changes" }).elements()).toHaveLength(0);
    await expect.element(screen.getByRole("button", { name: "Claude", exact: true })).toBeVisible();
    s.client.grants.mockResolvedValueOnce(ok([grant("g1")]));
    window.dispatchEvent(new Event("online"));
    await expect.element(screen.getByRole("button", { name: "Disconnect Claude", exact: true })).toBeVisible();
    expect(screen.getByRole("alert").elements()).toHaveLength(0);
  });
});

describe("the default client", () => {
  it("talks to the server over fetch", async () => {
    const f = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/grants") ? [] : { actions: [], next: "" }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const screen = await render(AssistantsSection, { props: { sees: CLOSED, commands: setup().commands } });
    await expect.poll(() => f.mock.calls.length).toBe(2);
    expect(f.mock.calls.map((c) => c[0]).sort()).toEqual(["/api/assistants/actions", "/api/assistants/grants"]);
    await expect.element(screen.getByText("No assistant connected yet.")).toBeVisible();
    await screen.unmount();
  });

  it("on Chill one line stands in the place of the connect panel, and says that a connection is paused (ADR 0110)", async () => {
    const s = setup({ grants: [grant("g1")], chill: true });
    await mount(s);
    await expect.element(page.getByText("AI assistants are in the full version.", { exact: false })).toBeVisible();
    await expect.element(page.getByText("What you connected is paused, not deleted.", { exact: false })).toBeVisible();
  });
});
