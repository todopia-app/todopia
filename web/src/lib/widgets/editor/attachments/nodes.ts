import { Extension, Node, type JSONContent } from "@tiptap/core";
import { NodeSelection, Plugin, type EditorState } from "@tiptap/pm/state";
import { t } from "../../../core/i18n";
import type { Attachment } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { KIND_AUDIO, KIND_IMAGE } from "../../../model/attachment";
import { FileView } from "./file-view";
import { ImageView } from "./image-view";
import { readRef, type Ref } from "./markdown";
import { downloadOriginal, openAttachment, openViewer, previewless, toggleVoice } from "./open";
import type { AttachmentsPort } from "./port";
import { recorderPlugin } from "./record";
import { setWidth, WIDTHS } from "./resize";
import { AttachmentView, el, svg, type ViewProps } from "./view";

// The description's attachment nodes (M5d spec §4.2, §8.2, A4, A27, A39), in the lazy `attachments`
// chunk:
// - `attachmentImage {id, name, width, src}`: a block, `![name](att:<id>[?w=n])` alone on its line;
// - `attachmentFile {id, name, src}`: a block, `[name](att:<id>)` alone on its line (a voice note or a
//   file, by the row's kind);
// - `attachmentInline {id, name, image, src}`: a reference inside a paragraph (an inline image or
//   link), drawn as a chip.
// Every node keeps its reference's markdown exactly as written (`src`) and writes it back (only a
// size change rewrites `?w=`), so references round-trip byte for byte. Parsing: an inline tokenizer
// (`attachmentRef`) reads a reference before marked's own link and image rules, and offers the block
// it makes (`block`); a paragraph that is that one token and nothing else becomes the block (the
// editor chunk's `SafeParagraph`). HTML (copy and paste between descriptions)
// carries `src` alone in `data-att`, and plain text is the markdown.

/** The `attachmentRef` token: a reference read by the inline tokenizer, and the block it is alone on its line. */
interface RefToken {
  type: "attachmentRef";
  raw: string;
  ref: Ref;
  block: JSONContent;
}

const blockAttrs = (r: Ref) => ({ id: r.id, name: r.name, width: r.width, src: r.src });

/** A node attribute only `src` (or the markdown) sets: not rendered to HTML on its own. */
const attr = (d: unknown) => ({ default: d, rendered: false, parseHTML: () => undefined });

/** The attrs of a pasted element whose `data-att` is a reference (of the right form), else false. */
function fromHtml(e: HTMLElement | string, image: boolean | null) {
  const r = typeof e === "string" ? undefined : readRef(e.getAttribute("data-att") ?? "");
  return r && (image === null || r.image === image) ? { ...blockAttrs(r), image: r.image } : false;
}

type Options = { port: AttachmentsPort | null };

const view =
  (V: new (p: ViewProps) => AttachmentView, port: AttachmentsPort | null) =>
  (p: { node: ViewProps["node"]; editor: ViewProps["editor"]; getPos: () => number | undefined }) =>
    new V({ node: p.node, editor: p.editor, getPos: p.getPos, port });

const block = (name: string, image: boolean, V: new (p: ViewProps) => AttachmentView) =>
  Node.create<Options>({
    name,
    group: "block",
    atom: true,
    selectable: true,
    addOptions: () => ({ port: null }),
    addAttributes: () => ({ id: attr(""), name: attr(""), width: attr(null), src: attr("") }),
    parseHTML: () => [{ tag: "div[data-att]", getAttrs: (e) => fromHtml(e, image) }],
    renderHTML: ({ node }) => ["div", { "data-att": node.attrs.src as string }],
    renderText: ({ node }) => node.attrs.src as string,
    renderMarkdown: (node) => (node.attrs?.src as string | undefined) ?? "",
    addNodeView() {
      return view(V, this.options.port);
    },
  });

export const AttachmentImage = block("attachmentImage", true, ImageView);
export const AttachmentFile = block("attachmentFile", false, FileView);

/** The chip of a reference inside a paragraph: an icon and the name; a click opens it. */
class InlineView extends AttachmentView {
  constructor(p: ViewProps) {
    super(p, "span", "att-chip");
    this.start();
  }

