package tools

import (
	"fmt"
	"time"
)

// A refusal is a tool's answer in plain words, for the assistant to relay to the person: the call changed nothing.
// The SDK sends it as the call's error result (isError), never as a protocol error.
type refusal struct {
	msg string
	// limited marks the call limit's refusal (logged as rate_limited).
	limited bool
}

func (r *refusal) Error() string { return r.msg }

// errInternal answers every failure that is not a refusal (logged with its cause, never shown).
var errInternal error = &refusal{msg: "Something went wrong in todopia. Please try again in a moment."}

// tooMany is the call limit's refusal: wait in whole seconds, rounded up (at least 1).
func tooMany(wait time.Duration) error {
	secs := max(int64((wait+time.Second-1)/time.Second), 1)
	unit := "seconds"
	if secs == 1 {
		unit = "second"
	}
	return &refusal{msg: fmt.Sprintf("Too many requests — try again in %d %s.", secs, unit), limited: true}
}
