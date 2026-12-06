// Full title-link segmenter (markdown links + bare `http(s)://` URLs) for the lazy `task-editor` chunk
// (spec 2026-12-02-task-links-design.md). Kept separate from `title-links.ts` so the app shell only pays for `plainTitle`.
import { safeLinkHref, scanMarkdownLink, type TitleSegment } from "./title-links";

const HTTP_START = /^https?:\/\//i;
const TRAILING_PUNCT = /[.,;:!?'"]$/;

/** Whether a parsed `http(s):` URL looks like a real host when found as a bare URL in prose. */
function isBareHost(href: string): boolean {
  try {
    const host = new URL(href).hostname;
    return host.includes(".") || host === "localhost";
  } catch {
    return false;
  }
}

/** Counts unmatched closing brackets in `s` (`close` minus `open`). */
function excessClose(s: string, open: string, close: string): number {
  let balance = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === open) balance++;
    else if (s[i] === close) balance--;
  }
  return balance < 0 ? -balance : 0;
}

/** Tries to parse a bare `http(s)://…` URL at `start`, trimming trailing sentence punctuation and unbalanced closers. */
function scanBareUrl(raw: string, start: number): { end: number; segment: TitleSegment } | null {
  if (start > 0 && /[a-zA-Z0-9]/.test(raw[start - 1]!)) return null;
  if (!HTTP_START.test(raw.slice(start))) return null;
  let end = start;
  while (end < raw.length && !/[\s<>"']/.test(raw[end]!)) end++;
  let url = raw.slice(start, end);
  while (url.length > 0) {
    if (TRAILING_PUNCT.test(url)) {
      url = url.slice(0, -1);
      continue;
    }
    const last = url[url.length - 1]!;
    if (
      (last === ")" && excessClose(url, "(", ")") > 0) ||
      (last === "]" && excessClose(url, "[", "]") > 0) ||
      (last === "}" && excessClose(url, "{", "}") > 0)
    ) {
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  const href = safeLinkHref(url);
  if (!href || !isBareHost(href)) return null;
  return { end: start + url.length, segment: { kind: "link", text: url, href } };
}

/** Fast pre-check: titles without `](` or `://` can never contain a markdown or bare link. */
function mightHaveLinks(raw: string): boolean {
  return raw.includes("](") || raw.includes("://");
}

/** Splits a task title into plain-text and validated link segments. */
export function parseTitleLinks(raw: string): TitleSegment[] {
  if (raw === "") return [];
  if (!mightHaveLinks(raw)) return [{ kind: "text", text: raw }];

  const out: TitleSegment[] = [];
  const pushText = (s: string) => {
    if (!s) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === "text") prev.text += s;
    else out.push({ kind: "text", text: s });
  };

  let i = 0;
  let textStart = 0;
  while (i < raw.length) {
    const ch = raw[i]!;
    if (ch === "[") {
      const md = scanMarkdownLink(raw, i);
      if (md) {
        if (md.segment) {
          pushText(raw.slice(textStart, i));
          out.push(md.segment);
          textStart = md.end;
        } else {
          // Consume whole `[...](...)` as literal text so inner URLs are not bare-linked.
          pushText(raw.slice(textStart, md.end));
          textStart = md.end;
        }
        i = md.end;
        continue;
      }
    } else if (ch === "h" || ch === "H") {
      const bare = scanBareUrl(raw, i);
      if (bare) {
        pushText(raw.slice(textStart, i));
        out.push(bare.segment);
        textStart = bare.end;
        i = bare.end;
        continue;
      }
    }
    i++;
  }
  pushText(raw.slice(textStart));
  return out;
}

/** Whether `raw` contains at least one valid markdown or bare link. */
export function hasTitleLinks(raw: string): boolean {
  if (!mightHaveLinks(raw)) return false;
  return parseTitleLinks(raw).some((s) => s.kind === "link");
}
