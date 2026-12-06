import { afterEach, describe, expect, it, vi } from "vitest";
import { ListKind, Plan } from "../../core/pb/todopia/sync/v1/entities_pb";
import { createCommands } from "../runner.svelte";
import { createRegistry } from "../registry";
import { commandDefs } from ".";
import type { CommandContext } from "../types";
import { fakeAccess, fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { list } from "../../../../test/sync-fixtures";

// billing.manage's new tab (billing UI polish): opened within the click, before any await (a popup blocker allows
// nothing later), handed to the step; closed when the step's chunk cannot load (the step closes it when the portal fails,
// `billing-step.test.ts`).

const chunk = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../billing-chunk", () => ({ loadBilling: chunk.load }));

function setup() {
  const engine = fakeEngine({ lists: [list("inbox", { kind: ListKind.INBOX })] });
  const ctx = fakeContext(engine, {
    inboxId: () => "inbox",
    account: { account: { userId: "u1" }, engine } as unknown as CommandContext["account"],
    access: fakeAccess({ plan: Plan.PRO_MONTHLY, billing: true }),
  });
  return { ctx, cmds: createCommands(ctx, createRegistry(commandDefs), { apple: false }) };
}

const fakeTab = () => ({ close: vi.fn(), closed: false }) as unknown as Window & { close: ReturnType<typeof vi.fn> };

afterEach(() => {
  vi.unstubAllGlobals();
  chunk.load.mockReset();
});

describe("billing.manage", () => {
  it("opens the tab within the click and hands it to the step", async () => {
    const tab = fakeTab();
    const open = vi.fn(() => tab);
    vi.stubGlobal("open", open);
    const manage = vi.fn(async () => ({ ok: true }));
    chunk.load.mockResolvedValue({ manage });
    const { cmds } = setup();
    cmds.run("billing.manage");
    expect(open).toHaveBeenCalledWith("", "_blank"); // synchronously, in the click
    await vi.waitFor(() => expect(manage).toHaveBeenCalledWith(expect.anything(), tab));
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("closes the tab when the step's chunk cannot load", async () => {
    const tab = fakeTab();
    vi.stubGlobal("open", vi.fn(() => tab));
    chunk.load.mockRejectedValue(new TypeError("Failed to fetch dynamically imported module"));
    setup().cmds.run("billing.manage");
    await vi.waitFor(() => expect(tab.close).toHaveBeenCalled());
  });
});
