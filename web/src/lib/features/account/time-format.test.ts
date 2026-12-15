import { describe, expect, it } from "vitest";
import { TimeFormat } from "../../core/pb/todopia/sync/v1/entities_pb";
import { settings } from "../../../../test/sync-fixtures";
import { timeFormatChoice } from "./time-format";

describe("timeFormatChoice", () => {
  it("is 24-hour without a row or a format, else the row's format", () => {
    expect(timeFormatChoice(undefined)).toBe("24h");
    expect(timeFormatChoice(settings("s", "u", { timeFormat: TimeFormat.UNSPECIFIED }))).toBe("24h");
    expect(timeFormatChoice(settings("s", "u", { timeFormat: TimeFormat.H12 }))).toBe("12h");
    expect(timeFormatChoice(settings("s", "u", { timeFormat: TimeFormat.H24 }))).toBe("24h");
  });
});
