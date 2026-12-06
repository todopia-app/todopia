import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import type { Commands } from "../../commands";
import { accessOf } from "../../sync";

// The paywall's chunk cannot load (offline before it was fetched): the host names the failure for the shell to show.
const gate = vi.hoisted(() => {
  const failed = Promise.reject(new Error("offline"));
  failed.catch(() => {}); // observed by the host's load, not unhandled
  return { failed };
});
vi.mock("./index", () => gate.failed);

import PaywallHost from "./PaywallHost.svelte";

describe("PaywallHost", () => {
  it("names the failure when the paywall's chunk cannot load", async () => {
    const onfail = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await render(PaywallHost, {
      props: { commands: { run: vi.fn() } as unknown as Commands, access: { current: accessOf(undefined, 0) }, dark: false, onclose: () => {}, onfail },
    });
    await vi.waitFor(() => expect(onfail).toHaveBeenCalledWith("Couldn't open the plans. Check your connection and try again."));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
