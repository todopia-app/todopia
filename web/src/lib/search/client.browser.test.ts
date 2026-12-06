import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { expect, it } from "vitest";
import { TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { tag, task, taskTag } from "../../../test/sync-fixtures";
import { createSearch } from "./client";

// The default `spawn`: the real module worker, built by Vite from `new URL("./worker.ts", ...)`.
it("indexes and answers through the real worker", async () => {
  const e = fakeEngine({
    tasks: [task("a", { title: "Buy groceries", descriptionMd: "**oat** milk" }), task("b", { title: "Dentist" })],
    tags: [tag("g", { name: "errands" })],
    taskTags: [taskTag("a", "g")],
    archive: { tasks: [task("old", { title: "Groom the dog", status: TaskStatus.DONE, completedAt: timestampFromMs(1000) })] },
  });
  const search = createSearch(e, { idle: (cb) => void setTimeout(cb, 0) });
  try {
    const ids = async (text: string) => {
      const r = await search.query({ text }, { open: 10, done: 10 });
      return [...r.open, ...r.done].map((h) => h.id);
    };
    await expect.poll(() => ids("groc")).toEqual(["a"]);
    expect(await ids("oat")).toEqual(["a"]);
    expect(await ids("errands")).toEqual(["a"]);
    expect(await ids("dentst")).toEqual(["b"]);
    // the archive follows the store; a done hit is admitted before the answer
    await expect.poll(() => ids("groom")).toEqual(["old"]);
    expect(e.tasks.has("old")).toBe(true);
  } finally {
    search.dispose();
    expect(e.changeSubscribers()).toBe(0);
  }
});
