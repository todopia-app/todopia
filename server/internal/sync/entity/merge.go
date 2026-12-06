package entity

import (
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
)

// maskRules describes which field-mask paths an entity accepts.
type maskRules struct {
	allowed    map[string]bool // any operation
	createOnly map[string]bool // only when the row is being created
	owned      map[string]bool // server-owned: never taken from a patch
}

func set(paths ...string) map[string]bool {
	m := make(map[string]bool, len(paths))
	for _, p := range paths {
		m[p] = true
	}
	return m
}

// check rejects (CodeInvalid, naming the path) every path that may not be merged.
func (r maskRules) check(kind string, mask []string, create bool) *planner.Error {
	for _, p := range mask {
		switch {
		case r.owned[p]:
			return planner.Reject(planner.CodeInvalid, "%s field %q is server-owned and cannot be set", kind, p)
		case r.allowed[p]:
		case r.createOnly[p]:
			if !create {
				return planner.Reject(planner.CodeInvalid, "%s field %q can only be set on create", kind, p)
			}
		default:
			return planner.Reject(planner.CodeInvalid, "unknown %s field %q in mask", kind, p)
		}
	}
	return nil
}

// patchAs asserts the patch message type. A nil patch is accepted only with an
// empty mask (then there is nothing to read).
func patchAs[T proto.Message](kind string, patch proto.Message, mask []string) (T, *planner.Error) {
	var zero T
	if patch == nil {
		if len(mask) > 0 {
			return zero, planner.Reject(planner.CodeInvalid, "%s patch is missing", kind)
		}
		return zero, nil
	}
	p, ok := patch.(T)
	if !ok {
		return zero, planner.Reject(planner.CodeInvalid, "patch is not a %s message", kind)
	}
	if !p.ProtoReflect().IsValid() {
		if len(mask) > 0 {
			return zero, planner.Reject(planner.CodeInvalid, "%s patch is missing", kind)
		}
		return zero, nil
	}
	return p, nil
}
