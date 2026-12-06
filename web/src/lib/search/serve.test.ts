import { describe, expect, it } from "vitest";
import { createIndexCore, type IndexCore, type IndexDoc } from "./index-core";
import type { FromWorker } from "./protocol";
import { serve } from "./serve";

const none: IndexCore = {
  upsert: () => {},
  remove: () => {},
  tags: () => {},
  links: () => {},
  dropArchived: () => {},
  query: () => ({ open: [], done: [], openTotal: 0, doneTotal: 0 }),
};
const doc = (over: Partial<IndexDoc> = {}): IndexDoc => ({
  id: "a",
  title: "t",
  description: "",
  tagIds: [],
  done: false,
  completedAt: 0,
  archived: false,
  ...over,
});

describe("serve", () => {
  it("answers a query that throws with an empty result for its seq", () => {
    const core: IndexCore = {
      ...none,
      query: () => {
        throw new Error("boom");
      },
    };
    const replies: FromWorker[] = [];
    serve(core, (m) => replies.push(m))({ type: "query", seq: 7, text: "x", tags: [], open: 5, done: 5 });
    expect(replies).toEqual([{ type: "result", seq: 7, open: [], done: [], openTotal: 0, doneTotal: 0 }]);
  });

  it("reduces the markdown of a description before indexing", () => {
    const seen: string[] = [];
    const core: IndexCore = { ...none, upsert: (docs) => void docs.forEach((d) => seen.push(d.description)) };
    serve(core, () => {})({ type: "upsert", docs: [doc({ description: "**bold** [l](http://x.test)" })] });
    expect(seen).toEqual(["bold l"]);
  });

  it("reduces markdown links in a title before indexing so clean text matches and URLs do not pollute title terms", () => {
    const seen: string[] = [];
    const core: IndexCore = { ...none, upsert: (docs) => void docs.forEach((d) => seen.push(d.title)) };
    const raw = "[Millco — Design Engineer & Product Partner\\. Copenhagen & Remote](https://bymillco.com/)";
    serve(core, () => {})({ type: "upsert", docs: [doc({ title: raw })] });
    expect(seen).toEqual(["Millco — Design Engineer & Product Partner. Copenhagen & Remote"]);

    const replies: FromWorker[] = [];
    const handle = serve(createIndexCore(), (m) => replies.push(m));
    handle({ type: "upsert", docs: [doc({ id: "t1", title: raw })] });
    handle({ type: "query", seq: 1, text: "partner copenhagen", tags: [], open: 5, done: 5 });
    expect(replies[0]).toMatchObject({ seq: 1, openTotal: 1, open: [{ id: "t1", inTitle: true }] });
    handle({ type: "query", seq: 2, text: "bymillco", tags: [], open: 5, done: 5 });
    expect(replies[1]).toMatchObject({ seq: 2, openTotal: 0, open: [] });
  });

  it("hands every message to the core and replies with the core's answer", () => {
    const calls: unknown[] = [];
    const answer = { open: [{ id: "a", score: 1, terms: ["x"], inTitle: true }], done: [], openTotal: 1, doneTotal: 0 };
    const core: IndexCore = {
      upsert: (d) => void calls.push(["upsert", d.length]),
      remove: (ids) => void calls.push(["remove", ids]),
      tags: (set, remove) => void calls.push(["tags", set, remove]),
      links: (on, off) => void calls.push(["links", on, off]),
      dropArchived: () => void calls.push(["dropArchived"]),
      query: (text, tags, open, done) => {
        calls.push(["query", text, tags, open, done]);
        return answer;
      },
    };
    const replies: FromWorker[] = [];
    const handle = serve(core, (m) => replies.push(m));
    handle({ type: "upsert", docs: [doc()] });
    handle({ type: "remove", ids: ["a"] });
    handle({ type: "tags", set: [{ id: "g", name: "n" }], remove: ["h"] });
    handle({ type: "links", on: [{ taskId: "a", tagId: "g" }], off: [] });
    handle({ type: "dropArchived" });
    handle({ type: "query", seq: 3, text: "x", tags: [["g"]], open: 4, done: 2 });
    expect(calls).toEqual([
      ["upsert", 1],
      ["remove", ["a"]],
      ["tags", [{ id: "g", name: "n" }], ["h"]],
      ["links", [{ taskId: "a", tagId: "g" }], []],
      ["dropArchived"],
      ["query", "x", [["g"]], 4, 2],
    ]);
    expect(replies).toEqual([{ type: "result", seq: 3, ...answer }]);
  });

  it("works end to end over the real core: markdown reduced, tags named by the worker", () => {
    const replies: FromWorker[] = [];
    const handle = serve(createIndexCore(), (m) => replies.push(m));
    handle({ type: "tags", set: [{ id: "g", name: "errands" }], remove: [] });
    handle({ type: "upsert", docs: [doc({ tagIds: ["g"], description: "**oat** milk" })] });
    handle({ type: "query", seq: 1, text: "oat errands", tags: [], open: 5, done: 5 });
    expect(replies[0]).toMatchObject({ seq: 1, openTotal: 1, open: [{ id: "a" }] });
  });
});
