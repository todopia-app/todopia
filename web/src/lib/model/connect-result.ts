import { t } from "../core/i18n";
// A calendar connect's return (spec 2026-11-27 §5.1, ADR 0045), pure: the server's callback sends the browser to
// `/app/#calendars=<result>`; the Calendars window opens with what it means. Its own module: `app/Shell` imports it
// only when the fragment names a result, so the shell carries none of its sentences.

/** What the Calendars window says after a connect came back: a sentence, with the help link for an admin's block. */
export interface ConnectNotice {
  message: string;
  tone?: "error";
  help?: true;
}

const CONNECT_NOTICES: Readonly<Record<string, ConnectNotice | null>> = {
  connected: null,
  // The person refused or closed Google's window: back with nothing changed and no error (spec §5.1).
  denied: null,
  admin_blocked: { message: t("Your organization doesn't allow todopia to read this calendar. Ask your Google Workspace admin to allow todopia."), help: true },
  scope_missing: { message: t("todopia needs access to your calendars to show them. Try again and keep the calendar box ticked.") },
  limit: { message: t("You can connect up to 5 accounts.") },
  expired: { message: t("Connecting took too long. Try again.") },
  failed: { message: t("Couldn't connect Google Calendar. Try again."), tone: "error" },
};

/**
 * The server's callback sends the browser to `/app/#calendars=<result>` (`api/calendarapi`): the Calendars window opens,
 * with a notice for what went wrong. Undefined for any other fragment or an unknown result.
 */
export function connectResult(hash: string): { notice?: ConnectNotice } | undefined {
  const result = new URLSearchParams(hash.replace(/^#/, "")).get("calendars");
  if (result === null || !Object.hasOwn(CONNECT_NOTICES, result)) return undefined;
  const notice = CONNECT_NOTICES[result];
  return notice ? { notice } : {};
}
