import { describe, expect, it } from "vitest";
import { catalog, type AssistantKey } from "./catalog";
import { MARKS } from "./marks";

// The assistants' catalogue (AI assistants spec §1.1, §6): one data module for Settings and the /ai page.

const ORIGIN = "https://todopia.app";
const ADDRESS = `${ORIGIN}/mcp`;
const KEYS: AssistantKey[] = ["claude", "chatgpt", "gemini", "claude-code", "codex", "gemini-cli", "antigravity", "cursor", "vscode", "other"];
const AGENTS: AssistantKey[] = ["claude-code", "codex", "gemini-cli", "antigravity", "cursor", "vscode"];
const BANNED = /\b(MCP|OAuth|tokens?|endpoints?|servers?|JSON|transport)\b/i;
/** The address URL itself is exempt from the copy rule. */
const prose = (s: string) => s.split(ADDRESS).join("<address>");

describe("catalog", () => {
  const all = catalog(ORIGIN);
  const by = (k: AssistantKey) => all.find((e) => e.key === k)!;

  it("has every key exactly once, in the order of the tiles", () => {
    expect(all.map((e) => e.key)).toEqual(KEYS);
  });

  it("has a mark for every key", () => {
    for (const k of KEYS) expect(MARKS[k], k).toBeTruthy();
  });

  it("kinds: the coding agents are agents, the rest chats", () => {
    for (const e of all) expect(e.kind, e.key).toBe(AGENTS.includes(e.key) ? "agent" : "chat");
  });

  it("two or three short steps, free of the technical words", () => {
    for (const e of all) {
      expect(e.steps.length, e.key).toBeGreaterThanOrEqual(2);
      expect(e.steps.length, e.key).toBeLessThanOrEqual(3);
      for (const s of e.steps) {
        expect(prose(s), `${e.key}: ${s}`).not.toMatch(BANNED);
        expect(prose(s).length, e.key).toBeLessThan(200);
      }
      expect(prose(e.name)).not.toMatch(BANNED);
      if (e.agentMessage !== undefined) expect(prose(e.agentMessage), `${e.key} message`).not.toMatch(BANNED);
    }
  });

  it("the address appears in every entry without a one-click link, in its steps or its command", () => {
    for (const e of all.filter((x) => x.oneClick === undefined)) {
      expect([...e.steps, e.command ?? ""].join("\n"), e.key).toContain(ADDRESS);
    }
  });

  it("Cursor and VS Code have their install links built from the address; Claude and ChatGPT have none yet", () => {
    const cursorHref = by("cursor").oneClick!.href;
    expect(cursorHref.startsWith("cursor://anysphere.cursor-deeplink/mcp/install?")).toBe(true);
    const q = new URLSearchParams(cursorHref.slice(cursorHref.indexOf("?") + 1));
    expect(q.get("name")).toBe("todopia");
    expect(JSON.parse(atob(q.get("config")!))).toEqual({ url: ADDRESS });
    const vs = by("vscode").oneClick!.href;
    expect(vs.startsWith("vscode:mcp/install?")).toBe(true);
    expect(JSON.parse(decodeURIComponent(vs.slice("vscode:mcp/install?".length)))).toEqual({ name: "todopia", type: "http", url: ADDRESS });
    expect(by("claude").oneClick).toBeUndefined();
    expect(by("chatgpt").oneClick).toBeUndefined();
    for (const e of all) if (e.oneClick) expect(e.oneClick.label, e.key).toMatch(/^Add to /);
  });

  it("coding agents carry a message that names the address, asks for the browser sign-in and for today's plan", () => {
    for (const k of AGENTS) {
      const m = by(k).agentMessage;
      expect(m, k).toContain(ADDRESS);
      expect(m, k).toMatch(/today/i);
      expect(m, k).toMatch(/sign/i);
    }
  });

  it("a command, where there is one, is a terminal command with the address", () => {
    expect(by("claude-code").command).toBe(`claude mcp add --transport http todopia ${ADDRESS}\nclaude mcp login todopia`);
    expect(by("codex").command).toBe(`codex mcp add todopia --url ${ADDRESS}\ncodex mcp login todopia`);
    expect(by("gemini-cli").command).toBe(`gemini mcp add --transport http todopia ${ADDRESS}`);
    for (const e of all) if (e.command !== undefined) expect(e.command, e.key).toContain(ADDRESS);
  });

  it("VS Code's sign-in step says who asks and what to do, in full", () => {
    expect(by("vscode").steps).toEqual([
      "Press Add to VS Code and choose Install in the panel that opens.",
      "When VS Code asks to start todopia or to sign in, agree. Then sign in to todopia in the browser and press Allow.",
    ]);
  });

  it("the origin decides the address (a self-host)", () => {
    const e = catalog("https://plan.example.org").find((x) => x.key === "claude")!;
    expect(e.steps.join(" ")).toContain("https://plan.example.org/mcp");
  });
});
