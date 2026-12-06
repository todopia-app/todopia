// Package calendars is the external calendars block (layer 5, spec 2026-11-27, ADR 0045): it
// connects provider accounts (Google in step 1), keeps their events in a server-only source table,
// expands them into occurrences inside a window of dates and writes the differences as system
// mutations of the calendar_account, external_calendar and external_event kinds. Its packages are
// model, google, expand, diff, connect and sync; see AGENTS.md.
package calendars
