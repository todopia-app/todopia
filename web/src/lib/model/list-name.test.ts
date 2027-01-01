import { afterEach, describe, expect, it } from "vitest";
import { __setCatalogForTests } from "../core/i18n";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { listDisplayName, listTitle } from "./list-name";

describe("listDisplayName (localization spec §6.6)", () => {
  afterEach(() => __setCatalogForTests("en", null));

  it("shows the Inbox as «Входящие» in Russian; another list keeps its own name", () => {
    __setCatalogForTests("ru", { Inbox: "Входящие" });
    expect(listDisplayName({ id: "inbox", name: "Inbox" }, "inbox")).toBe("Входящие");
    expect(listDisplayName({ id: "w", name: "Work" }, "inbox")).toBe("Work");
    expect(listTitle({ name: "Inbox", kind: ListKind.INBOX })).toBe("Входящие");
    expect(listTitle({ name: "Inbox", kind: ListKind.CUSTOM })).toBe("Inbox");
  });

  it("in English the Inbox is \"Inbox\" whatever it is stored as; without a known Inbox every name is its own", () => {
    expect(listDisplayName({ id: "inbox", name: "Inbox" }, "inbox")).toBe("Inbox");
    expect(listDisplayName({ id: "inbox", name: "" }, "inbox")).toBe("Inbox");
    expect(listDisplayName({ id: "inbox", name: "Inbox" }, undefined)).toBe("Inbox");
    expect(listDisplayName({ id: "w", name: "Work" }, undefined)).toBe("Work");
  });
});
