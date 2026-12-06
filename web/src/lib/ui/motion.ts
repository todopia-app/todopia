/**
 * Length of the completion moment ("Sparks", spec 2026-11-18-completion-moment §1): the `Checkbox`
 * keeps its `completing` class this long (its spring, check draw and rays end within it: the last
 * ray's 70 + 460 ms), `celebrate` marks an id for it, and the Inbox sidebar keeps a just-completed
 * row in place for it (features/sidebar `LINGER_MS`). Change it here only, so they stay in step.
 */
export const COMPLETE_MS = 540;
