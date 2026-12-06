import { describe, expect, it } from "vitest";
import { cellMarkdown, tableMarkdown, type Cell } from "./table-markdown";
import { hasTable } from "./tables-chunk";

const c = (md: string, align: Cell["align"] = null): Cell => ({ md, align });

describe("cellMarkdown", () => {
  it("escapes a bare pipe and keeps backslash pairs", () => {
    expect(cellMarkdown("a | b")).toBe("a \\| b");
    expect(cellMarkdown("`x | y`")).toBe("`x \\| y`");
    expect(cellMarkdown("a \\| b")).toBe("a \\| b");
    expect(cellMarkdown("a\\\\|b")).toBe("a\\\\\\|b");
  });

  it("writes a line break as <br> and trims the cell", () => {
    expect(cellMarkdown("one  \ntwo")).toBe("one<br>two");
    expect(cellMarkdown("  x  ")).toBe("x");
  });
});

describe("tableMarkdown", () => {
  it("writes the compact canonical form", () => {
    expect(tableMarkdown([[c("a"), c("b")], [c("1"), c("2")]])).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |");
  });

  it("writes each column's alignment, taken from the header or the first aligned cell", () => {
    expect(tableMarkdown([[c("l", "left"), c("c", "center"), c("r"), c("n")], [c(""), c(""), c("", "right"), c("")]])).toBe(
      "| l | c | r | n |\n| :--- | :---: | ---: | --- |\n| | | | |",
    );
  });

  it("pads short rows to the widest and writes empty cells as one space", () => {
    expect(tableMarkdown([[c("a")], [c("1"), c("2")]])).toBe("| a | |\n| --- | --- |\n| 1 | 2 |");
  });

  it("writes nothing for a table without cells", () => {
    expect(tableMarkdown([])).toBe("");
    expect(tableMarkdown([[]])).toBe("");
  });
});

describe("hasTable", () => {
  it("finds a delimiter row, also in a quote or a list item", () => {
    expect(hasTable("| a |\n| --- |")).toBe(true);
    expect(hasTable("a | b\n-|:-:")).toBe(true);
    expect(hasTable("> | a |\n> |---|")).toBe(true);
    expect(hasTable("- item\n\n  | a |\n  | :-- |")).toBe(true);
    expect(hasTable("| a |\r\n| --- |\r\n| 1 |")).toBe(true); // CRLF from other clients
  });

  it("does not fire on rules, setext underlines, list items or escaped rows", () => {
    expect(hasTable("Text\n---\n\n***\n\n- - -")).toBe(false);
    expect(hasTable("- [ ] todo\n- item")).toBe(false);
    expect(hasTable("Line  \n\\--- | ---")).toBe(false);
    expect(hasTable("a | b | c")).toBe(false);
  });
});
