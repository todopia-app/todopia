import { describe, expect, it } from "vitest";
import { RejectCode } from "../core/pb/todopia/sync/v1/entities_pb";
import { isOAuthErrorCode, messageFor, providerName, rejectMessage, type NotifyErrorCode, type OAuthErrorCode } from "./messages";
import type { AuthErrorCode } from "../auth";

// A missing key is a compile error (svelte-check): this is the exhaustiveness check over the union.
const ALL: Record<AuthErrorCode | OAuthErrorCode | NotifyErrorCode, true> = {
  invalid_request: true,
  invalid_email: true,
  weak_password: true,
  invalid_code: true,
  code_expired: true,
  invalid_credentials: true,
  unauthenticated: true,
  forbidden_origin: true,
  account_exists: true,
  no_password: true,
  last_method: true,
  rate_limited: true,
  mail_failed: true,
  unavailable: true,
  not_found: true,
  method_not_allowed: true,
  network: true,
  oauth_failed: true,
  oauth_email_unverified: true,
  oauth_identity_taken: true,
  oauth_cancelled: true,
  push_disabled: true,
  bad_subscription: true,
  permission_denied: true,
  push_unsupported: true,
};
const codes = Object.keys(ALL) as (AuthErrorCode | OAuthErrorCode | NotifyErrorCode)[];

describe("messageFor", () => {
  it("the notifications' sentences (M5c R20)", () => {
    expect(messageFor("push_disabled")).toBe("Notifications aren't set up on this server.");
    expect(messageFor("bad_subscription")).toBe("This browser's push service isn't supported.");
    expect(messageFor("permission_denied")).toBe("Notifications are off in this browser.");
    expect(messageFor("push_unsupported")).toBe("This browser can't show notifications.");
  });

  it.each(codes)("%s has one English sentence", (code) => {
    const m = messageFor(code);
    expect(m).toMatch(/^[A-Z].*[.]$/);
    expect(m).not.toContain("{");
  });

  it("has a distinct message per code", () => {
    expect(new Set(codes.map((c) => messageFor(c))).size).toBe(codes.length);
  });

  it("uses the agreed wording", () => {
    expect(messageFor("invalid_code")).toBe("That code is not right. Check the email and try again.");
    expect(messageFor("code_expired")).toBe("This code has expired. Send a new one.");
  });

  it("last_method names the way out", () => {
    expect(messageFor("last_method")).toBe(
      "You cannot remove your only way to sign in. Add a password or link another provider first.",
    );
  });

  it("rate_limited names the wait when known", () => {
    expect(messageFor("rate_limited", 30)).toBe("Too many attempts. Try again in 30 seconds.");
    expect(messageFor("rate_limited", 1)).toBe("Too many attempts. Try again in 1 second.");
    expect(messageFor("rate_limited")).toBe("Too many attempts. Try again in a moment.");
  });
});

describe("isOAuthErrorCode", () => {
  it("accepts only the redirect codes of spec 2.4", () => {
    expect(isOAuthErrorCode("oauth_cancelled")).toBe(true);
    expect(isOAuthErrorCode("oauth_failed")).toBe(true);
    expect(isOAuthErrorCode("invalid_code")).toBe(false);
    expect(isOAuthErrorCode("<script>")).toBe(false);
    expect(isOAuthErrorCode(null)).toBe(false);
  });
});

describe("rejectMessage", () => {
  const rejectCodes = Object.values(RejectCode).filter((v): v is RejectCode => typeof v === "number");

  it("covers every RejectCode with one English sentence", () => {
    expect(rejectCodes).toContain(RejectCode.DELETED);
    for (const c of rejectCodes) expect(rejectMessage(c)).toMatch(/^[A-Z].*[.]$/);
  });

  it("has a distinct message per code", () => {
    expect(new Set(rejectCodes.map(rejectMessage)).size).toBe(rejectCodes.length);
  });

  it("uses the agreed wording", () => {
    expect(rejectMessage(RejectCode.DELETED)).toBe("That item was deleted on another device.");
    expect(rejectMessage(RejectCode.NOT_FOUND)).toBe("That item no longer exists.");
    expect(rejectMessage(RejectCode.QUOTA_EXCEEDED)).toBe("Not enough space for this file.");
  });
});

describe("providerName", () => {
  it("is the display name of each provider", () => {
    expect(providerName("google")).toBe("Google");
    expect(providerName("github")).toBe("GitHub");
    expect(providerName("linkedin")).toBe("LinkedIn");
  });
});
