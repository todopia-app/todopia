# ADR 0114 — A person's own books: the file beside the pictures, the place in the book, our own reader

- **Status:** accepted 2027-01-02 (the agent's decision under the owner's request to build and ship without questions; his to change).
- **Context:** [own books spec](../specs/2027-01-02-book-reader-design.md); [ADR 0096](0096-life-records.md) §6 (pictures are
  not attachments), [ADR 0022](0022-attachments.md) (presigned uploads, one quota, deletion outbox).

## Decision

1. **A book's file is a file of the life pages**, as a picture is: a row of `life_photo` and the object
   `ws/<workspace>/life/<id>/o`. Same quota, same daily cleaning by what the records mention, same deletion with the
   account. The table keeps its name; its `mime` says what it holds, and each route answers only for its own kinds.
2. **It travels by presigned addresses**, unlike a picture: up to 200 MB would otherwise pass the application server, and
   its tunnel, twice. The row is written before the object, with the size and type the address is signed for. The server
   never reads the file, so it is handed out as a download of no particular type.
3. **The place read to is in the `books` record**, as section and character; bookmarks and quotes are records of a new
   collection, `marks`. A place is one value where the last device wins; two quotes made on two devices must both stay.
4. **Our own renderer for EPUB, FB2 and TXT**: their markup rebuilt from an allow-list into the page's own document, paginated
   by CSS columns. `pdfjs-dist` for PDF.
5. **The reader's settings are the device's**, in local storage, and no commands: they have no meaning outside the reader, and a
   size that is right on a phone is wrong on a laptop.

## Rejected

- `epub.js`: unmaintained, renders through `srcdoc` iframes that our Content-Security-Policy and selection across pages fight.
  `foliate-js`: good, but not published as a package and with its own paginator, which has no curl.
- The book's own HTML in a sandboxed iframe: safe, yet fonts, selection, marks and the curl would each need a bridge.
- A shadow root: selection inside one is reported differently by every engine.
- Converting on the server: a parser of hostile files in Go beside everybody's data, for something a browser does.

## Consequences

- An older client sees the book without Read and keeps `file` and `spot` when it writes (unknown fields stay).
- A file that is larger than the quota stays on its device, as a picture does, and says so.
- Migration 00084 comes before the web.
