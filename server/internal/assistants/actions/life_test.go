package actions

import (
	"testing"

	"todopia/server/internal/planner/life"
)

// What of a life record goes back (ADR 0101 §4): each group of fields while it holds what the action wrote.
func TestRevertRecord(t *testing.T) {
	const book = `{"title":"Emma","shelf":"now","page":10,"pages":300,"stars":0,"_o":1}`
	for _, c := range []struct {
		name, collection, before, after, now string
		want                                 string // "" = nothing to write
		kept                                 bool
	}{
		{"untouched since", life.Journal, `{"text":"a","mood":null}`, `{"text":"a b","mood":null}`, `{"mood":null,"text":"a b"}`, `{"mood":null,"text":"a"}`, false},
		{"another field changed since", life.Journal, `{"text":"a","mood":null,"checked":false}`, `{"text":"a b","mood":null,"checked":false}`,
			`{"text":"a b","mood":4,"checked":true}`, `{"checked":true,"mood":4,"text":"a"}`, false},
		{"the same field changed since", life.Journal, `{"text":"a"}`, `{"text":"a b"}`, `{"text":"a b c"}`, "", true},
		{"one goes back, one stays", life.Journal, `{"text":"a","good":["","",""]}`, `{"text":"a b","good":["x","",""]}`, `{"text":"a b","good":["x","y",""]}`,
			`{"good":["x","y",""],"text":"a"}`, true},
		{"back already", life.Journal, `{"text":"a"}`, `{"text":"a b"}`, `{"text":"a"}`, "", false},
		{"a field the action added goes", life.Books, book, `{"title":"Emma","shelf":"done","page":300,"pages":300,"stars":0,"_o":0,"done":"2027-01-01"}`,
			`{"title":"Emma","shelf":"done","page":300,"pages":300,"stars":5,"_o":0,"done":"2027-01-01"}`, `{"_o":1,"page":10,"pages":300,"shelf":"now","stars":5,"title":"Emma"}`, false},
		{"a habit's progress is one thing", life.Habits, `{"name":"h","val":0,"streak":2,"week":[1],"_d":"2027-01-01"}`, `{"name":"h","val":1,"streak":3,"week":[1],"_d":"2027-01-01"}`,
			`{"name":"walk","val":0,"streak":3,"week":[1,1],"_d":"2027-01-02"}`, "", true},
		{"an expense's sum and account are one thing", life.Spends, `{"amt":1,"own":20,"account":"a","name":"x"}`, `{"amt":2,"own":40,"account":"a","name":"y"}`,
			`{"amt":2,"own":40,"account":"b","name":"y"}`, `{"account":"b","amt":2,"name":"x","own":40}`, true},
		{"a limit and the months it began in are one thing", life.Budgets, `{"name":"Food","max":300}`, `{"name":"Food","max":400,"since":{"2026-12":300,"2027-01":400}}`,
			`{"name":"Groceries","max":400,"since":{"2026-12":300,"2027-01":400}}`, `{"max":300,"name":"Groceries"}`, false},
		{"a limit changed since stays with its months", life.Budgets, `{"max":300}`, `{"max":400,"since":{"2026-12":300,"2027-01":400}}`,
			`{"max":500,"since":{"2026-12":300,"2027-01":500}}`, "", true},
		{"a document is whole", life.Doc, `{"nights":[1],"day":"2027-01-01"}`, `{"nights":[1,2],"day":"2027-01-01"}`, `{"nights":[1,2],"day":"2027-01-02"}`, "", true},
		{"what nobody can read goes back whole", life.Journal, `{"text":"a"`, `{"text":"b"}`, `{"text":"b"}`, `{"text":"a"`, false},
		{"or not at all", life.Journal, `{"text":"a"`, `{"text":"b"}`, `{"text":"c"}`, "", true},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, kept := revertRecord(c.collection, c.before, c.after, c.now)
			if got != c.want || kept != c.kept {
				t.Errorf("got %q, kept %v; want %q, %v", got, kept, c.want, c.kept)
			}
		})
	}
}

// A created record is as it was written though its place in the list moved and its fields come in another order.
func TestSameRecord(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{
		{`{"a":1,"b":"x","_o":1}`, `{"b":"x","_o":7.5,"a":1.0}`, true},
		{`{"a":1}`, `{"a":1,"b":null}`, false},
		{`{"a":1}`, `{"a":"1"}`, false},
		{`{"a":`, `{"a":`, true},
		{`{"a":`, `{}`, false},
	} {
		if got := sameRecord(c.a, c.b); got != c.want {
			t.Errorf("%s and %s: %v, want %v", c.a, c.b, got, c.want)
		}
	}
}
