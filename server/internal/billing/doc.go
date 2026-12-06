// Package billing is the billing block (billing spec 2026-12-04-billing-design, ADR 0064): an account's access as
// the synced entitlement row, computed by billing/access from the billing facts (the trial, a lifetime, Paddle's
// subscriptions) and written only through the sync engine; the trial's start at sign-up, the reconcile at start and
// the comp (worker billing-grant). billing/ladder is the Founding Lifetime's price. See AGENTS.md.
package billing
