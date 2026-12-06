// The rare command steps in one lazy chunk (`assets/rare-steps-[hash].js`, shell cuts 2026-11-23): the trash commands'
// steps (`trash-step.ts` with `model/trash`) and `task.deleteRepeat`'s (`repeat-delete-step.ts`). Each was a chunk
// of its own; a chunk's loader, idle preload and size entry cost more than the second step saves, so they share
// one, loaded by `rare-steps-chunk.ts` (the facade the bundler names the chunk by). Nothing but those two modules
// is in it, and it imports nothing of `defs/` (which loads it: a cycle).

export * from "./trash-step";
export * from "./repeat-delete-step";
