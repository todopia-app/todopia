package liferecord_test

import (
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/liferecord"
)

func valid() liferecord.Record {
	return liferecord.Record{ID: uuid.New(), WorkspaceID: uuid.New(), Collection: "moods", Key: "2026-12-31", Data: `{"mood":4}`}
}

func code(c planner.Code) *planner.Code { return &c }

func check(t *testing.T, err *planner.Error, want *planner.Code) {
	t.Helper()
	switch {
	case want == nil && err != nil:
		t.Fatalf("want accepted, got %v (code %d)", err, err.Code)
	case want != nil && err == nil:
		t.Fatalf("want code %d, got accepted", *want)
	case want != nil && err.Code != *want:
		t.Fatalf("want code %d, got %d (%v)", *want, err.Code, err)
	}
}

// ofSize is a JSON object of exactly n bytes.
func ofSize(n int) string { return `{"a":"` + strings.Repeat("x", n-8) + `"}` }

func TestValidateFields(t *testing.T) {
	invalid := code(planner.CodeInvalid)
	tests := []struct {
		name string
		mod  func(r *liferecord.Record)
		want *planner.Code // nil = accepted
	}{
		{"valid", func(*liferecord.Record) {}, nil},
		{"empty object", func(r *liferecord.Record) { r.Data = "{}" }, nil},
		{"object with space around it", func(r *liferecord.Record) { r.Data = " \n{\"a\": [1, null]}\t" }, nil},
		{"an escaped NUL inside data", func(r *liferecord.Record) { r.Data = `{"a":"\u0000"}` }, nil},
		{"the longest data", func(r *liferecord.Record) { r.Data = ofSize(liferecord.MaxDataBytes) }, nil},
		{"the longest key, in characters", func(r *liferecord.Record) { r.Key = strings.Repeat("я", 128) }, nil},

		{"unknown collection", func(r *liferecord.Record) { r.Collection = "tasks" }, invalid},
		{"no collection", func(r *liferecord.Record) { r.Collection = "" }, invalid},
		{"no key", func(r *liferecord.Record) { r.Key = "" }, invalid},
		{"key too long", func(r *liferecord.Record) { r.Key = strings.Repeat("k", 129) }, invalid},
		{"NUL in the key", func(r *liferecord.Record) { r.Key = "a\x00b" }, invalid},
		{"key not UTF-8", func(r *liferecord.Record) { r.Key = "a\xff" }, invalid},
		{"no data", func(r *liferecord.Record) { r.Data = "" }, invalid},
		{"data too long", func(r *liferecord.Record) { r.Data = ofSize(liferecord.MaxDataBytes + 1) }, invalid},
		{"data not JSON", func(r *liferecord.Record) { r.Data = `{"a":` }, invalid},
		{"something after the object", func(r *liferecord.Record) { r.Data = `{} {}` }, invalid},
		{"an array", func(r *liferecord.Record) { r.Data = `[{}]` }, invalid},
		{"a string", func(r *liferecord.Record) { r.Data = `"{}"` }, invalid},
		{"null", func(r *liferecord.Record) { r.Data = `null` }, invalid},
		{"data not UTF-8", func(r *liferecord.Record) { r.Data = "{\"a\":\"\xff\"}" }, invalid},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			r := valid()
			tc.mod(&r)
			check(t, liferecord.Validate(r, planner.OpCreate, liferecord.Facts{}), tc.want)
			prev := r
			check(t, liferecord.Validate(r, planner.OpUpdate, liferecord.Facts{Prev: &prev}), tc.want)
		})
	}
}

func TestValidateEveryCollection(t *testing.T) {
	for _, c := range []string{"habits", "tx", "books", "budgets", "board", "doc", "heat", "moods", "accounts", "moves", "marks"} {
		r := valid()
		r.Collection = c
		check(t, liferecord.Validate(r, planner.OpCreate, liferecord.Facts{}), nil)
	}
}

func TestValidateOps(t *testing.T) {
	stored := valid()
	otherKey, otherCollection := stored, stored
	otherKey.Key, otherCollection.Collection = "2026-12-30", "books"
	bad := stored
	bad.Data = "nonsense"
	tests := []struct {
		name string
		r    liferecord.Record
		op   planner.Op
		prev *liferecord.Record
		want *planner.Code
	}{
		{"create of an existing id", stored, planner.OpCreate, &stored, code(planner.CodeInvalid)},
		{"update missing", stored, planner.OpUpdate, nil, code(planner.CodeNotFound)},
		{"update changes the key", otherKey, planner.OpUpdate, &stored, code(planner.CodeInvalid)},
		{"update changes the collection", otherCollection, planner.OpUpdate, &stored, code(planner.CodeInvalid)},
		{"delete", stored, planner.OpDelete, &stored, code(planner.CodeInvalid)},
		{"restore", stored, planner.OpRestore, &stored, code(planner.CodeInvalid)},
		{"purge missing", stored, planner.OpPurge, nil, code(planner.CodeNotFound)},
		{"purge checks no field", bad, planner.OpPurge, &stored, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			check(t, liferecord.Validate(tc.r, tc.op, liferecord.Facts{Prev: tc.prev}), tc.want)
		})
	}
}
