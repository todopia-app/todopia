import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { errorText, type AssistantResult, type AssistantsClient, type ClientInfo, type ConsentRequest, type Decision, type Sees } from "../../assistants";
import ConsentPage from "./ConsentPage.svelte";

// The consent page (AI assistants spec §1.2): who asks (a known assistant's name and host, an unknown one's own name with
// its host and a caution line, an app on this computer), what it will see, Money and Journal (two checkboxes, ADR 0103), the write switch (on), Allow and Cancel,
// the answer's redirect assigned, "Done — go back to …"; an expired request says so. A fake client and a fake
// `assign`: the page awaits the server for the request and the answer, nothing else. Roles, names and copy, never geometry.

const REQUEST = "0193f5a2-7c1d-4b3e-9f00-1a2b3c4d5e6f";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback?code=tpc_x&iss=https%3A%2F%2Ftodopia.app&state=s";
const ok = <T,>(value: T): AssistantResult<T> => ({ ok: true, value });

const CLAUDE: ClientInfo = { name: "Claude", host: "claude.ai", known: "claude", native: false, selfDeclared: false };
const STRANGER: ClientInfo = { name: "Planner Bot", host: "example.com", native: false, selfDeclared: true };
const CLAUDE_CODE: ClientInfo = { name: "Claude Code", host: "", known: "claude-code", native: true, selfDeclared: false };
const LOCAL_TOOL: ClientInfo = { name: "my-script", host: "", native: true, selfDeclared: true };

const SEES = "View tasks, lists, tags, goals & calendar";
const SWITCH = "Create and edit tasks";
const CAUTION = "Only allow apps you trust.";
const EXPIRED = "This request has expired. Start again from your assistant.";

/** How a first assistant is offered Money and Journal: both ticked. */
const FIRST = { money: true, journal: true, shared: false };

function setup(o: { client?: ClientInfo; scopes?: string[]; sees?: Sees & { shared: boolean }; request?: AssistantsClient["request"]; decide?: AssistantsClient["decide"] } = {}) {
  const request = vi.fn(o.request ?? (async () => ok<ConsentRequest>({ client: o.client ?? CLAUDE, scopes: o.scopes ?? ["tasks:read", "tasks:write"], sees: o.sees ?? FIRST })));
  const decide = vi.fn(o.decide ?? (async (_id: string, _d: Decision) => ok({ redirect: REDIRECT })));
  const client = { request, decide } as unknown as AssistantsClient;
  const assign = vi.fn((_url: string) => {});
  const onclose = vi.fn();
  const view = render(ConsentPage, { request: REQUEST, client, assign, onclose });
  return { request, decide, assign, onclose, view };
}

const heading = (name: string) => page.getByRole("heading", { name: `Connect ${name} to todopia` });
/** Focus is inside the consent dialog, where its own `Esc` and `Tab` handling sees the keys. */
const focusInDialog = () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false;
const allow = () => page.getByRole("button", { name: "Allow", exact: true });
const cancel = () => page.getByRole("button", { name: "Cancel", exact: true });

