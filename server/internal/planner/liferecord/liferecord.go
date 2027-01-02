package liferecord

import (
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
)

// Bounds, mirrored by the migration's CHECK constraints.
const (
	maxKeyRunes = 128
	// MaxDataBytes is the longest data, in bytes of UTF-8.
	MaxDataBytes = 131072
)

// collections are the pages' collections, mirrored by the migration's CHECK constraint,
// which still knows "goals" and "notes": the life pages kept their own until ADR 0100 and ADR 0102, and a stand may hold some (a PURGE of one lands).
var collections = map[string]bool{"habits": true, "tx": true, "books": true, "budgets": true,
	"board": true, "doc": true, "heat": true, "moods": true, "accounts": true, "moves": true, "marks": true}

// Record is one record. Two records of a workspace may have the same Collection and Key (two devices offline, ADR 0096
// §3): readers take the one that arrived last.
type Record struct {
	ID, WorkspaceID      uuid.UUID
	Collection, Key      string // create-only
	Data                 string // a JSON object
	CreatedAt, UpdatedAt time.Time
}

// Facts are the stored facts the caller loads for Validate to decide on.
type Facts struct {
	Prev *Record // the stored row, nil when absent
}

// Validate checks r against the record rules for op. A client creates, updates and purges a record; it is never in the
// trash, so DELETE and RESTORE are INVALID. A purge checks no field: the undo of a create always lands.
func Validate(r Record, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
		if f.Prev != nil {
			return planner.Reject(planner.CodeInvalid, "life record %s already exists", r.ID)
		}
		return validateFields(r)
	case planner.OpUpdate:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "life record %s not found", r.ID)
		}
		if r.Collection != f.Prev.Collection || r.Key != f.Prev.Key {
			return planner.Reject(planner.CodeInvalid, "a life record's collection and key never change")
		}
		return validateFields(r)
	case planner.OpPurge:
		if f.Prev == nil {
			return planner.Reject(planner.CodeNotFound, "life record %s not found", r.ID)
		}
		return nil
	default: // OpDelete, OpRestore
		return planner.Reject(planner.CodeInvalid, "a life record is never in the trash; delete it with a purge")
	}
}

func validateFields(r Record) *planner.Error {
	if !collections[r.Collection] {
		return planner.Reject(planner.CodeInvalid, "unknown life record collection %q", r.Collection)
	}
	if n := utf8.RuneCountInString(r.Key); n < 1 || n > maxKeyRunes || !utf8.ValidString(r.Key) || planner.HasNUL(r.Key) {
		return planner.Reject(planner.CodeInvalid, "a life record's key is valid text of 1-%d characters", maxKeyRunes)
	}
	if len(r.Data) > MaxDataBytes {
		return planner.Reject(planner.CodeInvalid, "a life record's data is at most %d bytes", MaxDataBytes)
	}
	// json.Valid lets invalid UTF-8 through inside strings; the store would refuse it.
	if !utf8.ValidString(r.Data) || !strings.HasPrefix(strings.TrimLeft(r.Data, " \t\r\n"), "{") || !json.Valid([]byte(r.Data)) {
		return planner.Reject(planner.CodeInvalid, "a life record's data must be a JSON object")
	}
	return nil
}