  protected render(row: Attachment | undefined): void {
    this.dom.innerHTML = svg(this.node.attrs.image ? "image" : "file", 12);
    this.dom.append(el("span", "att-name", this.name));
    this.dom.title = row ? this.name : t("{name} (attachment unavailable)", { name: this.name });
  }
}

export const AttachmentInline = Node.create<Options>({
  name: "attachmentInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addOptions: () => ({ port: null }),
  addAttributes: () => ({ id: attr(""), name: attr(""), image: attr(false), src: attr("") }),
  parseHTML: () => [{ tag: "span[data-att]", getAttrs: (e) => fromHtml(e, null) }],
  renderHTML: ({ node }) => ["span", { "data-att": node.attrs.src as string }],
  renderText: ({ node }) => node.attrs.src as string,
  markdownTokenName: "attachmentRef",
  markdownTokenizer: {
    name: "attachmentRef",
    level: "inline",
    // Where a reference may start; the tokenizer itself decides at each such position.
    start: (src: string) => src.search(/!?\[/),
    tokenize: (src: string) => {
      const ref = readRef(src);
      return ref && { type: "attachmentRef", raw: ref.src, ref, block: { type: ref.image ? "attachmentImage" : "attachmentFile", attrs: blockAttrs(ref) } };
    },
  },
  parseMarkdown: (token) => {
    const r = (token as unknown as RefToken).ref;
    return { type: "attachmentInline", attrs: { ...blockAttrs(r), image: r.image } };
  },
  renderMarkdown: (node) => (node.attrs?.src as string | undefined) ?? "",
  addNodeView() {
    return view(InlineView, this.options.port);
  },
});

/** The selected attachment block, or undefined. */
function selected(state: EditorState, name?: string): NodeSelection | undefined {
  const s = state.selection;
  return s instanceof NodeSelection && (name ? s.node.type.name === name : /^attachment(Image|File)$/.test(s.node.type.name)) ? s : undefined;
}

/**
 * Keys on a selected block: `Enter` opens it (an image in the viewer, a voice note plays, a file
 * opens), `Space` opens an image too, as Finder's Quick Look (the viewer closes on it), and plays or
 * pauses a voice note; on any other block it does nothing, since typed it would replace the block. A held
 * `Space` acts once (`⌫` removes a block: ProseMirror's own). The selected
 * block is offered to `attachment.open` / `.download` through `port.selectAttachment`, a selected
 * image also to `attachment.setSize` through `port.selectImage`. The recorder's widget plugin lives here too.
 */
export const AttachmentBlocks = Extension.create<Options>({
  name: "attachmentBlocks",
  addOptions: () => ({ port: null }),
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const s = selected(this.editor.state);
        if (!s || !this.options.port) return false;
        openAttachment(this.editor, this.options.port, s.node.attrs.id as string);
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    const { port } = this.options;
    const editor = this.editor;
    if (!port) return [];
    const hook = {
      setSize(size: keyof typeof WIDTHS) {
        const s = selected(editor.state, "attachmentImage");
        if (s && !editor.isDestroyed) setWidth(editor, s.from, WIDTHS[size]);
      },
    };
    return [
      new Plugin({
        props: {
          handleKeyDown(v, e) {
            const id = e.key === " " && !e.altKey && !e.ctrlKey && !e.metaKey ? (selected(v.state)?.node.attrs.id as string | undefined) : undefined;
            if (id === undefined) return false;
            const kind = port.row(id)?.kind;
            if (e.repeat) return true;
            if (kind === KIND_AUDIO) toggleVoice(editor, id);
            else if (kind === KIND_IMAGE && !previewless(port, id)) openViewer(editor, port, id);
            return true;
          },
        },
        view: () => {
          let on = false;
          let at: string | undefined;
          return {
            update: (v) => {
              const now = selected(v.state, "attachmentImage") !== undefined;
              if (now !== on) {
                on = now;
                port.selectImage(now ? hook : null);
              }
              const id = selected(v.state)?.node.attrs.id as string | undefined;
              if (id === at) return;
              at = id;
              port.selectAttachment(id === undefined ? null : { id, open: () => openAttachment(editor, port, id), download: () => downloadOriginal(port, id) });
            },
            destroy() {
              if (on) port.selectImage(null);
              if (at !== undefined) port.selectAttachment(null);
            },
          };
        },
      }),
      recorderPlugin(),
    ];
  },
});
