import { describe, expect, it } from "vitest";
import { connectResult } from "./connect-result";

describe("connectResult (the server callback's #calendars=<result>)", () => {
  it("opens the window: no notice for a connection or a refused consent, a sentence for what went wrong", () => {
    expect(connectResult("#calendars=connected")).toEqual({});
    expect(connectResult("#calendars=denied")).toEqual({}); // the person closed Google's window: no error (spec §5.1)
    expect(connectResult("#calendars=admin_blocked")).toEqual({
      notice: { message: "Your organization doesn't allow todopia to read this calendar. Ask your Google Workspace admin to allow todopia.", help: true },
    });
    expect(connectResult("#calendars=scope_missing")?.notice?.message).toBe("todopia needs access to your calendars to show them. Try again and keep the calendar box ticked.");
    expect(connectResult("#calendars=limit")?.notice?.message).toBe("You can connect up to 5 Google accounts.");
    expect(connectResult("#calendars=expired")?.notice?.message).toBe("Connecting took too long. Try again.");
    expect(connectResult("#calendars=failed")?.notice).toMatchObject({ tone: "error" });
  });

  it("is nothing for another fragment or an unknown result", () => {
    expect(connectResult("")).toBeUndefined();
    expect(connectResult("#theme=paper")).toBeUndefined();
    expect(connectResult("#calendars=whatever")).toBeUndefined();
  });
});
