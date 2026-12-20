import { describe, expect, it } from "vitest";
import { CalendarProvider } from "../core/pb/todopia/sync/v1/entities_pb";
import { calendarAccount } from "../../../test/sync-fixtures";
import { accountLabel, isAppPassword, isLink, linkMessage, openLabel, serviceName } from "./calendar-providers";

const link = (host: string) => calendarAccount("l", { provider: CalendarProvider.LINK, email: "", displayName: host });

describe("calendar providers", () => {
  it("names each service", () => {
    expect(serviceName(calendarAccount("g"))).toBe("Google Calendar");
    expect(serviceName(calendarAccount("i", { provider: CalendarProvider.ICLOUD }))).toBe("iCloud");
    for (const host of ["outlook.office365.com", "outlook.live.com", "outlook.office.com"]) expect(serviceName(link(host))).toBe("Outlook");
    for (const host of ["calendar.fastmail.com", "notoutlook.live.com", "outlook.live.com.evil.test"]) expect(serviceName(link(host))).toBe(host);
  });

  it("labels an event's account and its page", () => {
    expect(accountLabel(calendarAccount("g", { email: "me@example.com" }))).toBe("me@example.com");
    expect(accountLabel(link("outlook.live.com"))).toBe("Outlook");
    expect(openLabel(calendarAccount("g"))).toBe("Open in Google Calendar ↗");
    expect(openLabel(link("outlook.live.com"))).toBe("Open event page ↗");
    expect(openLabel(undefined)).toBe("Open event page ↗");
    expect([isLink(link("x")), isLink(calendarAccount("g"))]).toEqual([true, false]);
  });

  it("tells an app-specific password from any other", () => {
    for (const s of ["abcd-efgh-ijkl-mnop", " ABCD-EFGH-IJKL-MNOP ", "abcdefghijklmnop"]) expect(isAppPassword(s)).toBe(true);
    for (const s of ["", "Passw0rd!", "abcd-efgh-ijkl", "correct horse battery staple"]) expect(isAppPassword(s)).toBe(false);
  });

  it("says why a link was refused, and something for a code it does not know", () => {
    expect(linkMessage("web_page")).toMatch(/\.ics/);
    expect(linkMessage("nope")).toBe(linkMessage(undefined));
    // The same code reads by what was being connected.
    expect(linkMessage("limit")).toMatch(/10 calendar links/);
    expect(linkMessage("limit", true)).toMatch(/5 accounts/);
    expect(linkMessage("unreachable", true)).toMatch(/iCloud/);
    expect(linkMessage("bad_password", true)).toBe(linkMessage("bad_password"));
  });
});
