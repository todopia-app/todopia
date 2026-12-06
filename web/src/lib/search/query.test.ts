import { describe, expect, it } from "vitest";
import { matchTags, parseQuery } from "./query";

describe("parseQuery", () => {
  it("splits tag tokens from the text", () => {
    expect(parseQuery("#a b #c")).toEqual({ text: "b", tagTokens: ["a", "c"] });
    expect(parseQuery("buy milk")).toEqual({ text: "buy milk", tagTokens: [] });
    expect(parseQuery("  buy   #Work  milk ")).toEqual({ text: "buy milk", tagTokens: ["work"] });
  });

  it("drops a lone #", () => {
    expect(parseQuery("#")).toEqual({ text: "", tagTokens: [] });
    expect(parseQuery("# milk")).toEqual({ text: "milk", tagTokens: [] });
  });

  it("removes zero-width characters", () => {
    expect(parseQuery("#wo​rk mi‍lk")).toEqual({ text: "milk", tagTokens: ["work"] });
    expect(parseQuery("#​")).toEqual({ text: "", tagTokens: [] });
  });

  it("normalizes tag tokens and keeps Russian text", () => {
    expect(parseQuery("#Ёлка купить хлеб")).toEqual({ text: "купить хлеб", tagTokens: ["елка"] });
    expect(parseQuery("#Café")).toEqual({ text: "", tagTokens: ["cafe"] });
  });

  it("treats a # inside a word as text", () => {
    expect(parseQuery("c# notes")).toEqual({ text: "c# notes", tagTokens: [] });
  });
});

const tags = [
  { id: "1", name: "Work" },
  { id: "2", name: "workout" },
  { id: "3", name: "Deep work" },
  { id: "4", name: "Ёлка" },
  { id: "5", name: "zero​width" },
];

describe("matchTags", () => {
  it("matches the live tags whose normalized name starts with the token", () => {
    expect(matchTags(["work"], tags)).toEqual([["1", "2"]]);
    expect(matchTags(["deep"], tags)).toEqual([["3"]]);
    expect(matchTags(["deep w"], tags)).toEqual([["3"]]);
    expect(matchTags(["елка"], tags)).toEqual([["4"]]);
  });

  it("ignores zero-width characters in names", () => {
    expect(matchTags(["zerow"], tags)).toEqual([["5"]]);
  });

  it("one group per token, in order", () => {
    expect(matchTags(["work", "елка"], tags)).toEqual([["1", "2"], ["4"]]);
  });

  it("returns null when a token matches no tag", () => {
    expect(matchTags(["work", "nope"], tags)).toBeNull();
    expect(matchTags(["x"], [])).toBeNull();
  });

  it("no tokens means no groups", () => {
    expect(matchTags([], tags)).toEqual([]);
  });
});