describe("ConsentPage", () => {
  it("names a known assistant by its name and host, says what it will see, and offers the write switch on", async () => {
    const { request } = setup();
    await expect.element(page.getByRole("dialog", { name: "Connect Claude to todopia" })).toBeVisible();
    expect(request).toHaveBeenCalledWith(REQUEST);
    await expect.element(heading("Claude")).toBeVisible();
    await expect.element(page.getByText("claude.ai", { exact: true })).toBeVisible();
    await expect.element(page.getByText(SEES)).toBeVisible();
    await expect.element(page.getByRole("switch", { name: SWITCH })).toBeChecked();
    await expect.element(allow()).toBeEnabled();
    await expect.element(cancel()).toBeEnabled();
    expect(page.getByText(CAUTION).elements()).toHaveLength(0);
  });

  it("an unknown app shows its own name, an app at its host, and the caution line", async () => {
    setup({ client: STRANGER });
    await expect.element(heading("Planner Bot")).toBeVisible();
    await expect.element(page.getByText("An app at example.com", { exact: true })).toBeVisible();
    await expect.element(page.getByText(CAUTION)).toBeVisible();
  });

  it("an app on this computer says so: no host, and the caution line only when it is not a known assistant", async () => {
    setup({ client: CLAUDE_CODE });
    await expect.element(heading("Claude Code")).toBeVisible();
    await expect.element(page.getByText("An app on this computer", { exact: true })).toBeVisible();
    expect(page.getByText(CAUTION).elements()).toHaveLength(0);
  });

  it("an unknown app on this computer gets the caution line too", async () => {
    setup({ client: LOCAL_TOOL });
    await expect.element(heading("my-script")).toBeVisible();
    await expect.element(page.getByText("An app on this computer", { exact: true })).toBeVisible();
    await expect.element(page.getByText(CAUTION)).toBeVisible();
  });

  it("Allow sends the switch and the browser's time zone, then sends the browser back and says so", async () => {
    const { decide, assign } = setup();
    await allow().click();
    expect(decide).toHaveBeenCalledWith(REQUEST, { allow: true, write: true, sees: { money: true, journal: true }, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    await expect.element(page.getByText("Done — go back to Claude.")).toBeVisible();
    expect(assign).toHaveBeenCalledWith(REDIRECT);
    expect(allow().elements()).toHaveLength(0);
  });

  it("the switch turned off allows viewing only", async () => {
    const { decide } = setup();
    await page.getByRole("switch", { name: SWITCH }).click();
    await expect.element(page.getByRole("switch", { name: SWITCH })).not.toBeChecked();
    await allow().click();
    expect(decide).toHaveBeenCalledWith(REQUEST, expect.objectContaining({ allow: true, write: false }));
  });

  const tick = (name: string) => page.getByRole("checkbox", { name, exact: true });
  const SHARED = "Money and Journal are the same for every assistant you connect.";

  it("Money and Journal are ticked for a first assistant, and Allow sends what is ticked", async () => {
    const { decide } = setup();
    await expect.element(tick("Money")).toBeChecked();
    await expect.element(tick("Journal")).toBeChecked();
    await expect.element(tick("Money")).toHaveAccessibleDescription("Your accounts and everything you spend and earn");
    expect(page.getByText(SHARED).elements()).toHaveLength(0);
    await page.getByText("Money", { exact: true }).click(); // its words are its label
    await expect.element(tick("Money")).not.toBeChecked();
    await allow().click();
    expect(decide).toHaveBeenCalledWith(REQUEST, expect.objectContaining({ allow: true, sees: { money: false, journal: true } }));
  });

  it("the two are reached and unticked from the keyboard", async () => {
    const { decide } = setup();
    await expect.element(tick("Money")).toBeVisible();
    (tick("Money").element() as HTMLElement).focus();
    await userEvent.keyboard(" {Tab}");
    await expect.element(tick("Journal")).toHaveFocus();
    await userEvent.keyboard(" ");
    await allow().click();
    expect(decide).toHaveBeenCalledWith(REQUEST, expect.objectContaining({ sees: { money: false, journal: false } }));
  });

  it("with an assistant connected already they start as they are, and the page says they are for every one", async () => {
    const { decide } = setup({ sees: { money: false, journal: true, shared: true } });
    await expect.element(page.getByText(SHARED)).toBeVisible();
    await expect.element(tick("Money")).not.toBeChecked();
    await expect.element(tick("Journal")).toBeChecked();
    await allow().click();
    expect(decide).toHaveBeenCalledWith(REQUEST, expect.objectContaining({ sees: { money: false, journal: true } }));
  });

  it("a request that asks only to read offers no switch and allows viewing only", async () => {
    const { decide } = setup({ scopes: ["tasks:read"] });
    await expect.element(heading("Claude")).toBeVisible();
    await expect.element(page.getByText(SEES)).toBeVisible();
    expect(page.getByRole("switch").elements()).toHaveLength(0);
    expect(page.getByText(SWITCH).elements()).toHaveLength(0);
    await allow().click();
    expect(decide).toHaveBeenCalledWith(REQUEST, expect.objectContaining({ allow: true, write: false }));
  });

  it("after Done, focus is on its line in the dialog and Esc still closes it", async () => {
    const { onclose } = setup();
    await allow().click();
    await expect.element(page.getByText("Done — go back to Claude.")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("after a failed answer, focus is on the alert in the dialog and Esc still closes it", async () => {
    const { onclose } = setup({ decide: async () => ({ ok: false, code: "offline" }) });
    await allow().click();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("after an answer that came too late, focus is on the expired line and Esc still closes it", async () => {
    const { onclose } = setup({ decide: async () => ({ ok: false, code: "expired" }) });
    await allow().click();
    await expect.element(page.getByText(EXPIRED)).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("while the answer is in flight, focus stays in the dialog", async () => {
    let answer!: (r: AssistantResult<{ redirect: string }>) => void;
    const { onclose } = setup({ decide: () => new Promise((r) => (answer = r)) });
    await allow().click();
    await expect.element(allow()).toBeDisabled();
    await expect.poll(focusInDialog).toBe(true);
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
    answer(ok({ redirect: REDIRECT }));
  });

  it("Cancel answers no and sends the browser back too", async () => {
    const denied = "https://claude.ai/api/mcp/auth_callback?error=access_denied&iss=x&state=s";
    const { decide, assign } = setup({ decide: async () => ok({ redirect: denied }) });
    await cancel().click();
    expect(decide).toHaveBeenCalledWith(REQUEST, expect.objectContaining({ allow: false }));
    await expect.element(page.getByText("Done — go back to Claude.")).toBeVisible();
    expect(assign).toHaveBeenCalledWith(denied);
  });

  it("while the answer is in flight both buttons wait; a failed answer says why and offers them again", async () => {
    let answer!: (r: AssistantResult<{ redirect: string }>) => void;
    const { assign } = setup({ decide: () => new Promise((r) => (answer = r)) });
    await allow().click();
    await expect.element(allow()).toBeDisabled();
    await expect.element(cancel()).toBeDisabled();
    answer({ ok: false, code: "offline" });
    await expect.element(page.getByRole("alert")).toHaveTextContent(errorText("offline"));
    await expect.element(allow()).toBeEnabled();
    expect(assign).not.toHaveBeenCalled();
  });

  it.each(["not_found", "expired"] as const)("a request the server no longer has (%s) has expired", async (code) => {
    const { decide } = setup({ request: async () => ({ ok: false, code }) });
    await expect.element(page.getByText(EXPIRED)).toBeVisible();
    expect(allow().elements()).toHaveLength(0);
    expect(decide).not.toHaveBeenCalled();
  });

  it("an answer that comes too late says the request has expired", async () => {
    const { assign } = setup({ decide: async () => ({ ok: false, code: "expired" }) });
    await allow().click();
    await expect.element(page.getByText(EXPIRED)).toBeVisible();
    expect(allow().elements()).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
  });

  it("a request that could not load says why, and Try again asks again; focus stays in the dialog and Esc closes it", async () => {
    let calls = 0;
    const { onclose } = setup({ request: async () => (++calls === 1 ? { ok: false, code: "offline" } : ok({ client: CLAUDE, scopes: ["tasks:read", "tasks:write"], sees: FIRST })) });
    await expect.element(page.getByRole("alert")).toHaveTextContent(errorText("offline"));
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.element(heading("Claude")).toHaveFocus();
    expect(calls).toBe(2);
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
  });

  it("a second failure to load keeps focus on its alert", async () => {
    setup({ request: async () => ({ ok: false, code: "offline" }) });
    await expect.element(page.getByRole("alert")).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.element(page.getByRole("alert")).toHaveFocus();
    expect(focusInDialog()).toBe(true);
  });

  it("Esc closes it without an answer", async () => {
    const { decide, onclose } = setup();
    await expect.element(heading("Claude")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(onclose).toHaveBeenCalledOnce();
    expect(decide).not.toHaveBeenCalled();
  });
});
