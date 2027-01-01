import { describe, expect, it } from "vitest";
import { checkCatalog, missingLine, pluralForms } from "./i18n-catalog.mjs";

const KEYS = {
  Undo: { kind: "text", in: "lib/a.ts" },
  "Add a task to {list}": { kind: "text", in: "lib/a.ts" },
  "bin, remove": { kind: "words", in: "lib/a.ts" },
  "{n} task|{n} tasks": { kind: "plural", in: "lib/b.ts" },
  "Delete this task?|Delete {n} tasks?": { kind: "plural", in: "lib/b.ts" },
} as const;

describe("checkCatalog", () => {
  it("passes a catalogue whose entries keep the placeholders and give the language's plural forms", () => {
    const { problems, missing } = checkCatalog(
      KEYS,
      {
        "Add a task to {list}": "Добавить задачу в «{list}»",
        "bin, remove": "корзина, убрать, выбросить",
        "{n} task|{n} tasks": { one: "{n} задача", few: "{n} задачи", many: "{n} задач", other: "{n} задачи" },
        "Delete this task?|Delete {n} tasks?": { one: "Удалить задачу?", few: "Удалить {n} задачи?", many: "Удалить {n} задач?", other: "Удалить {n} задачи?" },
      },
      "ru",
    );
    expect(problems).toEqual([]);
    expect(missing).toEqual(["Undo"]);
  });

  it("finds a lost or an invented placeholder, wrong plural forms, a wrong shape, an empty text and an unknown key", () => {
    const { problems } = checkCatalog(
      KEYS,
      {
        "Add a task to {list}": "Добавить задачу",
        Undo: "",
        Redo: "Повторить",
        "bin, remove": { other: "корзина" },
        "{n} task|{n} tasks": { one: "{n} задача", few: "{n} {x}", other: "задач" },
      },
      "ru",
    );
    expect(problems).toEqual([
      `"Add a task to {list}": placeholders {}, the English has {list}`,
      `"Undo": empty`,
      `"Redo": no text of the UI has this key`,
      `"bin, remove": a text goes here, not plural forms`,
      `"{n} task|{n} tasks": plural forms one, few, other, want one, few, many, other`,
      `"{n} task|{n} tasks": form few: placeholders {n,x}, the English has {n}`,
      `"{n} task|{n} tasks": form other: placeholders {}, the English has {n}`,
    ]);
  });
});

describe("missingLine", () => {
  it("is a catalogue line with the forms of the language and where the text is shown", () => {
    expect(pluralForms("ja")).toEqual(["other"]);
    expect(missingLine("Undo", KEYS.Undo, "ja")).toBe(`  "Undo": "Undo", // lib/a.ts`);
    expect(missingLine("{n} task|{n} tasks", KEYS["{n} task|{n} tasks"], "ja")).toBe(`  "{n} task|{n} tasks": { other: "{n} tasks" }, // plural, lib/b.ts`);
  });
});
