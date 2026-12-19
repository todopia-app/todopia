import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DOCKER_SELFHOST_CMD } from "./showcase-state";

describe("DOCKER_SELFHOST_CMD", () => {
  it("matches selfhost/README.md quick-start commands", () => {
    const readme = readFileSync(resolve(import.meta.dirname, "../../../selfhost/README.md"), "utf8");
    for (const line of DOCKER_SELFHOST_CMD.split("\n")) {
      expect(readme).toContain(line);
    }
  });
});
