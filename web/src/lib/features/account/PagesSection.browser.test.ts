import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LifePages } from "../../core/pb/todopia/sync/v1/entities_pb";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../../commands";
import { lifePreferences } from "../../life/preferences";
import { installation } from "../../ui/install.svelte";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { settings } from "../../../../test/sync-fixtures";
import PagesSection from "./PagesSection.svelte";

// Settings → Pages (ADR 0097): the side menu, what Today says and shows, and the app on this device (ADR 0079).

async function setup(o: { row?: boolean } = {}) {
  const engine = fakeEngine({ reactive: true, settings: o.row === false ? [] : [settings("s1", "u1")] });
  const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
  const commands = createCommands(fakeContext(engine, { account }), createRegistry(commandDefs));
  const screen = await render(PagesSection, { props: { commands, engine, userId: "u1" } });
  return { engine, commands, screen };
}
const menu = page.getByRole("switch", { name: /^Side menu/ });
const sky = page.getByRole("radiogroup", { name: "Today's sky" });
const own = sky.getByRole("radio", { name: "My own hour" });
const name = page.getByRole("textbox", { name: "Your name" });
const currency = page.getByRole("combobox", { name: "Currency" });

beforeEach(() => page.viewport(900, 800));
afterEach(() => void vi.restoreAllMocks());

describe("PagesSection", () => {
  it("hides the side menu on every device, and shows it again", async () => {
    const { engine } = await setup();
    // Never touched, it is there, on every site (ADR 0111).
    await expect.element(menu).toBeChecked();
    await menu.click();
    expect(engine.settings.get("s1")!.lifePages).toBe(LifePages.OFF);
    await expect.element(menu).not.toBeChecked();
    await menu.click();
    expect(engine.settings.get("s1")!.lifePages).toBe(LifePages.ON);
  });

  it("waits for the settings before the side menu can be changed", async () => {
    await setup({ row: false });
    await expect.element(menu).toBeDisabled();
    await expect.element(name).toBeEnabled();
  });

  it("writes the name, the sky and the currency where the pages read them", async () => {
    const { engine } = await setup();
    await name.fill("  Aria ");
    await userEvent.keyboard("{Tab}");
    await expect.element(name).toHaveValue("Aria");
    await expect.element(sky.getByRole("radio", { name: "As outside" })).toBeChecked();
    await own.click();
    await currency.selectOptions("PLN");
    expect(lifePreferences(engine)).toEqual({ name: "Aria", currency: "PLN", livingSky: false });
    await expect.element(own).toBeChecked();
    await expect.element(currency).toHaveValue("PLN");
  });

  it("follows what another device changes", async () => {
    const { engine, commands } = await setup();
    commands.run("life.setName", { name: "Noor" });
    await expect.element(name).toHaveValue("Noor");
    expect(engine.lifeRecords.size).toBe(1);
  });

  describe("the app on this device", () => {
    const install = page.getByRole("button", { name: "Install" });

    it("is installed with the browser's own question where there is one", async () => {
      vi.spyOn(installation, "way", "get").mockReturnValue("prompt");
      const ask = vi.spyOn(installation, "ask").mockResolvedValue();
      await setup();
      await install.click();
      expect(ask).toHaveBeenCalledOnce();
    });

    it.each([["share", /Tap the share button of Safari/], ["menu", /Open the browser’s menu/], ["browser", /the app you came from cannot install it/]] as const)("by %s: tells the steps", async (way, said) => {
      vi.spyOn(installation, "way", "get").mockReturnValue(way);
      await setup();
      await expect.element(page.getByText(said)).toBeVisible();
      await expect.element(install).not.toBeInTheDocument();
    });

    it("is not offered where it is installed already", async () => {
      vi.spyOn(installation, "way", "get").mockReturnValue(null);
      await setup();
      await expect.element(menu).toBeVisible();
      await expect.element(page.getByText("Install the app")).not.toBeInTheDocument();
    });
  });
});

describe("the browser's offer to install", () => {
  it("is kept for the settings, asked once, and gone when the app is there", async () => {
    installation.watch();
    expect(installation.way).toBeNull();
    const prompt = vi.fn(async () => {});
    const offer = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt });
    dispatchEvent(offer);
    expect(offer.defaultPrevented).toBe(true);
    expect(installation.way).toBe("prompt");
    await installation.ask();
    expect(prompt).toHaveBeenCalledOnce();
    expect(installation.way).toBeNull();
    dispatchEvent(Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt }));
    dispatchEvent(new Event("appinstalled"));
    expect(installation.way).toBeNull();
  });
});
