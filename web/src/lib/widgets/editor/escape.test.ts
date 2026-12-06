import { describe, expect, it } from "vitest";
import { codeFence, escapeHeadingEnd, escapeLineStarts } from "./escape";

describe("escapeLineStarts", () => {
  it.each([
    ["# Heading", "\\# Heading"],
    ["### Three", "\\### Three"],
    ["#", "\\#"],
    ["- item", "\\- item"],
    ["+ item", "\\+ item"],
    ["* item", "\\* item"],
    ["-", "\\-"],
    ["1. item", "1\\. item"],
    ["12) item", "12\\) item"],
    ["> quote", "\\> quote"],
    ["---", "\\---"],
    ["- - -", "\\- - -"],
    ["___", "\\___"],
    ["  # indented", "&#32; # indented"],
    ["    four spaces", "&#32;   four spaces"],
    ["\tTab", "&#9;Tab"],
  ])("escapes %j", (line, out) => {
    expect(escapeLineStarts(line)).toBe(out);
  });

  it.each([
    "#hashtag",
    "-dash",
    "1.5 litres",
    "1234567890. too many digits",
    "--",
    "a # b",
    "\\* already escaped",
    "**bold** start",
    "*italic* start",
    "[link](https://example.com)",
    "`code`",
    "=",
  ])("leaves %j", (line) => {
    expect(escapeLineStarts(line)).toBe(line);
  });

  it("escapes every line after a hard or soft break, and a setext underline only there", () => {
    expect(escapeLineStarts("Line  \n# a  \n- b\n2. c  \n===")).toBe("Line  \n\\# a  \n\\- b\n2\\. c  \n\\===");
    expect(escapeLineStarts("Foo  \n--")).toBe("Foo  \n\\--");
    expect(escapeLineStarts("Foo\n= ")).toBe("Foo\n\\= ");
    expect(escapeLineStarts("--\n=")).toBe("--\n\\=");
  });

  it.each([
    ["a | b\n--- | ---", "a | b\n\\--- | ---"],
    ["| a |\n| --- |", "| a |\n| \\--- |"],
    ["a | b\n:-- | --:", "a | b\n:\\-- | --:"],
    ["| a | b |\n|:-:|---|", "| a | b |\n|:\\-:|---|"],
  ])("escapes a table delimiter row after a break: %j", (md, out) => {
    expect(escapeLineStarts(md)).toBe(out);
  });

  it("leaves a table-like row that is not a delimiter row", () => {
    expect(escapeLineStarts("a | b\nc | d")).toBe("a | b\nc | d");
  });
});

describe("escapeHeadingEnd", () => {
  it.each([
    ["# Issue #", "# Issue \\#"],
    ["## Tags ## ", "## Tags \\## "],
    ["# #", "# \\#"],
  ])("escapes a closing-sequence look-alike: %j", (md, out) => {
    expect(escapeHeadingEnd(md)).toBe(out);
  });

  it.each(["# C#", "# Issue #12", "# Plain"])("leaves %j", (md) => {
    expect(escapeHeadingEnd(md)).toBe(md);
  });
});

describe("codeFence", () => {
  it.each([
    ["plain", "```"],
    ["```\ninner\n```", "````"],
    ["  `````", "``````"],
    ["a ``` mid-line", "```"],
    ["    ```` indented four: code, not a fence", "```"],
  ])("fences %j with %j", (code, fence) => {
    expect(codeFence(code)).toBe(fence);
  });
});
