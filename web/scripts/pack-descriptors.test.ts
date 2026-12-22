import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { base64Decode } from "@bufbuild/protobuf/wire";
import { describe, expect, it } from "vitest";
import { packDescriptors } from "./pack-descriptors.mjs";

const DIR = join(import.meta.dirname, "../src/lib/core/pb/todopia/sync/v1");

describe("packDescriptors", () => {
  for (const name of readdirSync(DIR).filter((file) => file.endsWith("_pb.ts"))) {
    it(`${name}: the browser rebuilds the generated descriptor byte for byte, from a source that compresses better`, () => {
      const source = readFileSync(join(DIR, name), "utf8");
      const packed = packDescriptors(source);
      const generated = /fileDesc\("([^"]+)"/.exec(source)![1]!;
      const text = /fileDesc\(btoa\(("(?:[^"\\]|\\.)*")\)/.exec(packed)![1]!;
      expect(base64Decode(btoa(JSON.parse(text) as string))).toEqual(base64Decode(generated));
      expect(gzipSync(packed).length).toBeLessThan(gzipSync(source).length);
      // Nothing else of the module changes, nor its lines (the source map stays true).
      expect(packed.replace(`btoa(${text})`, `"${generated}"`)).toBe(source);
      expect(packed.split("\n").length).toBe(source.split("\n").length);
    });
  }

  it("leaves a module without a descriptor alone", () => {
    expect(packDescriptors('export const desc = "CgVoZWxsbw";\n')).toBe('export const desc = "CgVoZWxsbw";\n');
  });

  it("says so when the generator writes a descriptor it does not know", () => {
    expect(() => packDescriptors("fileDesc(descriptor, [])")).toThrow(/fileDesc/);
  });
});
