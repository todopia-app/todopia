// The lazy `task-editor` chunk's entry (M5b R1, `app/task-editor-chunk.ts`). `TaskEditor` reaches the
// lazy `editor/` chunk only through its `loadEditor` prop (a dynamic import the owner passes); it
// imports `editor/` for types only.
export { default as TaskEditor } from "./TaskEditor.svelte";
export { createAttachmentsPort } from "./attachments-port.svelte";
