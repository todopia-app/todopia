package attribution

import (
	"net/url"
	"strings"
	"testing"
)

func TestChannel(t *testing.T) {
	cases := []struct {
		name string
		in   Touch
		want string
	}{
		{"source lowercased", Touch{Source: "HN"}, "hn"},
		{"slash becomes dash", Touch{Source: "r/selfhosted"}, "r-selfhosted"},
		{"unicode becomes dash", Touch{Source: "ютуб x"}, "x"},
		{"long source cut", Touch{Source: strings.Repeat("a", 5000)}, strings.Repeat("a", 64)},
		{"ref without www", Touch{Ref: "www.Google.com"}, "google.com"},
		{"ref from full url", Touch{Ref: "https://news.ycombinator.com/item?id=1"}, "news.ycombinator.com"},
		{"own host is direct", Touch{Ref: "todopia.app"}, Direct},
		{"own host with www is direct", Touch{Ref: "www.todopia.app"}, Direct},
		{"javascript ref is direct", Touch{Ref: "javascript:alert(1)"}, Direct},
		{"bare word ref is direct", Touch{Ref: "localhost"}, Direct},
		{"empty is direct", Touch{}, Direct},
		{"source wins over ref", Touch{Source: "linkedin", Ref: "google.com"}, "linkedin"},
		{"source of only symbols falls back to ref", Touch{Source: "///", Ref: "bing.com"}, "bing.com"},
		{"creator code", Touch{Source: "creator-Ann_Plans"}, "creator-ann_plans"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := c.in.Clean("todopia.app").Channel(); got != c.want {
				t.Fatalf("Channel() = %q, want %q", got, c.want)
			}
		})
	}
}

func TestCleanTrimsFields(t *testing.T) {
	got := Touch{
		Source:   "  hn\x00\n ",
		Campaign: strings.Repeat("é", 200), // 2 bytes each
		Medium:   strings.Repeat("m", 500),
	}.Clean("todopia.app")
	if got.Source != "hn" {
		t.Fatalf("Source = %q", got.Source)
	}
	if len(got.Medium) != 128 {
		t.Fatalf("len(Medium) = %d", len(got.Medium))
	}
	if len(got.Campaign) > 128 || !strings.HasPrefix(strings.Repeat("é", 64), got.Campaign) {
		t.Fatalf("Campaign = %q (len %d): cut must keep whole runes", got.Campaign, len(got.Campaign))
	}
}

func TestFromValuesAndQuery(t *testing.T) {
	v, _ := url.ParseQuery("utm_source=hn&utm_campaign=wave1&ref=google.com&code=123456")
	tc := FromValues(v).Clean("todopia.app")
	if tc.Source != "hn" || tc.Campaign != "wave1" || tc.Ref != "google.com" {
		t.Fatalf("FromValues = %+v", tc)
	}
	if q := tc.Query().Encode(); q != "utm_campaign=wave1&utm_source=hn" {
		t.Fatalf("Query = %q", q)
	}
	if !(Touch{}).Empty() || tc.Empty() {
		t.Fatal("Empty")
	}
}
