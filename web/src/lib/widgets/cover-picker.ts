// The lazy `cover-picker` chunk's entry (task cover A29, `app/cover-picker-chunk.ts`): the Unsplash
// picker and the task editor's cover parts (`EditorCover`: the strip's credit, Change and Reposition,
// and the picker at the editor's top). `TaskEditor` reaches it only through its `loadCoverPicker` prop
// (a dynamic import the host passes) and imports it for types only.
export { default as CoverPicker } from "./cover/CoverPicker.svelte";
export { default as EditorCover } from "./cover/EditorCover.svelte";
