import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import type { Commands } from "../../commands";
import PasswordSection from "./PasswordSection.svelte";

const said = async (linked: ("google" | "github")[], codeOnly = false) => {
  const { container } = await render(PasswordSection, { commands: {} as Commands, hasPassword: false, linked, codeOnly });
  return container.textContent?.trim();
};

describe("an account without a password", () => {
  it("names the ways in it has", async () => {
    expect(await said(["google", "github"])).toMatch(/^You sign in with Google .*GitHub\. To add a password/);
  });
  it("made by a code, it names no way in that is not there (ADR 0111)", async () => {
    expect(await said([])).toBe("To add a password, sign out and use “Forgot password” on the sign-in screen.");
    expect(await said([], true)).toBe("We’ll email you a code. No password needed.");
  });
});
