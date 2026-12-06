// Package cover holds the cover value and its validation, shared by tasks and lists
// (ADR 0020, spec list covers §4.2).
package cover

import (
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"

	"todopia/server/internal/planner"
)

// Source is where a cover's photo comes from (ADR 0020); the zero value is unspecified.
type Source uint8

// Cover sources (the pb CoverSource numbers).
const (
	Unsplash Source = 1
	Upload   Source = 2 // refused until M5d (spec task cover A24)
	// None is a task's explicit no cover: it shows nothing even when its list has one.
	// Valid on a task only, with every other field zero.
	None Source = 3
)

// Cover is a task's or a list's background photo (ADR 0020); it changes as a whole.
type Cover struct {
	Source Source
	// Ref is the photo's urls.raw for Unsplash (the attachment id for an upload, M5d).
	Ref string
	// Color is "#rrggbb", painted before the photo.
	Color          string
	FocusX, FocusY uint8 // the focal point, 0-100 (%)
	// PhotoID, AuthorName and AuthorUsername are Unsplash's photo id and photographer (the credit).
	PhotoID, AuthorName, AuthorUsername string
}

const (
	coverHost        = "images.unsplash.com"
	maxCoverRef      = 512
	maxCoverName     = 128
	maxCoverIDLength = 64
	maxCoverFocus    = 100
)

// Validate checks a cover (spec task cover A23, A24); nil is none. Every device of the
// workspace loads the photo, so the ref must be an Unsplash image URL and nothing else.
// task.Validate and list.Validate run it on create and update; api/coverapi runs it on each
// proxied search result, so the picker offers only photos that are accepted. None is valid
// only with allowNone (a task) and every other field zero.
func Validate(c *Cover, allowNone bool) *planner.Error {
	if c == nil {
		return nil
	}
	switch c.Source {
	case Unsplash:
	case None:
		if !allowNone || *c != (Cover{Source: None}) {
			return planner.Reject(planner.CodeInvalid, "cover none is valid only on a task, with no other field")
		}
		return nil
	case Upload:
		return planner.Reject(planner.CodeInvalid, "cover uploads are not supported yet")
	default:
		return planner.Reject(planner.CodeInvalid, "unknown cover source %d", c.Source)
	}
	if e := validateCoverRef(c.Ref); e != nil {
		return e
	}
	if !isCoverID(c.PhotoID) {
		return planner.Reject(planner.CodeInvalid, "cover photo_id must match [A-Za-z0-9_-]{1,%d}", maxCoverIDLength)
	}
	if !isCoverID(c.AuthorUsername) {
		return planner.Reject(planner.CodeInvalid, "cover author_username must match [A-Za-z0-9_-]{1,%d}", maxCoverIDLength)
	}
	if !utf8.ValidString(c.AuthorName) || utf8.RuneCountInString(c.AuthorName) > maxCoverName ||
		strings.IndexFunc(c.AuthorName, unicode.IsControl) >= 0 {
		return planner.Reject(planner.CodeInvalid, "cover author_name must be at most %d characters, without control characters", maxCoverName)
	}
	if !isHexColor(c.Color) {
		return planner.Reject(planner.CodeInvalid, "cover color must be #rrggbb")
	}
	if c.FocusX > maxCoverFocus || c.FocusY > maxCoverFocus {
		return planner.Reject(planner.CodeInvalid, "cover focus must be 0-%d", maxCoverFocus)
	}
	return nil
}

// validateCoverRef: an https URL on exactly images.unsplash.com (no port, no credentials, no
// fragment) with a path, at most 512 bytes. Only URL characters: no quote, backslash,
// parenthesis, space or control character, so the ref stays inert inside a CSS url() and the
// stored JSON stays far below the column's 2048-byte CHECK.
func validateCoverRef(ref string) *planner.Error {
	if ref == "" || len(ref) > maxCoverRef {
		return planner.Reject(planner.CodeInvalid, "cover ref must be 1-%d bytes", maxCoverRef)
	}
	for i := 0; i < len(ref); i++ {
		if !isCoverURLByte(ref[i]) {
			return planner.Reject(planner.CodeInvalid, "cover ref has a character not allowed in it")
		}
	}
	u, err := url.Parse(ref)
	if err != nil || u.Scheme != "https" || u.Host != coverHost || u.User != nil || u.Opaque != "" ||
		strings.Contains(ref, "#") || len(u.Path) < 2 {
		return planner.Reject(planner.CodeInvalid, "cover ref must be an https://%s/ image URL", coverHost)
	}
	return nil
}

func isAlnum(b byte) bool {
	return 'a' <= b && b <= 'z' || 'A' <= b && b <= 'Z' || '0' <= b && b <= '9'
}

func isHex(b byte) bool { return '0' <= b && b <= '9' || 'a' <= b && b <= 'f' || 'A' <= b && b <= 'F' }

// isCoverURLByte: the RFC 3986 unreserved and reserved characters, '%', minus ' ( ).
func isCoverURLByte(b byte) bool {
	return isAlnum(b) || strings.IndexByte("-._~:/?#[]@!$&*+,;=%", b) >= 0
}

func isCoverID(s string) bool {
	if s == "" || len(s) > maxCoverIDLength {
		return false
	}
	for i := 0; i < len(s); i++ {
		if b := s[i]; !isAlnum(b) && b != '_' && b != '-' {
			return false
		}
	}
	return true
}

// isHexColor: "#rrggbb", either case (Unsplash's colour is stored as given, no normalization).
func isHexColor(s string) bool {
	if len(s) != 7 || s[0] != '#' {
		return false
	}
	for i := 1; i < 7; i++ {
		if !isHex(s[i]) {
			return false
		}
	}
	return true
}
