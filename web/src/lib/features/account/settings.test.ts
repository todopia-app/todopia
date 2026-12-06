import { describe, expect, it } from "vitest";
import { joinNames, providerRows, settle, toResult } from "./settings";

describe("providerRows", () => {
  it("lists the enabled providers with their linked state", () => {
    expect(providerRows(["google", "github"], ["github"])).toEqual([
      { provider: "google", name: "Google", linked: false },
      { provider: "github", name: "GitHub", linked: true },
    ]);
  });

  it("keeps a linked provider the server no longer enables, after the enabled ones", () => {
    expect(providerRows(["github"], ["linkedin", "github"])).toEqual([
      { provider: "github", name: "GitHub", linked: true },
      { provider: "linkedin", name: "LinkedIn", linked: true },
    ]);
  });

  it("is empty when nothing is enabled or linked", () => {
    expect(providerRows([], [])).toEqual([]);
  });
});

describe("joinNames", () => {
  it("joins one, two and three names", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["Google"])).toBe("Google");
    expect(joinNames(["Google", "GitHub"])).toBe("Google and GitHub");
    expect(joinNames(["Google", "GitHub", "LinkedIn"])).toBe("Google, GitHub and LinkedIn");
  });
});

describe("settle and toResult", () => {
  it("settle: a run without an effect promise is a success", async () => {
    expect(await settle("ran")).toEqual({ ok: true });
    expect(await settle(Promise.resolve({ ok: false, error: "invalid_code" }))).toEqual({
      ok: false,
      error: "invalid_code",
    });
  });

  it("toResult carries the code and retryAfter", () => {
    expect(toResult({ ok: true })).toEqual({ ok: true, value: undefined });
    expect(toResult({ ok: false, error: "rate_limited", retryAfter: 9 })).toEqual({
      ok: false,
      error: { code: "rate_limited", retryAfter: 9 },
    });
    expect(toResult({ ok: false, error: "invalid_code" })).toEqual({ ok: false, error: { code: "invalid_code" } });
  });
});
