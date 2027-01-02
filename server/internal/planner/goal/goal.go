package goal

import (
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/list"
)

const (
	maxTitleRunes  = 200
	maxUnitRunes   = 24
	maxPrefixRunes = 3
	maxMilestones  = 10
	maxWhyRunes    = 5000
)

// Measure is how far a goal is counted (ADR 0100).
type Measure string

const (
	// MeasureNumber is a number moving from a start to a target; the zero Measure reads as it.
	MeasureNumber Measure = "number"
	// MeasureSteps is the share of the goal's steps that are done.
	MeasureSteps Measure = "steps"
)

// Areas are the life areas a goal may belong to, the web's AREA_IDS.
var Areas = []string{"body", "mind", "work", "money", "home", "social", "growth"}

// areaColors is the hue nearest to each area's own colour, the web's areaHue: a new goal takes its area's.
var areaColors = map[string]string{"body": "orange", "mind": "purple", "work": "blue", "money": "green", "home": "amber", "social": "pink", "growth": "blue"}

// AreaColor is the hue of a life area; "" for none.
func AreaColor(area string) string { return areaColors[area] }

// Goal is a number moving from StartValue to TargetValue (either direction: a weight goal goes down) or, with
// MeasureSteps, the steps linked to it: its numbers are then kept and checked as they are, and nobody reads them.
type Goal struct {
	ID, WorkspaceID                     uuid.UUID
	Title, Color, Unit, Prefix, SortKey string
	StartValue, TargetValue             float64
	StartDate, Deadline                 string // YYYY-MM-DD floating local dates (invariant 10); Deadline "" = none
	Milestones                          []float64
	Measure                             Measure
	Why, Area                           string // Area "" = none
	CreatedAt, UpdatedAt                time.Time
	DeletedAt                           *time.Time
	TrashBatchID                        *uuid.UUID
}

// Normalize trims the title, the unit, the prefix and the reason, and gives a goal without a measure the number. Run it
// before Validate.
func Normalize(g *Goal) {
	if g.Measure == "" {
		g.Measure = MeasureNumber
	}
	g.Why = strings.TrimSpace(g.Why)
	g.Title = strings.TrimSpace(g.Title)
	g.Unit = strings.TrimSpace(g.Unit)
	g.Prefix = strings.TrimSpace(g.Prefix)
}

// Facts are the stored facts the caller loads for Validate to decide on.
type Facts struct {
	Prev *Goal // the stored row (trashed included), nil when absent
	// EarliestCheckin is the date of the goal's earliest live check-in, "" when it has none (or the caller knows the
	// start date did not move): an UPDATE may not move StartDate after it.
	EarliestCheckin string
	// ClientToday is the latest date any client's today can be (YYYY-MM-DD): the server cannot know a client's zone,
	// so the caller passes its UTC today + 1 day (no zone is a day ahead of UTC). StartDate may not be after it.
	ClientToday string
}

// Validate checks g against the goal rules for op, given facts f. Create and update check the fields; update and
// delete need a live stored row; purge needs a stored row (live or trashed). The codec checks the trash batch of a
// delete. Restore goes through sync/entity Entity.Restore, never Validate.
func Validate(g Goal, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
		if f.Prev != nil {
			return planner.Reject(planner.CodeInvalid, "goal %s already exists", g.ID)
		}
		return validateFields(g, f)
	case planner.OpUpdate:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "goal %s not found", g.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "goal %s is in the trash", g.ID)
		}
		if e := validateFields(g, f); e != nil {
			return e
		}
		if f.EarliestCheckin != "" && g.StartDate > f.EarliestCheckin {
			return planner.Reject(planner.CodeInvalid, "start_date %s is after the goal's earliest check-in (%s)", g.StartDate, f.EarliestCheckin)
		}
		return nil
	case planner.OpDelete:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "goal %s not found", g.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "goal %s is already in the trash", g.ID)
		}
		return nil
	case planner.OpPurge:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "goal %s not found", g.ID)
		}
		return nil
	default:
		return planner.Reject(planner.CodeInvalid, "unsupported operation")
	}
}

