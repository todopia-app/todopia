// The billing bar's chunk (`assets/billing-bar-[hash].js`, billing spec §5.4): the top bar's trial chip and the expired
// banner, loaded by `app` only while billing is on (`access.current.billing`), so self-host and paid accounts that
// never see either pay nothing for them. The paywall's host is here too (it loads the paywall's chunk when it opens),
// so the shell holds no billing UI code at all: billing.open needs billing on, so the bar is always loaded first.
export { default as ExpiredBanner } from "./ExpiredBanner.svelte";
export { default as LifetimeOffer } from "./LifetimeOffer.svelte";
export { default as PaywallHost } from "./PaywallHost.svelte";
export { default as TrialChip } from "./TrialChip.svelte";
export { accountPlan, chipOf, offersLifetime, planOf, showsBanner } from "./plan-text";
