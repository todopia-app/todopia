import { normalize } from "./normalize";

// Zero-width space, non-joiner, joiner, word joiner and the byte-order mark: tag names may
// contain them (HANDOFF M2c), so neither a query nor a name is compared with them.
const ZERO_WIDTH = /[​-‍⁠﻿]/g;

/** The text of a name or token as tags are compared: normalized, zero-width characters removed. */
const tagKey = (s: string): string => normalize(s.replace(ZERO_WIDTH, ""));

/**
 * Splits a search string into its text and its `#tag` tokens (spec M4b §6.3). A token is a
 * whitespace-separated word that starts with `#` and has characters after it; it is normalized
 * (zero-width characters removed). A lone `#` is dropped. The rest, joined by single spaces, is
 * the text.
 */
export function parseQuery(q: string): { text: string; tagTokens: string[] } {
  const text: string[] = [];
  const tagTokens: string[] = [];
  for (const word of q.replace(ZERO_WIDTH, "").split(/\s+/)) {
    if (word === "") continue;
    if (word[0] !== "#") text.push(word);
    else if (word.length > 1) tagTokens.push(tagKey(word.slice(1)));
  }
  return { text: text.join(" "), tagTokens };
}

/**
 * Per token, the ids of the given (live) tags whose normalized name starts with it (spec M4b A15:
 * `#deep` finds "deep work"); `null` when a token matches no tag. No tokens, no groups.
 */
export function matchTags(
  tokens: readonly string[],
  tags: readonly { id: string; name: string }[],
): string[][] | null {
  if (tokens.length === 0) return [];
  const keys = tags.map((t) => ({ id: t.id, key: tagKey(t.name) }));
  const groups: string[][] = [];
  for (const token of tokens) {
    const ids = keys.filter((t) => t.key.startsWith(token)).map((t) => t.id);
    if (ids.length === 0) return null;
    groups.push(ids);
  }
  return groups;
}
