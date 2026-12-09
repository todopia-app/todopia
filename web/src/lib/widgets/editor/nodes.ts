import type { JSONContent } from "@tiptap/core";
import { CodeBlock } from "@tiptap/extension-code-block";
import { Heading } from "@tiptap/extension-heading";
import { OrderedList } from "@tiptap/extension-list";
import { Paragraph } from "@tiptap/extension-paragraph";
import { codeFence, escapeHeadingEnd, escapeLineStarts } from "./escape";

// StarterKit's paragraph, heading, code block and ordered list with markdown that reads back as
// the same valid document (spec M2c §6.5, §9.1): the stock renderers write text that looks like
// block syntax as is, and stock `OrderedList.parseMarkdown` can emit `listItem` nodes without a
// leading paragraph. Schema and commands are the stock ones.

/**
 * Block markers at the start of each line are escaped (`escapeLineStarts`). A paragraph that is a
 * single inline token able to stand as a block of its own (`block`: an attachment reference alone on
 * its line, M5d A4, read by the lazy attachments chunk's tokenizer) is that block.
 */
export const SafeParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    const t = token.tokens;
    return (t?.length === 1 && (t[0] as { block?: JSONContent }).block) || this.parent!(token, helpers);
  },
  renderMarkdown(node, helpers, ctx) {
    return escapeLineStarts(this.parent?.(node, helpers, ctx) ?? "");
  },
});

/**
 * A hard break is written as a space (an ATX heading is one line: a break would end it and turn the
 * rest into a paragraph), and a trailing ` #` run is escaped (it would read as a closing sequence).
 */
export const SafeHeading = Heading.extend({
  renderMarkdown(node, helpers, ctx) {
    const content = node.content?.map(
      (c: JSONContent): JSONContent => (c.type === "hardBreak" ? { type: "text", text: " ", marks: c.marks } : c),
    );
    return escapeHeadingEnd(this.parent?.({ ...node, content }, helpers, ctx) ?? "");
  },
});

/** The fence is longer than any backtick fence inside the code (CommonMark), so the code cannot close it. */
export const SafeCodeBlock = CodeBlock.extend({
  renderMarkdown(node, helpers) {
    const language = (node.attrs?.language as string | null | undefined) ?? "";
    const code = node.content ? helpers.renderChildren(node.content) : "";
    const fence = codeFence(code);
    return `${fence}${language}\n${code}\n${fence}`;
  },
});

/**
 * Stock `OrderedList.parseMarkdown` bypasses `ListItem.parseMarkdown` and leaves empty items (e.g.
 * `5. `) or nested-only items without the leading paragraph `listItem` requires (`paragraph block*`),
 * mounting a schema-invalid `<li></li>` that snaps the caret back to the previous item on navigation.
 */
export const SafeOrderedList = OrderedList.extend({
  parseMarkdown(token, helpers) {
    const node = this.parent!(token, helpers);
    if (!Array.isArray(node) && node.content) {
      for (const item of node.content) {
        if (item.content?.[0]?.type !== "paragraph") {
          item.content = [{ type: "paragraph" }, ...(item.content ?? [])];
        }
      }
    }
    return node;
  },
});
