import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageFor } from "../lib/commands";
import { createNotices, linkResult } from "./notices.svelte";

describe("createNotices", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const make = () => createNotices({ setTimeout, clearTimeout });

  it("an info notice is gone after 5 s, an error after 8 s", () => {
    const n = make();
    n.push({ message: "Saved" });
    n.push({ message: "Failed", tone: "error" });
    expect(n.list.map((t) => [t.message, t.tone])).toEqual([
      ["Saved", "info"],
      ["Failed", "error"],
    ]);
    vi.advanceTimersByTime(4_999);
    expect(n.list).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(n.list.map((t) => t.message)).toEqual(["Failed"]);
    vi.advanceTimersByTime(2_999);
    expect(n.list).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(n.list).toEqual([]);
  });

  it("a notice may set its own lifetime (the installed app's icon hint, ADR 0079)", () => {
    const n = make();
    n.push({ message: "Read me", ms: 12_000 });
    vi.advanceTimersByTime(11_999);
    expect(n.list).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(n.list).toHaveLength(0);
  });

  it("shows at most three: a fourth push drops the oldest (and its timer)", () => {
    const n = make();
    const first = n.push({ message: "1" });
    n.push({ message: "2" });
    n.push({ message: "3" });
    n.push({ message: "4" });
    expect(n.list.map((t) => t.message)).toEqual(["2", "3", "4"]);
    expect(n.list.some((t) => t.id === first)).toBe(false);
    expect(vi.getTimerCount()).toBe(3);
  });

  it("dismiss removes one notice and clears its timer", () => {
    const n = make();
    const a = n.push({ message: "a" });
    n.push({ message: "b" });
    n.dismiss(a);
    expect(n.list.map((t) => t.message)).toEqual(["b"]);
    expect(vi.getTimerCount()).toBe(1);
    n.dismiss(a); // already gone: nothing happens
    expect(n.list).toHaveLength(1);
  });

  it("dismissActions removes only the notices with an action", () => {
    const n = make();
    n.push({ message: "Task deleted", action: { label: "Undo", command: "app.undo" } });
    n.push({ message: "Password changed." });
    n.push({ message: "Nope", tone: "error" });
    n.dismissActions();
    expect(n.list.map((t) => t.message)).toEqual(["Password changed.", "Nope"]);
  });

  it("dispose clears every pending timer", () => {
    const n = make();
    n.push({ message: "a" });
    n.push({ message: "b", tone: "error" });
    expect(vi.getTimerCount()).toBe(2);
    n.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the action label and command for the toast", () => {
    const n = make();
    n.push({ message: "Task deleted", action: { label: "Undo", command: "app.undo" } });
    expect(n.list[0]).toMatchObject({ actionLabel: "Undo", action: { label: "Undo", command: "app.undo" } });
  });
});

describe("linkResult", () => {
  it("?linked=<provider> → an info notice with the provider name, and a refresh", () => {
    expect(linkResult("?linked=github")).toEqual({ notice: { message: "GitHub linked" }, refresh: true });
    expect(linkResult("?linked=google")).toEqual({ notice: { message: "Google linked" }, refresh: true });
  });

  it("?error=<oauth code> → an error notice with messageFor(code)", () => {
    expect(linkResult("?error=oauth_identity_taken")).toEqual({
      notice: { tone: "error", message: messageFor("oauth_identity_taken") },
      refresh: false,
    });
  });

  it("ignores unknown providers and codes, and an empty query", () => {
    expect(linkResult("?linked=myspace")).toBeUndefined();
    expect(linkResult("?error=boom")).toBeUndefined();
    expect(linkResult("")).toBeUndefined();
  });
});
