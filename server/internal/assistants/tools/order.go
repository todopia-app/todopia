package tools

import (
	"errors"
	"slices"
	"strings"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/life"
)

// Putting a thing before or after another (ADR 0103): goals and tasks by their fractional key, the life pages' lists by
// their number.

// keyed is a row of an ordered set.
type keyed struct {
	id  uuid.UUID
	key string
}

// maxKey is the longest key a drop makes before the set gets new ones (web/src/lib/model/order.ts MAX_KEY_LENGTH, ADR 0006).
const maxKey = 24

// dropKeys are the keys that put id right before target among set, or right after it: one, between its neighbours; all of the set's
// that change when there is no room (the web's keyForDrop). nil: it stands there already. set is in order, id in it or not.
func dropKeys(set []keyed, id, target uuid.UUID, after bool) map[uuid.UUID]string {
	others := slices.DeleteFunc(slices.Clone(set), func(k keyed) bool { return k.id == id })
	at := slices.IndexFunc(others, func(k keyed) bool { return k.id == target })
	if after {
		at++
	}
	if was := slices.IndexFunc(set, func(k keyed) bool { return k.id == id }); was == at {
		return nil
	}
	a, b := "", ""
	if at > 0 {
		a = others[at-1].key
	}
	if at < len(others) {
		b = others[at].key
	}
	if a == "" || b == "" || a < b {
		if key := planner.KeyBetween(a, b); len(key) <= maxKey {
			return map[uuid.UUID]string{id: key}
		}
	}
	out := map[uuid.UUID]string{}
	for i, key := range planner.KeysAfter("", len(others)+1) {
		switch {
		case i == at:
			out[id] = key
		case i < at && others[i].key != key:
			out[others[i].id] = key
		case i > at && others[i-1].key != key:
			out[others[i-1].id] = key
		}
	}
	return out
}

var errBeforeAndAfter = errors.New("give before or after, not both")

// beside reads before and after: the one given and whether it is after; "" when none is.
func beside(before, after string) (target string, isAfter bool, err error) {
	before, after = strings.TrimSpace(before), strings.TrimSpace(after)
	if before != "" && after != "" {
		return "", false, errBeforeAndAfter
	}
	return before + after, after != "", nil
}

// placeLife puts the item key of a life list before or after the one find names, as the page's drag does.
func placeLife(r *life.Records, collection, key, before, after string, find func(arg string) (string, error)) error {
	arg, isAfter, err := beside(before, after)
	if err != nil || arg == "" {
		return err
	}
	target, err := find(arg)
	if err != nil {
		return err
	}
	if target == key {
		return errors.New("it cannot stand beside itself")
	}
	var keys []string
	for _, i := range r.List(collection) {
		switch {
		case i.Key == key:
		case i.Key == target && isAfter:
			keys = append(keys, target, key)
		case i.Key == target:
			keys = append(keys, key, target)
		default:
			keys = append(keys, i.Key)
		}
	}
	r.Arrange(collection, keys)
	return nil
}
