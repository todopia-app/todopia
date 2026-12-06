package model

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/planner/recurrence"
)

// ruleOrder is the canonical order of the parts, as planner/recurrence writes them.
var ruleOrder = []string{"FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST", "COUNT", "UNTIL"}

var weekdayCodes = []string{"MO", "TU", "WE", "TH", "FR", "SA", "SU"}

// CanonicalRule reads an RFC 5545 recurrence rule (no "RRULE:" prefix, parts in
// any order, any case) and returns the canonical form planner/recurrence
// accepts: INTERVAL=1 and a WKST the subset writes implicitly are dropped, the
// weekdays of a weekly rule are sorted, and an UNTIL date-time becomes its date
// (a UTC one as the UTC date; see CanonicalRuleIn). A rule that repeats once
// (COUNT=1) gives "" and no error; a rule outside the subset gives an error.
func CanonicalRule(raw string) (string, error) { return CanonicalRuleIn(raw, time.UTC) }

// CanonicalRuleIn is CanonicalRule for a rule of a task in the zone loc: an
// UNTIL given as a UTC date-time ("20261231T210000Z") becomes the date it is in
// loc, so a series in a zone ahead of UTC does not end a day short. An UNTIL
// date-time without the "Z" is a wall clock already: its date is kept.
func CanonicalRuleIn(raw string, loc *time.Location) (string, error) {
	parts, err := splitRule(raw)
	if err != nil {
		return "", err
	}
	if parts["COUNT"] == "1" {
		return "", nil
	}
	if n, err := strconv.Atoi(parts["INTERVAL"]); err == nil {
		if n == 1 {
			delete(parts, "INTERVAL")
		} else {
			parts["INTERVAL"] = strconv.Itoa(n)
		}
	}
	if v, ok := parts["BYDAY"]; ok && parts["FREQ"] == "WEEKLY" {
		days := strings.Split(v, ",")
		slices.SortFunc(days, func(a, b string) int { return slices.Index(weekdayCodes, a) - slices.Index(weekdayCodes, b) })
		parts["BYDAY"] = strings.Join(slices.Compact(days), ",")
	}
	_, hasInterval := parts["INTERVAL"]
	if parts["FREQ"] != "WEEKLY" || !hasInterval || !strings.Contains(parts["BYDAY"], ",") || parts["WKST"] == "MO" {
		delete(parts, "WKST") // the subset writes WKST only where it changes the meaning
	}
	if v := parts["UNTIL"]; len(v) > 8 && v[8] == 'T' {
		parts["UNTIL"] = untilDate(v, loc)
	}
	var out []string
	for _, k := range ruleOrder {
		if v, ok := parts[k]; ok {
			out = append(out, k+"="+v)
			delete(parts, k)
		}
	}
	for _, k := range slices.Sorted(maps.Keys(parts)) { // what is left, for Parse to refuse by name
		out = append(out, k+"="+parts[k])
	}
	rule, err := recurrence.Parse(strings.Join(out, ";"))
	if err != nil {
		return "", err
	}
	return rule.String(), nil
}

func splitRule(raw string) (map[string]string, error) {
	parts := map[string]string{}
	for _, part := range strings.Split(raw, ";") {
		k, v, ok := strings.Cut(part, "=")
		k, v = strings.ToUpper(strings.TrimSpace(k)), strings.ToUpper(strings.TrimSpace(v))
		if !ok || k == "" || v == "" {
			return nil, fmt.Errorf("rule part %q is not NAME=VALUE", part)
		}
		if _, dup := parts[k]; dup {
			return nil, fmt.Errorf("rule part %s is repeated", k)
		}
		parts[k] = v
	}
	return parts, nil
}

// untilDate is the date of an UNTIL date-time: in loc for a UTC one, as written otherwise.
func untilDate(v string, loc *time.Location) string {
	if t, err := time.Parse("20060102T150405Z", v); err == nil {
		return t.In(loc).Format("20060102")
	}
	return v[:8]
}
