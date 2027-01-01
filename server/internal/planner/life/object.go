package life

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"regexp"
	"strconv"
	"strings"
)

// Object is a record's JSON object. Values stay as they were written, so a field nobody here knows goes back untouched.
type Object map[string]json.RawMessage

// ParseObject reads data; nil when it is no object (the pages leave such a record out).
func ParseObject(data string) Object {
	var o Object
	if json.Unmarshal([]byte(data), &o) != nil {
		return nil
	}
	return o
}

// Clone is a copy whose fields can be set without changing o.
func (o Object) Clone() Object {
	out := make(Object, len(o)+4)
	for k, v := range o {
		out[k] = v
	}
	return out
}

// Set writes one field. Only values that always encode are given to it: text, finite numbers, flags and lists of them.
func (o Object) Set(field string, value any) {
	raw, err := encode(value)
	if err != nil {
		panic(fmt.Sprintf("life: field %s: %v", field, err)) // a programming error: see above
	}
	o[field] = raw
}

// SetText writes a field, or takes it out when the text is empty.
func (o Object) SetText(field, value string) {
	if value == "" {
		delete(o, field)
		return
	}
	o.Set(field, value)
}

// String is the object as it is stored: sorted fields, as the web writes them.
func (o Object) String() string {
	raw, err := encode(map[string]json.RawMessage(o))
	if err != nil {
		panic("life: " + err.Error()) // every value was parsed or encoded before
	}
	return string(raw)
}

func encode(value any) (json.RawMessage, error) {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	if err := e.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimRight(b.Bytes(), "\n"), nil
}

// Same reports whether two values say the same: the order of fields and how a number is written do not matter. Absent
// (nil) is only the same as absent.
func Same(a, b json.RawMessage) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal(b, &y) != nil {
		return bytes.Equal(a, b)
	}
	return reflect.DeepEqual(x, y)
}

// SameObject is Same for two objects.
func SameObject(a, b Object) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		w, ok := b[k]
		if !ok || !Same(v, w) {
			return false
		}
	}
	return true
}

// The readers below are web/src/lib/life/domain/repair.ts: a wrong field gets a sane value.

// Text is a field's text; a number reads as one.
func (o Object) Text(field, fallback string) string {
	switch v := o.value(field).(type) {
	case string, float64:
		return TextOf(v)
	}
	return fallback
}

// TextOf is a value of a list as text, "" when it is neither text nor a number.
func TextOf(v any) string {
	switch v := v.(type) {
	case string:
		return v
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	}
	return ""
}

// Number is a field's finite number, also when it was written as text.
func (o Object) Number(field string, fallback float64) float64 {
	return number(o.value(field), fallback)
}

// Flag is true for true and 1.
func (o Object) Flag(field string) bool { return flag(o.value(field)) }

// Day is a field's calendar day, "" when it is none.
func (o Object) Day(field string) string {
	if s, ok := o.value(field).(string); ok && IsDay(s) {
		return s
	}
	return ""
}

// Has reports whether the field is there, null included.
func (o Object) Has(field string) bool { _, ok := o[field]; return ok }

// List is a field's list, nil when it is none.
func (o Object) List(field string) []any {
	l, _ := o.value(field).([]any)
	return l
}

func (o Object) oneOf(field, fallback string, options ...string) string {
	if s, ok := o.value(field).(string); ok {
		for _, option := range options {
			if s == option {
				return s
			}
		}
	}
	return fallback
}

func (o Object) value(field string) any {
	raw, ok := o[field]
	if !ok {
		return nil
	}
	var v any
	if json.Unmarshal(raw, &v) != nil {
		return nil
	}
	return v
}

// decimal is what both languages read as a number; Go alone reads hex, "inf" and "nan".
var decimal = regexp.MustCompile(`^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$`)

func number(v any, fallback float64) float64 {
	switch v := v.(type) {
	case float64:
		return v
	case string:
		if s := strings.TrimSpace(v); decimal.MatchString(s) {
			if n, err := strconv.ParseFloat(s, 64); err == nil && !math.IsInf(n, 0) {
				return n
			}
		}
	}
	return fallback
}

func flag(v any) bool { return v == true || v == float64(1) }

// round is JavaScript's Math.round: a half goes up, also below zero.
func round(v float64) float64 {
	low := math.Floor(v)
	if v-low >= 0.5 {
		low++
	}
	return low + 0 // no -0
}
