// Package layering makes the server's block layering rule mechanical: a block
// imports only blocks strictly below it.
package layering

// Layers maps each block to its layer number (1 is the lowest).
var Layers = map[string]int{
	"platform":   1,
	"identity":   2,
	"planner":    3,
	"sync":       4,
	"notify":     5,
	"imports":    5,
	"calendars":  5,
	"billing":    5,
	"growth":     5,
	"assistants": 5,
	"api":        6,
}

// Blocks maps each block to its packages, relative to internal/. Sub-packages
// are listed individually, so adding a package always forces an edit here.
var Blocks = map[string][]string{
	"platform":   {"platform/config", "platform/ratelimit", "platform/mail", "platform/push", "platform/unsplash", "platform/metno", "platform/rates", "platform/places", "platform/blob", "platform/blob/blobtest", "platform/secretbox", "platform/safehttp", "platform/msgraph", "platform/msgraph/msgraphtest", "platform/mailtoken", "platform/umami", "platform/site", "platform/log", "platform/db", "platform/db/q", "platform/db/dbtest", "platform/pb/todopia/sync/v1", "platform/arch/layering"},
	"identity":   {"identity", "identity/session", "identity/password", "identity/emailcode", "identity/oauth", "identity/oauth/oauthtest", "identity/account", "identity/attribution", "identity/grant", "identity/secret"},
	"planner":    {"planner", "planner/workspace", "planner/list", "planner/cover", "planner/task", "planner/recurrence", "planner/reminder", "planner/series", "planner/repeat", "planner/tag", "planner/goal", "planner/goalcheckin", "planner/liferecord", "planner/life", "planner/tasktag", "planner/settings", "planner/trash", "planner/attachment", "planner/calendar"},
	"sync":       {"sync", "sync/entity", "sync/engine", "sync/hub", "sync/protocol", "sync/attachments", "sync/lifephotos"},
	"notify":     {"notify", "notify/queue", "notify/loop", "notify/device", "notify/weekly"},
	"imports":    {"imports", "imports/model", "imports/ticktick", "imports/todoist", "imports/mstodo", "imports/pull", "imports/plan", "imports/run"},
	"calendars":  {"calendars", "calendars/model", "calendars/provider", "calendars/text", "calendars/google", "calendars/google/googletest", "calendars/ical", "calendars/ical/gen", "calendars/link", "calendars/link/linktest", "calendars/icloud", "calendars/icloud/icloudtest", "calendars/expand", "calendars/diff", "calendars/connect", "calendars/syncer"},
	"billing":    {"billing", "billing/access", "billing/ladder", "billing/paddle", "billing/dodo", "billing/lifecycle"},
	"growth":     {"growth", "growth/funnel"},
	"assistants": {"assistants", "assistants/actions", "assistants/tools"},
	"api":        {"api/router", "api/syncapi", "api/authapi", "api/pushapi", "api/coverapi", "api/attachmentapi", "api/lifeapi", "api/importapi", "api/calendarapi", "api/weatherapi", "api/billingapi", "api/mailapi", "api/statsapi", "api/mcpapi"},
}