func validateFields(g Goal, f Facts) *planner.Error {
	if planner.HasNUL(g.Title) || planner.HasNUL(g.Color) || planner.HasNUL(g.Unit) || planner.HasNUL(g.Prefix) || planner.HasNUL(g.SortKey) ||
		planner.HasNUL(g.Why) {
		return planner.Reject(planner.CodeInvalid, "text fields must not contain NUL characters")
	}
	if n := utf8.RuneCountInString(strings.TrimSpace(g.Title)); n < 1 || n > maxTitleRunes {
		return planner.Reject(planner.CodeInvalid, "title must be 1-%d characters", maxTitleRunes)
	}
	if g.Color == "" || !list.ValidColor(g.Color) {
		return planner.Reject(planner.CodeInvalid, "color must be one of %s", strings.Join(list.Hues, ", "))
	}
	if utf8.RuneCountInString(g.Unit) > maxUnitRunes {
		return planner.Reject(planner.CodeInvalid, "unit must be at most %d characters", maxUnitRunes)
	}
	if utf8.RuneCountInString(g.Prefix) > maxPrefixRunes {
		return planner.Reject(planner.CodeInvalid, "prefix must be at most %d characters", maxPrefixRunes)
	}
	if utf8.RuneCountInString(g.Why) > maxWhyRunes {
		return planner.Reject(planner.CodeInvalid, "the description must be at most %d characters", maxWhyRunes)
	}
	if g.Area != "" && !slices.Contains(Areas, g.Area) {
		return planner.Reject(planner.CodeInvalid, "area must be empty or one of %s", strings.Join(Areas, ", "))
	}
	if g.Measure != "" && g.Measure != MeasureNumber && g.Measure != MeasureSteps {
		return planner.Reject(planner.CodeInvalid, "unknown measure")
	}
	if !finite(g.StartValue) || !finite(g.TargetValue) {
		return planner.Reject(planner.CodeInvalid, "start_value and target_value must be finite")
	}
	if g.TargetValue == g.StartValue {
		return planner.Reject(planner.CodeInvalid, "target_value must differ from start_value")
	}
	if !validDate(g.StartDate) {
		return planner.Reject(planner.CodeInvalid, "start_date must be a YYYY-MM-DD date")
	}
	if g.StartDate > f.ClientToday {
		return planner.Reject(planner.CodeInvalid, "start_date %s is in the future", g.StartDate)
	}
	if g.Deadline != "" && (!validDate(g.Deadline) || g.Deadline <= g.StartDate) {
		return planner.Reject(planner.CodeInvalid, "deadline must be a YYYY-MM-DD date after start_date, or empty")
	}
	if e := validateMilestones(g); e != nil {
		return e
	}
	if !planner.IsValidSortKey(g.SortKey) {
		return planner.Reject(planner.CodeInvalid, "invalid sort key")
	}
	return nil
}

// validateMilestones: at most maxMilestones, each strictly between the start and the target, strictly monotonic from
// the start toward the target (so unique and sorted in the goal's direction).
func validateMilestones(g Goal) *planner.Error {
	if len(g.Milestones) > maxMilestones {
		return planner.Reject(planner.CodeInvalid, "a goal has at most %d milestones", maxMilestones)
	}
	dir := 1.0
	if g.TargetValue < g.StartValue {
		dir = -1
	}
	last := g.StartValue
	for _, m := range g.Milestones {
		if !finite(m) {
			return planner.Reject(planner.CodeInvalid, "milestones must be finite")
		}
		if (m-last)*dir <= 0 || (g.TargetValue-m)*dir <= 0 {
			return planner.Reject(planner.CodeInvalid, "milestones must be unique, strictly between start_value and target_value, "+
				"sorted from the start toward the target")
		}
		last = m
	}
	return nil
}

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// validDate reports whether s is a strict YYYY-MM-DD calendar date.
func validDate(s string) bool {
	_, err := time.Parse(time.DateOnly, s)
	return err == nil && len(s) == len(time.DateOnly)
}
