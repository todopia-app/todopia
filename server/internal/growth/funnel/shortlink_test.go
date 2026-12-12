package funnel

import (
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestShortLink(t *testing.T) {
	dec10 := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		kind ShortLinkKind
		code string
		now  time.Time
		want string
	}{
		// The launch comment of 12-15 (owner, 2026-12-10): the demo and the Lifetime offer of one post, told apart by
		// utm_term.
		{ShortTry, "li-1215", dec10, "/app/demo?utm_campaign=bip-2026-12&utm_content=li-1215&utm_medium=social&utm_source=linkedin&utm_term=try"},
		{ShortLifetime, "li-1215", dec10, "/?utm_campaign=bip-2026-12&utm_content=li-1215&utm_medium=social&utm_source=linkedin&utm_term=lifetime#pricing"},
		{ShortTry, "li-launch", dec10, "/app/demo?utm_campaign=wave1-2026-12&utm_content=li-launch&utm_medium=social&utm_source=linkedin&utm_term=try"},
		// A dated slug (MMDD) names its month; the year is the one nearest to the click.
		{ShortTry, "li-1230", time.Date(2027, 1, 3, 0, 0, 0, 0, time.UTC), "/app/demo?utm_campaign=bip-2026-12&utm_content=li-1230&utm_medium=social&utm_source=linkedin&utm_term=try"},
		{ShortTry, "x-0105", dec10, "/app/demo?utm_campaign=bip-2027-01&utm_content=x-0105&utm_medium=social&utm_source=x&utm_term=try"},
		// Any other slug takes the click's month; each source has links.md's source and medium.
		{ShortTry, "hn-show", dec10, "/app/demo?utm_campaign=bip-2026-12&utm_content=hn-show&utm_medium=community&utm_source=hn&utm_term=try"},
		{ShortLifetime, "rd-selfhosted", dec10, "/?utm_campaign=bip-2026-12&utm_content=rd-selfhosted&utm_medium=community&utm_source=reddit&utm_term=lifetime#pricing"},
		{ShortTry, "dc-1399", dec10, "/app/demo?utm_campaign=bip-2026-12&utm_content=dc-1399&utm_medium=community&utm_source=discord&utm_term=try"},
		{ShortTry, "nl-week-2", dec10, "/app/demo?utm_campaign=bip-2026-12&utm_content=nl-week-2&utm_medium=newsletter&utm_source=newsletter&utm_term=try"},
		// A YouTube video's comments: a lowercase slug names the video (its mixed-case id stays out of the URL).
		{ShortTry, "yt-1210", dec10, "/app/demo?utm_campaign=bip-2026-12&utm_content=yt-1210&utm_medium=video&utm_source=youtube&utm_term=try"},
		{ShortLifetime, "yt-1210", dec10, "/?utm_campaign=bip-2026-12&utm_content=yt-1210&utm_medium=video&utm_source=youtube&utm_term=lifetime#pricing"},
		// Instagram and TikTok: the profile's link (slug `bio`) and replies to the videos.
		{ShortTry, "ig-bio", dec10, "/app/demo?utm_campaign=bip-2026-12&utm_content=ig-bio&utm_medium=video&utm_source=instagram&utm_term=try"},
		{ShortGo, "ig-bio", dec10, "/?utm_campaign=bip-2026-12&utm_content=ig-bio&utm_medium=video&utm_source=instagram&utm_term=go"},
		{ShortLifetime, "tt-bio", dec10, "/?utm_campaign=bip-2026-12&utm_content=tt-bio&utm_medium=video&utm_source=tiktok&utm_term=lifetime#pricing"},
		{ShortTry, "gh-launch", dec10, "/app/demo?utm_campaign=wave1-2026-12&utm_content=gh-launch&utm_medium=readme&utm_source=github&utm_term=try"},
		// An unknown source still redirects, without utm_source (the referrer stays the channel).
		{ShortTry, "fb-1215", dec10, "/app/demo?utm_campaign=bip-2026-12&utm_content=fb-1215&utm_term=try"},
		// Case and one trailing slash are forgiven.
		{ShortTry, "LI-Launch/", dec10, "/app/demo?utm_campaign=wave1-2026-12&utm_content=li-launch&utm_medium=social&utm_source=linkedin&utm_term=try"},
	}
	for _, c := range cases {
		if got := ShortLink(c.kind, c.code, c.now); got != c.want {
			t.Errorf("ShortLink(%d, %q) = %q, want %q", c.kind, c.code, got, c.want)
		}
	}
}

// No code, or a malformed one, opens the bare target, untagged: never a 404, never another site.
func TestShortLinkBareTarget(t *testing.T) {
	now := time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC)
	for _, code := range []string{
		"", "li", "li-", "-launch", "li--launch", "li-launch-", "li-launch/x", "li-la_unch", "li-la%20unch",
		"//evil.com", "https://evil.com", "li-launch?x=1", "li-launch#x", "li-" + strings.Repeat("a", 64), "..", "li-launch//",
	} {
		if got := ShortLink(ShortTry, code, now); got != "/app/demo" {
			t.Errorf("ShortLink(try, %q) = %q, want /app/demo", code, got)
		}
		if got := ShortLink(ShortLifetime, code, now); got != "/#pricing" {
			t.Errorf("ShortLink(lifetime, %q) = %q, want /#pricing", code, got)
		}
		if got := ShortLink(ShortGo, code, now); got != "/" {
			t.Errorf("ShortLink(go, %q) = %q, want /", code, got)
		}
	}
}

// Every target is a path of this site whose query holds only UTM tags.
func TestShortLinkStaysOnSite(t *testing.T) {
	now := time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC)
	for _, kind := range []ShortLinkKind{ShortTry, ShortLifetime, ShortGo} {
		for _, code := range []string{"li-launch", "x-1215", "zz-a-b-c", "//evil.com"} {
			got := ShortLink(kind, code, now)
			u, err := url.Parse(got)
			if err != nil || u.Scheme != "" || u.Host != "" || !strings.HasPrefix(got, "/") || strings.HasPrefix(got, "//") {
				t.Fatalf("ShortLink(%d, %q) = %q is not a path of this site", kind, code, got)
			}
			for k := range u.Query() {
				if !strings.HasPrefix(k, "utm_") {
					t.Errorf("ShortLink(%d, %q) carries %q", kind, code, k)
				}
			}
		}
	}
}
