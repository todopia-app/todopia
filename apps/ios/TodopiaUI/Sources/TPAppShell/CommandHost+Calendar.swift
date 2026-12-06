// The calendar's gestures run through the undo surface (a move or a reschedule there says so with Undo, as a tab's
// gesture on Android): TPComponents cannot see TPCalendar's protocol, so the conformance lives at the composition root.
import TPCalendar
import TPComponents

extension CommandHost: CalendarCommandRunner {}
