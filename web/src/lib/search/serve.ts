import { plainTitle } from "../core/title-links";
import type { IndexCore } from "./index-core";
import { plainText } from "./markdown";
import type { FromWorker, ToWorker } from "./protocol";

/** The worker's message handler, apart from `self` so Node tests can run it in-process: markdown
 *  of each description to plain text, then the index core. Answers a query with `reply`. */
export function serve(core: IndexCore, reply: (m: FromWorker) => void): (m: ToWorker) => void {
  return (m) => {
    switch (m.type) {
      case "upsert":
        core.upsert(m.docs.map((d) => ({ ...d, title: plainTitle(d.title), description: plainText(d.description) })));
        break;
      case "remove":
        core.remove(m.ids);
        break;
      case "tags":
        core.tags(m.set, m.remove);
        break;
      case "links":
        core.links(m.on, m.off);
        break;
      case "dropArchived":
        core.dropArchived();
        break;
      case "query": {
        // A query that throws still answers (empty), so its promise settles.
        let result: Omit<FromWorker, "type" | "seq"> = { open: [], done: [], openTotal: 0, doneTotal: 0 };
        try {
          result = core.query(m.text, m.tags, m.open, m.done);
        } catch {
          // the index could not answer this one
        }
        reply({ type: "result", seq: m.seq, ...result });
        break;
      }
    }
  };
}
