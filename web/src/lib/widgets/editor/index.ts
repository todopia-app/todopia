// The lazily loaded editor chunk (`editor`): the only entry into `widgets/editor/`, imported with a
// dynamic `import()` (spec M2c §6.5, §8; `pnpm layers` forbids a static import). The `TaskEditor`
// mounts `MarkdownEditor` from the loaded module; the app preloads the table chunk through
// `loadTables` once the page is idle after this chunk (the polish amendment of spec §6.5), and the
// attachments chunk through `loadAttachments` (M5d A28).
export { default as MarkdownEditor } from "./MarkdownEditor.svelte";
export { loadTables } from "./tables-chunk";
export { loadAttachments } from "./attachments-chunk";
