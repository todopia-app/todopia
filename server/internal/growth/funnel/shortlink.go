package funnel

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// Short links (spec §5.9): `/try/<src>-<slug>` opens the live demo, `/go/<src>-<slug>` the landing and
// `/lifetime/<src>-<slug>` the landing's pricing, all tagged with the post's UTM touch, so a post shows a short link instead of a long tagged one. The code is parsed,
// never looked up: a new post needs no deploy.

// ShortLinkKind is what a short link opens.
type ShortLinkKind int

const (
	// ShortTry is `/try/…`: the live demo.
	ShortTry ShortLinkKind = iota
	// ShortLifetime is `/lifetime/…`: the landing's pricing, the Lifetime Pro offer.
	ShortLifetime
	// ShortGo is `/go/…`: the landing, for a profile's link (a cold visitor on a phone meets the product there first).
	ShortGo
)

// target is the kind's path and fragment, and its utm_term, which tells a post's links apart.
func (k ShortLinkKind) target() (path, fragment, term string) {
	switch k {
	case ShortLifetime:
		return "/", "#pricing", "lifetime"
	case ShortGo:
		return "/", "", "go"
	}
	return "/app/demo", "", "try"
}

// shortSources maps a code's prefix to the touch's utm_source and utm_medium (the scheme of growth/links.md: `hn` is the
// Show HN channel's own source, so a short link and a long one count as one channel).
var shortSources = map[string][2]string{
	"li": {"linkedin", "social"},
	"x":  {"x", "social"},
	"hn": {"hn", "community"},
	"rd": {"reddit", "community"},
	"dc": {"discord", "community"},
	"nl": {"newsletter", "newsletter"},
	"gh": {"github", "readme"},   // the repository page (its About link, the README): the long links' github/readme
	"yt": {"youtube", "video"},   // a link in a video's comments or description; the slug names the video, never its id
	"ig": {"instagram", "video"}, // the Instagram profile's link and replies to Reels (the long links' instagram/video)
	"tt": {"tiktok", "video"},    // the TikTok profile's link and replies (the long links' tiktok/video)
}

// shortLaunchCampaign is the launch week's campaign (wave 1), which the slug `launch` names.
const shortLaunchCampaign = "wave1-2026-12"

const maxShortCode = 64

var (
	shortCodeRE  = regexp.MustCompile(`^([a-z]+)-([a-z0-9]+(?:-[a-z0-9]+)*)$`)
	shortDatedRE = regexp.MustCompile(`^(\d\d)(\d\d)$`)
)

// ShortLink is the path a short link of kind with code (the part after `/try/`, `/go/` or `/lifetime/`, maybe empty) redirects
// to at now. A well-formed code `<src>-<slug>` tags the target with utm_source and utm_medium by its source (none for
// an unknown source), utm_campaign by its slug, utm_content with the whole code and utm_term with the kind (`try`, `go` or
// `lifetime`). An empty or malformed code opens the bare target, untagged, so the visit keeps its referrer as the
// channel. The result is always a path of this site.
func ShortLink(kind ShortLinkKind, code string, now time.Time) string {
	path, fragment, term := kind.target()
	code = strings.ToLower(strings.TrimSuffix(code, "/"))
	m := shortCodeRE.FindStringSubmatch(code)
	if len(code) > maxShortCode || m == nil {
		return path + fragment
	}
	v := url.Values{}
	if src, ok := shortSources[m[1]]; ok {
		v.Set("utm_source", src[0])
		v.Set("utm_medium", src[1])
	}
	v.Set("utm_campaign", shortCampaign(m[2], now))
	v.Set("utm_content", code)
	v.Set("utm_term", term)
	return path + "?" + v.Encode() + fragment
}

// shortCampaign is the campaign a slug names: `launch` is the launch week; any other slug is the build-in-public posts
// of a month, `bip-YYYY-MM`, the month of a dated slug (MMDD, in the year that puts it nearest to now) or else now's.
func shortCampaign(slug string, now time.Time) string {
	if slug == "launch" {
		return shortLaunchCampaign
	}
	now = now.UTC()
	month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	if d := shortDatedRE.FindStringSubmatch(slug); d != nil {
		if day, ok := nearestDate(d[1]+d[2], now); ok {
			month = day
		}
	}
	return fmt.Sprintf("bip-%04d-%02d", month.Year(), int(month.Month()))
}

// nearestDate is the date MMDD in last, this or next year, whichever is nearest to now, or false for no such date.
func nearestDate(mmdd string, now time.Time) (time.Time, bool) {
	var best time.Time
	found := false
	for y := now.Year() - 1; y <= now.Year()+1; y++ {
		d, err := time.Parse("20060102", fmt.Sprintf("%04d%s", y, mmdd))
		if err != nil {
			continue // 0229 outside a leap year; 1399 in every year
		}
		if !found || absDur(d.Sub(now)) < absDur(best.Sub(now)) {
			best, found = d, true
		}
	}
	return best, found
}

func absDur(d time.Duration) time.Duration {
	if d < 0 {
		return -d
	}
	return d
}
