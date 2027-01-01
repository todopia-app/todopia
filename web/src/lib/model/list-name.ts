import { t } from "../core/i18n";
import { ListKind, type List } from "../core/pb/todopia/sync/v1/entities_pb";

/**
 * A list's name as the UI shows and matches it (localization spec §6.6): the Inbox (`inboxId`, `model/tasks`
 * `inboxId`) is `t("Inbox")` in the UI language, whatever the server stored; every other list's name is user data.
 */
export function listDisplayName(list: { id: string; name: string }, inboxId: string | undefined): string {
  return list.id === inboxId ? t("Inbox") : list.name;
}

/** The same for a row at hand: the Inbox is told by its kind. */
export const listTitle = (list: Pick<List, "name" | "kind">): string => (list.kind === ListKind.INBOX ? t("Inbox") : list.name);
