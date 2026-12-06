import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../ui/tokens.css";
import { commandDefs, createCommands, createRegistry, type CommandContext } from "../../commands";
import { WeatherMode } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { PlaceHit, WeatherClient, WeatherResult } from "../../weather/client";
import { fakeContext, fakeEngine } from "../../../../test/commands-fixtures";
import { settings } from "../../../../test/sync-fixtures";
import WeatherSection from "./WeatherSection.svelte";

// The Weather section of the settings screen (weather spec §6): the look, the place (search / my location), the
// unit and the attribution. Every write is a command; the lookups are a fake client's.

const OSLO: PlaceHit = { name: "Oslo", region: "Oslo", country: "Norway", lat: 59.91, lon: 10.75 };

function fakeClient(o: { places?: PlaceHit[]; near?: WeatherResult<PlaceHit | null> } = {}) {
  const places = vi.fn<WeatherClient["places"]>(async () => ({ ok: true, value: o.places ?? [OSLO] }));
  const near = vi.fn<WeatherClient["near"]>(async () => o.near ?? { ok: true, value: null });
  const client = { forecast: vi.fn(), places, near } as unknown as WeatherClient;
  return { client, places, near };
}

async function setup(o: { row?: Parameters<typeof settings>[2]; client?: ReturnType<typeof fakeClient> } = {}) {
  const engine = fakeEngine({ reactive: true, settings: [settings("s1", "u1", o.row ?? {})] });
  const account = { account: { userId: "u1" } } as unknown as CommandContext["account"];
  const commands = createCommands(fakeContext(engine, { account }), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const c = o.client ?? fakeClient();
  const screen = await render(WeatherSection, { props: { commands, engine, userId: "u1", client: c.client } });
  return { engine, run, screen, c };
}

function geolocation(impl: (ok: PositionCallback, err: PositionErrorCallback) => void) {
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: impl } });
}

beforeEach(async () => {
  await page.viewport(900, 800);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("WeatherSection", () => {
  it("choosing By day with no place focuses the place field", async () => {
    const s = await setup();
    await userEvent.click(s.screen.getByRole("radio", { name: "By day" }));
    expect(s.engine.settings.get("s1")!.weather).toBe(WeatherMode.DAY);
    await expect.element(s.screen.getByRole("textbox", { name: "Search for a place" })).toHaveFocus();
  });

  it("arriving with weather on and no place focuses the field", async () => {
    const s = await setup({ row: { weather: WeatherMode.DAY } });
    await expect.element(s.screen.getByRole("textbox", { name: "Search for a place" })).toHaveFocus();
  });

  it("typing shows hits; choosing one writes the place once", async () => {
    const s = await setup();
    await userEvent.type(s.screen.getByRole("textbox", { name: "Search for a place" }), "osl");
    await userEvent.click(s.screen.getByRole("button", { name: "Oslo, Oslo, Norway" }));
    const places = s.run.mock.calls.filter((c) => c[0] === "settings.weatherPlace");
    expect(places).toEqual([["settings.weatherPlace", { place: { name: "Oslo, Norway", lat: 59.91, lon: 10.75 } }]]);
    const row = s.engine.settings.get("s1")!;
    expect([row.weatherPlace, row.weatherLat, row.weatherLon]).toEqual(["Oslo, Norway", 59.91, 10.75]);
    await expect.element(s.screen.getByRole("button", { name: "Change" })).toBeVisible();
  });

  it("only the latest search is shown: a typed query debounces into one request", async () => {
    const s = await setup();
    await userEvent.type(s.screen.getByRole("textbox", { name: "Search for a place" }), "osl");
    await expect.element(s.screen.getByRole("button", { name: "Oslo, Oslo, Norway" })).toBeVisible();
    expect(s.c.places).toHaveBeenCalledTimes(1);
    expect(s.c.places.mock.calls[0]![0]).toBe("osl");
  });

  it("Use my location names the place by the nearest city, or Current location", async () => {
    geolocation((ok) => ok({ coords: { latitude: 59.9123, longitude: 10.7456 } } as GeolocationPosition));
    const none = await setup();
    await userEvent.click(none.screen.getByRole("button", { name: "Use my location" }));
    await vi.waitFor(() => expect(none.engine.settings.get("s1")!.weatherPlace).toBe("Current location"));
    expect(none.c.near).toHaveBeenCalledWith(59.91, 10.75);
    await none.screen.unmount();

    const named = await setup({ client: fakeClient({ near: { ok: true, value: OSLO } }) });
    await userEvent.click(named.screen.getByRole("button", { name: "Use my location" }));
    await vi.waitFor(() => expect(named.engine.settings.get("s1")!.weatherPlace).toBe("Oslo, Norway"));
  });

  it("a denied location shows the note and writes nothing", async () => {
    geolocation((_ok, err) => err({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError));
    const s = await setup();
    await userEvent.click(s.screen.getByRole("button", { name: "Use my location" }));
    await expect.element(s.screen.getByText("Location access was denied.")).toBeVisible();
    expect(s.run.mock.calls.filter((c) => c[0] === "settings.weatherPlace")).toEqual([]);
    expect(s.engine.settings.get("s1")!.weatherPlace).toBe("");
  });

  it("an unavailable server shows an inline note", async () => {
    const s = await setup({ client: fakeClient({ near: { ok: false, error: "unavailable" } }) });
    geolocation((ok) => ok({ coords: { latitude: 1, longitude: 2 } } as GeolocationPosition));
    await userEvent.click(s.screen.getByRole("button", { name: "Use my location" }));
    await expect.element(s.screen.getByRole("alert")).toHaveTextContent("Weather is not available right now.");
  });

  it("shows the chosen place with Change, and the unit runs its command", async () => {
    const s = await setup({ row: { weatherPlace: "Moscow, Russia", weatherLat: 55.75, weatherLon: 37.62 } });
    await expect.element(s.screen.getByText("Moscow, Russia")).toBeVisible();
    await userEvent.click(s.screen.getByRole("button", { name: "Change" }));
    await expect.element(s.screen.getByRole("textbox", { name: "Search for a place" })).toHaveFocus();
    await userEvent.click(s.screen.getByRole("radio", { name: "°F" }));
    expect(s.run).toHaveBeenCalledWith("settings.temperatureUnit", { unit: "f" });
  });

  it("links the two data sources", async () => {
    const s = await setup();
    await expect.element(s.screen.getByRole("link", { name: "MET Norway" })).toHaveAttribute("href", "https://api.met.no/");
    await expect.element(s.screen.getByRole("link", { name: "GeoNames" })).toHaveAttribute("href", "https://www.geonames.org/");
  });
});
