import { describe, expect, it } from "vitest";
import { TimeFormat } from "../../core/pb/todopia/sync/v1/entities_pb";
import { settings } from "../../../../test/sync-fixtures";
import { timeFormatChoice } from "./time-format";

describe("timeFormatChoice", () => {
  it("is the locale without a row, else the row's format", () => {
    expect(timeFormatChoice(undefined)).toBe("locale");
    expect(timeFormatChoice(settings("s", "u", { timeFormat: TimeFormat.H12 }))).toBe("12h");
    expect(timeFormatChoice(settings("s", "u", { timeFormat: TimeFormat.H24 }))).toBe("24h");
  });
});
