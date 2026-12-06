package attachment

import (
	"strings"

	"github.com/google/uuid"
)

const (
	refPrefix = "att:"
	uuidLen   = 36
)

// MayRefer is the cheap pre-check of Refs: false means Refs(md) is nil (md holds no "att:"), so a
// description without one needs no reference bookkeeping.
func MayRefer(md string) bool { return strings.Contains(md, refPrefix) }

// Refs returns the attachments a description refers to: every `att:` followed by a canonical
// lowercase UUID, wherever it stands (code spans and fences included: over-counting only keeps a
// file alive, A3), unique, in order of first occurrence; nil when there is none. What follows the
// UUID (`?w=50`, `)`) is not part of it. Upper case is not a reference. The web client's
// attachmentRefs implements the same rule (corpus proto/testdata/attachments/refs.json).
func Refs(md string) []uuid.UUID {
	var out []uuid.UUID
	for i := 0; ; {
		j := strings.Index(md[i:], refPrefix)
		if j < 0 {
			return out
		}
		start := i + j + len(refPrefix)
		i = start
		if len(md)-start < uuidLen || !canonical(md[start:start+uuidLen]) {
			continue
		}
		u, err := uuid.Parse(md[start : start+uuidLen])
		if err != nil {
			continue
		}
		seen := false
		for _, v := range out {
			if v == u {
				seen = true
				break
			}
		}
		if !seen {
			out = append(out, u)
		}
		i = start + uuidLen
	}
}

// canonical reports whether s (36 bytes) is a lowercase 8-4-4-4-12 hex UUID.
func canonical(s string) bool {
	for k := 0; k < uuidLen; k++ {
		c := s[k]
		if k == 8 || k == 13 || k == 18 || k == 23 {
			if c != '-' {
				return false
			}
		} else if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}
