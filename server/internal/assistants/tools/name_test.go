package tools

import "testing"

// Only what this server wrote is renamed: a goal's reason, a task's title and an item's name are the person's.
func TestNameLeavesThePersonsWords(t *testing.T) {
	n := Name{Product: "Chill Planner", Host: "chillplanner.com"}
	got, err := through(map[string]any{
		"undo":               "You can undo this in todopia: Settings.",
		"failed":             []any{map[string]any{"item": "Ship todopia", "reason": "todopia did not take it: full."}},
		"only_by_the_person": []any{map[string]any{"what": "Paying", "where": "todopia.app, Settings → Plan"}},
		"goals":              []any{map[string]any{"title": "todopia to 1000", "reason": "I love todopia", "amount": 12345678901234567}},
	}, n.ours)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"failed":[{"item":"Ship todopia","reason":"Chill Planner did not take it: full."}],"goals":[{"amount":12345678901234567,"reason":"I love todopia","title":"todopia to 1000"}],` +
		`"only_by_the_person":[{"what":"Paying","where":"chillplanner.com, Settings → Plan"}],"undo":"You can undo this in Chill Planner: Settings."}`
	if string(got) != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
	for in, want := range map[string]string{
		"“todopia” is not a list in todopia.": "“todopia” is not a list in Chill Planner.",
		"todopia says “todopia":               "Chill Planner says “todopia",
		"":                                    "",
	} {
		if got := n.words(in); got != want {
			t.Errorf("words(%q) = %q, want %q", in, got, want)
		}
	}
}
