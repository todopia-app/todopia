package planner

import (
	"fmt"
	"strings"

	"github.com/google/uuid"
)

// Op is the kind of mutation being validated.
type Op int

// Mutation operations.
const (
	OpCreate Op = iota
	OpUpdate
	OpDelete
	OpRestore
	OpPurge
)

// Code is a domain reject code (spec §4.4).
type Code int

// Reject codes.
const (
	CodeDeleted Code = iota
	CodeNotFound
	CodeInvalid
	CodeDepthExceeded
	CodeCycle
	CodeInboxImmutable
	CodeHasChildren
	CodeForbidden
	// CodeQuotaExceeded: an attachment CREATE over the user's storage quota (M5d A6).
	CodeQuotaExceeded
	// CodePaymentRequired: a data mutation of a workspace without access (billing spec §5.3, ADR 0064).
	CodePaymentRequired
)

// MaxDepth is the deepest allowed nesting of lists and tasks (the root has depth 1).
const MaxDepth = 10

// Error is a domain rejection with a stable code and a human-readable message.
type Error struct {
	Code    Code
	Message string
}

// Error implements error.
func (e *Error) Error() string { return e.Message }

// Reject builds an Error with a formatted message.
func Reject(c Code, format string, args ...any) *Error {
	return &Error{Code: c, Message: fmt.Sprintf(format, args...)}
}

// IsValidSortKey reports whether k is a valid fractional sort key: non-empty,
// base-62 characters only, and not ending in '0'.
func IsValidSortKey(k string) bool {
	if k == "" || k[len(k)-1] == '0' {
		return false
	}
	for i := 0; i < len(k); i++ {
		c := k[i]
		if (c < '0' || c > '9') && (c < 'A' || c > 'Z') && (c < 'a' || c > 'z') {
			return false
		}
	}
	return true
}

// CheckAncestry enforces the no-cycle and depth rules for an entity at a new
// position. ancestorIDs lists the ancestors of that position starting at the
// parent and going upward. subtreeHeight is the height of the live subtree
// rooted at the entity (1 = a leaf; values below 1 count as 1), so the deepest
// node ends up at depth len(ancestorIDs)+subtreeHeight, which must be <= MaxDepth.
func CheckAncestry(id uuid.UUID, ancestorIDs []uuid.UUID, subtreeHeight int) *Error {
	for _, a := range ancestorIDs {
		if a == id {
			return Reject(CodeCycle, "%s cannot be placed under its own descendant", id)
		}
	}
	if subtreeHeight < 1 {
		subtreeHeight = 1
	}
	if len(ancestorIDs)+subtreeHeight > MaxDepth {
		return Reject(CodeDepthExceeded, "nesting deeper than %d levels", MaxDepth)
	}
	return nil
}

// HasNUL reports whether s contains U+0000, which Postgres text columns cannot
// store; validation rejects it so it cannot abort a whole push.
func HasNUL(s string) bool { return strings.ContainsRune(s, 0) }
