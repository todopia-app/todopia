// Settings → AI assistants' chunk (`assets/assistants-[hash].js`, AI assistants spec §6): `app` loads it when the section
// shows (`app/assistants-chunk.ts`) and hands it to the settings screen, never with the shell.
export { default as AssistantsSection } from "./AssistantsSection.svelte";
