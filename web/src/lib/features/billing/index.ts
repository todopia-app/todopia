// The billing chunk (`assets/billing-[hash].js`, billing spec §5.4): the paywall and Settings → Plan. `app` loads it when
// the paywall opens or the Plan section shows (`app/billing-chunk.ts`), never with the shell.
export { default as Paywall } from "./Paywall.svelte";
export { default as PlanSection } from "./PlanSection.svelte";
