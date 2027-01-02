# Own books and the reader

- **Status:** accepted 2027-01-02 (the owner asked to build and ship it without questions; the choices below are the agent's, his to change).
- **Decision record:** [ADR 0114](../adr/0114-own-books.md). Builds on the [life pages](2026-12-31-life-design.md) §4 and
  [ADR 0096](../adr/0096-life-records.md).

## 1. What and why

A person puts their own book on the shelf of the Books page and reads it there, on every device, from the page they were
on. The owner's references: the functions of Prestigio eReader, the look of Apple Books. A phone and a computer have a
view of their own.

**Anti-goals:** a shop, a catalogue, DRM, a converter, an editor of books. **Not now:** continuous scrolling, MOBI / AZW /
DJVU, own font files, the native clients.

## 2. Formats

| Format | How |
|---|---|
| EPUB 2 and 3 | the zip read by hand (`DecompressionStream`), the spine, `nav` or `ncx`, the cover |
| FB2, also zipped (`.fb2.zip`) | the XML in its own encoding (`windows-1251` too), sections, notes, pictures, the cover |
| PDF | `pdfjs-dist`, loaded only for a PDF |
| TXT | UTF-8, else `windows-1251`; chapters by blank lines and short headings are not guessed |

A file is told by its bytes, not its name. A protected EPUB (`META-INF/encryption.xml` over its text) and an unknown file are
refused with a sentence that says why. The largest file is 200 MB.

**A book is untrusted.** Its markup is rebuilt from an allow-list of elements and attributes (no script, no handler, no
address outside the file but a link the person clicks); of its stylesheet only typographic properties are kept, under class
names of ours. Nothing in a book is ever fetched.

## 3. Adding

- **Upload** beside Add a book on the Books page takes one or several files; so does a drop on the shelves. Each becomes a
  book with its title, author, pages and cover, first on the shelf "want to read"; a single one can be opened from its toast.
- The book's form can give a file to a book that is there, or take it away. A press on a book with a file opens it;
  the rest is in its **menu** (right button, Shift + F10, hold and let go): Read, stars, the shelf, Edit, **Save the file**,
  Remove. A book without a file still opens its window.
- The book is on the shelf at once; the file goes to the server in the background and is kept on the device, so it opens
  without a connection. Another device fetches it when it is opened first.

## 4. Data

- `books` record: `file {id, type, size, name}` and `spot {s, o, p}`: section, character inside it, and the shelf's page it was
  written with. When `page` was changed elsewhere (the slider, an assistant) `spot.p` no longer equals it and the reader
  opens by the share `page / pages`. A PDF's `s` is its page.
- `marks`, a new collection: one record per bookmark or quote: `{book, s, o, e?, text, note?, c?, at}`. A mark of a
  removed book goes with it and comes back with Undo.
- The file: a row of `life_photo` (now: a file of the life pages) and an object beside the pictures', in the same quota,
  under the same daily cleaning. It goes up and down by presigned addresses: 200 MB never pass the application server.
- Turning pages is no undo step of the planner. Inside the reader `⌘Z` / `⇧⌘Z` walk through the places one has been at, turns and
  jumps alike, as long as the book is open; marks are not among them. The place is written 3 s after the last turn, when the page is hidden and on closing.
- Pages of a book without fixed ones: 1,800 characters each, the same on every device.

## 5. The reader

One address, `/app/library/<book>`, so a reload and the browser's Back behave. It covers the window.

**The page.** One or two pages by the window's width (two from 1,000 px), a column of 30 to 75 characters. Turning: **Curl** (the
paper follows the finger and bends over the next page), **Slide**, **None**. Reduced motion means None until chosen. A
press on the sides, a swipe, arrows, Space, Page Up/Down and a sideways wheel turn.

**Tools.** Contents, bookmarks, quotes in four colours with notes, search in the whole book, reading aloud with the voices of
the device (the sentence is marked, the page turns by itself), footnotes in place, a way back after a jump, the slider with
the chapters.

**Settings**, kept per device (a phone's size is not a laptop's): theme (Light, Sepia, Dark, Black, own colours), brightness,
font (6), size, weight, line, paragraph and side spacing, first-line indent, justification, hyphenation, turning, one or two
pages, clock, screen stays on. A PDF has theme, brightness, zoom, turning and pages. Everyday ones first, the rest behind
"More".

**A phone:** the page alone; a press in the middle brings a bar above (back, title, bookmark) and below (slider, chapter and
page, contents, search, listen, Aa). Panels are sheets from below.
**A computer:** two pages, a thin bar that comes with the pointer, panels beside the page, popovers under their buttons,
keys: arrows, `⌘Z` / `⇧⌘Z` back and on, `b` bookmark, `⌘F` / `/` search, `t` contents, `+` `-` size, `f` whole screen, `Esc`.

The end: turning past the last page offers to put the book on the finished shelf; nothing is moved by itself.

## 6. Budgets

The reader, its formats and pdf.js are chunks of their own, none in a start of the calendar or of the Books page. A turn
writes transforms only. A section is laid out once per sheet and size; a turn inside it lays out nothing (counted in the
reader's browser test).
