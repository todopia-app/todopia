import { t } from "../core/i18n";
import { CalendarProvider, type CalendarAccount } from "../core/pb/todopia/sync/v1/entities_pb";

// What each calendar service is called in the app (ADR 0084), pure, in one place. Never in the shell: the lazy Calendars
// window, the event popover and the calendars' steps read it.

/** Where Outlook publishes calendars, so a link from there reads "Outlook" and not its host. */
const OUTLOOK = /(^|\.)outlook\.(office365|office|live)\.com$/;

/** Whether an account is a calendar link: one calendar, no sign-in, no email. */
export const isLink = (a: CalendarAccount): boolean => a.provider === CalendarProvider.LINK;

/** The service by name: "Google Calendar", "iCloud", "Outlook", or a link's host. */
export function serviceName(a: CalendarAccount): string {
  if (isLink(a)) return OUTLOOK.test(a.displayName) ? "Outlook" : a.displayName;
  return a.provider === CalendarProvider.ICLOUD ? "iCloud" : "Google Calendar";
}

/** Whose events these are, under an event's calendar: the account's email, a link's service. */
export const accountLabel = (a: CalendarAccount): string => (isLink(a) ? serviceName(a) : a.email);

/** An event's link to its own page: a link's events carry any address, so it names no service. */
export const openLabel = (a: CalendarAccount | undefined): string => (a === undefined || isLink(a) ? t("Open event page ↗") : t("Open in {service} ↗", { service: serviceName(a) }));

const LINK_MESSAGES: Readonly<Record<string, string>> = {
  not_link: t("This is not a link. Paste the whole address, starting with https:// or webcal://."),
  not_https: t("Only links that start with https:// or webcal:// work."),
  web_page: t("This link opens a web page. Copy the one that ends in .ics."),
  not_calendar: t("There is no calendar behind this link. Copy the ICS link."),
  too_large: t("This calendar is too large to show."),
  refused: t("This link doesn't open a calendar anymore. Copy a fresh one."),
  unreachable: t("Couldn't open this link. Check it and try again."),
  limit: t("You can add up to 10 calendar links."),
  duplicate: t("You already have this calendar."),
  not_app_password: t("This is not an app-specific password. It looks like abcd-efgh-ijkl-mnop. Please don't enter your Apple password here."),
  bad_password: t("Apple didn't accept this email and password. Check both, or make a new app-specific password."),
  payment_required: t("Your trial or plan has ended. Choose a plan to add calendars."),
  full_version: t("This is in the full version. See Settings → Plan."),
  rate_limited: t("Too many tries. Wait a few minutes and try again."),
};

/** Where iCloud's form says it otherwise. */
const ICLOUD_MESSAGES: Readonly<Record<string, string>> = {
  unreachable: t("Couldn't reach iCloud. Try again in a few minutes."),
  limit: t("You can connect up to 5 accounts."),
};

/** An app-specific password as Apple shows it, with its hyphens or without; anything else is never sent. */
export const isAppPassword = (s: string): boolean => /^([a-z]{4}-){3}[a-z]{4}$|^[a-z]{16}$/i.test(s.trim());

/** What the form says when a link or an iCloud account was not connected. */
export const linkMessage = (code: string | undefined, icloud = false): string => (icloud ? ICLOUD_MESSAGES[code ?? ""] : undefined) ?? LINK_MESSAGES[code ?? ""] ?? t("Couldn't connect the calendar. Check your connection and try again.");
