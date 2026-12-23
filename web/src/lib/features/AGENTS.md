# features/

**What it is:** One directory per feature: calendar, sidebar (lists and, as a mode, the backlog), task-modal, search, palette, trash, goals, onboarding, settings, auth.
**Layer:** features/ — rank 6 in `scripts/layers.mjs` (`LAYERS`); spec §4.2.
**May import:** core, sync, auth, ui, model, search, commands, widgets.
**Must not import:** app, and any other feature (rule `no-cross-feature`).
**Invariants:** Features never import each other; shared code moves down to widgets/, cross-feature actions go through commands/. Each feature directory carries its own AGENTS.md.
**Non-obvious facts:** Layering is enforced by `pnpm layers` (dependency-cruiser, rules generated from `LAYERS`). Update this file in the same commit as any change that alters it. Features so far: `auth` (M1b), `sidebar` and `account` (M1c), `calendar` (M3a: the calendar grid in the shell's main area), `palette` (M4a: the `⌘K` command palette and the `?` shortcut sheet, mounted by `app`'s `OverlayHost`); `trash` (M5a: the trash panel, a lazy chunk mounted by `app`'s shell; there is no `backlog` feature: the backlog is a mode of `sidebar`); `onboarding` (2026-11-30, the live demo in it since 2026-12-23: the welcome tour, a lazy chunk mounted by `app`'s shell); `goals` (2026-12-13: the goal page and its host in the calendar's area, a lazy chunk mounted by `app`'s shell); `assistants` (AI assistants spec 2026-12-13 §1.1, §6: Settings → AI assistants, a lazy section `app` hands to the settings screen as a snippet); the others are filled later.
