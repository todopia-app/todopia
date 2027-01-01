package tools

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Connected calendars (ADR 0103): an assistant shows, hides, colours and renames them for the person, and learns nothing
// of them. /privacy promises that what Google, Outlook and iCloud give is used only to show events beside the tasks, and a
// calendar's name is part of it: so the person names the calendar, and no answer names one they did not.

const toolUpdateCalendars = "update_calendars"

// CalendarPatch is one connected calendar's change.
type CalendarPatch struct {
	Calendar string `json:"calendar" jsonschema:"Its name, in the person's words: ask them, todopia does not list the names here. all means every one."`
	Shown    *bool  `json:"shown,omitempty" jsonschema:"Whether its events show in the calendar."`
	Only     bool   `json:"only,omitempty" jsonschema:"true shows this one and hides the others."`
	Color    string `json:"color,omitempty" jsonschema:"blue, green, red, orange, purple, pink, amber or neutral."`
	Name     string `json:"name,omitempty" jsonschema:"A new name; only a calendar added by its link can be renamed."`
}

// UpdateCalendarsIn is update_calendars' input.
type UpdateCalendarsIn struct {
	Calendars []CalendarPatch `json:"calendars" jsonschema:"1 to 50 changes, in order."`
	Summary   string          `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia."`
}

// UpdateCalendarsOut is update_calendars' answer.
type UpdateCalendarsOut struct {
	ActionID string    `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string    `json:"summary"`
	Shown    int       `json:"shown" jsonschema:"How many connected calendars show now."`
	Hidden   int       `json:"hidden"`
	Failed   []Failure `json:"failed"`
	Undo     string    `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

func addUpdateCalendars(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolUpdateCalendars, "Show or hide connected calendars",
		"Shows, hides, colours or renames the calendars the person connected (Google, Outlook, iCloud, a link), named by them, in one change they can undo. "+
			"Their names and events are not available here. To connect or disconnect one, the person opens Settings → Connected calendars.", false), t.updateCalendars)
}

func (t *toolset) updateCalendars(ctx context.Context, c Caller, in UpdateCalendarsIn) (UpdateCalendarsOut, error) {
	switch n := len(in.Calendars); {
	case n == 0:
		return UpdateCalendarsOut{}, &refusal{msg: "Say which calendar to change and how."}
	case n > maxOrganize:
		return UpdateCalendarsOut{}, &refusal{msg: fmt.Sprintf("At most %d changes in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return UpdateCalendarsOut{}, err
	}
	rows, err := t.q.AssistantCalendars(ctx, pgUUID(c.WorkspaceID))
	if err != nil {
		return UpdateCalendarsOut{}, fmt.Errorf("%s: %w", toolUpdateCalendars, err)
	}
	if len(rows) == 0 {
		return UpdateCalendarsOut{}, &refusal{msg: "The person has no connected calendar. They connect one in todopia: Settings → Connected calendars."}
	}
	before := slices.Clone(rows)
	for i, p := range in.Calendars {
		if err := changeCalendars(rows, p); err != nil {
			return UpdateCalendarsOut{}, itemRefusal(toolUpdateCalendars, numbered("Calendar", i, p.Calendar), err)
		}
	}
	out := UpdateCalendarsOut{Failed: []Failure{}}
	var muts []*pb.Mutation
	var parts []part
	for i, r := range rows {
		var paths []string
		was, now := before[i].ExternalCalendar, r.ExternalCalendar
		if now.Hidden != was.Hidden {
			paths = append(paths, "hidden")
		}
		if now.Color != was.Color {
			paths = append(paths, "color")
		}
		if now.Name != was.Name {
			paths = append(paths, "name")
		}
		if out.Shown++; now.Hidden {
			out.Shown--
			out.Hidden++
		}
		if len(paths) > 0 {
			parts = append(parts, part{item: 0})
			muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, Id: uuid.UUID(now.ID.Bytes).String(), Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: paths},
				Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: &pb.ExternalCalendar{Hidden: now.Hidden, Color: now.Color, Name: now.Name}}})
		}
	}
	if len(muts) == 0 {
		out.Summary = nothingChanged
		return out, nil
	}
	if out.Summary = summary; summary == "" {
		out.Summary = countSummary("Changed", len(muts), "connected calendar")
	}
	id, results, err := t.push(ctx, c, toolUpdateCalendars, out.Summary, muts)
	if err != nil {
		return UpdateCalendarsOut{}, err
	}
	_, out.Failed = failures(parts, results, []string{"A connected calendar"})
	out.ActionID, out.Undo = actionText(id)
	return out, nil
}

// changeCalendars makes p's change in rows.
func changeCalendars(rows []q.AssistantCalendarsRow, p CalendarPatch) error {
	if p.Shown == nil && !p.Only && p.Color == "" && p.Name == "" {
		return errors.New("nothing to change: give shown, only, color or name")
	}
	arg := strings.TrimSpace(p.Calendar)
	all := strings.EqualFold(arg, "all")
	var named []int
	for i, r := range rows {
		if all || strings.EqualFold(strings.TrimSpace(r.ExternalCalendar.Name), arg) {
			named = append(named, i)
		}
	}
	switch {
	case len(named) == 0:
		return errors.New("no connected calendar has that name: ask the person how it is called in todopia")
	case len(named) > 1 && p.Name != "":
		return errors.New("several calendars are called so: the person renames the right one in Settings → Connected calendars")
	case p.Only && (all || p.Shown != nil):
		return errors.New("only names one calendar and says already that it shows")
	}
	color := ""
	if p.Color != "" {
		var err error
		if color, err = readHue(p.Color); err != nil {
			return err
		}
	}
	name := ""
	if p.Name != "" {
		var err error
		if name, err = oneLine("its new name", p.Name, 200); err != nil {
			return err
		}
		if rows[named[0]].Provider != calendar.ProviderLink {
			return errors.New("only a calendar added by its link can be renamed; the others are called as Google, Outlook or iCloud call them")
		}
	}
	if p.Only {
		for i := range rows {
			rows[i].ExternalCalendar.Hidden = true
		}
	}
	for _, i := range named {
		cal := &rows[i].ExternalCalendar
		if p.Only {
			cal.Hidden = false
		} else if p.Shown != nil {
			cal.Hidden = !*p.Shown
		}
		if color != "" {
			cal.Color = color
		}
		if name != "" {
			cal.Name = name
		}
	}
	return nil
}
