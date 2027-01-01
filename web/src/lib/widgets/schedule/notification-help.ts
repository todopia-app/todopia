import { t } from "../../core/i18n";
// How to allow notifications again once this browser blocks them (owner 2026-12-21): a site cannot ask again after
// "Block" (`Notification.requestPermission()` answers "denied" at once), so the reminders' note says where the
// person turns them back on, for the browser they are in. Pure: the user agent in, one line out. Once they allow it,
// `model/notifications` sees the change and the note becomes "Turn on".

/** The steps to allow notifications for this site again in the browser named by `ua` (a user agent string). */
export function notificationHelp(ua: string): string {
  if (/Firefox\//.test(ua)) return t("Click the icon left of the address bar, then remove “Blocked” next to Send notifications.");
  // Every Chromium browser (Chrome, Edge, Arc, Brave, Opera) says "Chrome/"; Safari's agent has "Safari/" and no "Chrome/".
  if (/Chrome\/|CriOS\/|Edg\//.test(ua)) return t("Click the icon left of the address bar, then set Notifications to Allow.");
  if (/iPhone|iPad|iPod/.test(ua)) return t("Open Settings → Notifications → todopia, then turn on Allow Notifications.");
  if (/Safari\//.test(ua)) return t("Open Safari → Settings → Websites → Notifications, then set this site to Allow.");
  return t("Open this site's settings in your browser, then allow notifications.");
}
