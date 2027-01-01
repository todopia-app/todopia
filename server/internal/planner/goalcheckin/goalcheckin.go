package goalcheckin

import (
	"math"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
)

// SourceManual is a value typed by the user (pb CHECKIN_SOURCE_MANUAL): the only source, the seam for automatic ones.
const SourceManual int32 = 1

// Checkin is one logged value of a goal on a date. Readers take, per date, the row with the latest CreatedAt (the
// server stamps it at arrival); two devices that log one day offline keep both rows (spec §4.2).
type Checkin struct {
	ID, WorkspaceID, GoalID uuid.UUID
	Date                    string // YYYY-MM-DD, a floating local date (invariant 10)
	Value                   float64
	Source                  int32
	CreatedAt, UpdatedAt    time.Time
	DeletedAt               *time.Time // set only with its goal's trash batch
	TrashBatchID            *uuid.UUID
}

// Facts are the stored facts the caller loads for Validate to decide on.
type Facts struct {
	Prev *Checkin // the stored row (trashed included), nil when absent
	// GoalFound, GoalLive and GoalSameWS describe the check-in's goal; GoalStartDate is its start_date.
	GoalFound, GoalLive, GoalSameWS bool
	GoalStartDate                   string
	// GoalBySteps: the goal is measured by its steps (ADR 0100), so nobody would read a number logged on it.
	GoalBySteps bool
	// ClientToday is the latest date any client's today can be (YYYY-MM-DD): the caller's UTC today + 1 day, as
	// goal.Facts.ClientToday. Date may not be after it.
	ClientToday string
}

// Validate checks c against the check-in rules for op, given facts f. Create and update need a live goal of the
// workspace that is measured by a number, and check the fields; update needs a live stored row; purge needs a stored row (live or trashed with its
// goal) and checks nothing else, so the undo of a create always lands. A client DELETE or RESTORE is INVALID: a
// check-in is trashed and restored only with its goal (the goal codec's cascade), and deleted by a PURGE.
func Validate(c Checkin, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
		if f.Prev != nil {
			return planner.Reject(planner.CodeInvalid, "check-in %s already exists", c.ID)
		}
		return validateFields(c, f)
	case planner.OpUpdate:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "check-in %s not found", c.ID)
		}
		if f.Prev.DeletedAt != nil {
			return planner.Reject(planner.CodeDeleted, "check-in %s is in the trash with its goal", c.ID)
		}
		return validateFields(c, f)
	case planner.OpPurge:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "check-in %s not found", c.ID)
		}
		return nil
	default: // OpDelete, OpRestore
		return planner.Reject(planner.CodeInvalid, "a check-in is trashed and restored only with its goal; delete it with a purge")
	}
}

func validateFields(c Checkin, f Facts) *planner.Error {
	switch {
	case !f.GoalFound || !f.GoalSameWS:
		return planner.Reject(planner.CodeInvalid, "goal %s not found", c.GoalID)
	case !f.GoalLive:
		return planner.Reject(planner.CodeInvalid, "goal %s is in the trash", c.GoalID)
	case f.GoalBySteps:
		return planner.Reject(planner.CodeInvalid, "goal %s is measured by its steps", c.GoalID)
	}
	if !validDate(c.Date) {
		return planner.Reject(planner.CodeInvalid, "date must be a YYYY-MM-DD date")
	}
	if c.Date < f.GoalStartDate {
		return planner.Reject(planner.CodeInvalid, "date %s is before the goal's start date %s", c.Date, f.GoalStartDate)
	}
	if c.Date > f.ClientToday {
		return planner.Reject(planner.CodeInvalid, "date %s is in the future", c.Date)
	}
	if math.IsNaN(c.Value) || math.IsInf(c.Value, 0) {
		return planner.Reject(planner.CodeInvalid, "value must be finite")
	}
	if c.Source != SourceManual {
		return planner.Reject(planner.CodeInvalid, "unknown check-in source %d", c.Source)
	}
	return nil
}

// validDate reports whether s is a strict YYYY-MM-DD calendar date.
func validDate(s string) bool {
	_, err := time.Parse(time.DateOnly, s)
	return err == nil && len(s) == len(time.DateOnly)
}
