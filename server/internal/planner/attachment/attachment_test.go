package attachment_test

import (
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/attachment"
)

func valid(k attachment.Kind) attachment.Attachment {
	a := attachment.Attachment{
		ID: uuid.New(), WorkspaceID: uuid.New(), TaskID: uuid.New(), Kind: k, Name: "x.bin", Mime: "application/octet-stream",
		SizeBytes: 1000,
	}
	switch k {
	case attachment.KindImage:
		a.Name, a.Mime = "Screenshot.png", "image/png"
	case attachment.KindAudio:
		a.Name, a.Mime, a.DurationMs, a.Waveform = "Voice note · 0:42", "audio/webm;codecs=opus", 42_000, make([]byte, attachment.WaveformLen)
	}
	return a
}

func okFacts(a attachment.Attachment) attachment.Facts {
	return attachment.Facts{TaskExists: true, QuotaLeft: a.SizeBytes}
}

func wantCode(t *testing.T, name string, e *planner.Error, c *planner.Code) {
	t.Helper()
	switch {
	case c == nil && e != nil:
		t.Errorf("%s: unexpected reject %v", name, e)
	case c != nil && e == nil:
		t.Errorf("%s: accepted, want code %v", name, *c)
	case c != nil && e.Code != *c:
		t.Errorf("%s: code %v (%s), want %v", name, e.Code, e.Message, *c)
	case e != nil && e.Message == "":
		t.Errorf("%s: reject without a message", name)
	}
}

func code(c planner.Code) *planner.Code { return &c }

var invalid = code(planner.CodeInvalid)

func TestValidateClientCreate(t *testing.T) {
	for _, k := range []attachment.Kind{attachment.KindImage, attachment.KindAudio, attachment.KindFile} {
		a := valid(k)
		wantCode(t, "create", attachment.Validate(a, planner.OpCreate, okFacts(a)), nil)
	}
	// An audio note without a waveform is fine (48 peaks or none).
	a := valid(attachment.KindAudio)
	a.Waveform = nil
	wantCode(t, "audio without waveform", attachment.Validate(a, planner.OpCreate, okFacts(a)), nil)
	// Boundaries that are accepted.
	a = valid(attachment.KindFile)
	a.SizeBytes, a.Name, a.Mime = attachment.MaxSize, strings.Repeat("é", 255), "application/"+strings.Repeat("x", 115)
	wantCode(t, "bounds", attachment.Validate(a, planner.OpCreate, okFacts(a)), nil)
	a = valid(attachment.KindAudio)
	a.DurationMs = 86_400_000
	wantCode(t, "24 h audio", attachment.Validate(a, planner.OpCreate, okFacts(a)), nil)
}

func TestValidateOps(t *testing.T) {
	a := valid(attachment.KindImage)
	for _, op := range []planner.Op{planner.OpUpdate, planner.OpDelete, planner.OpRestore, planner.OpPurge} {
		wantCode(t, "client op", attachment.Validate(a, op, okFacts(a)), invalid)
	}
	sys := okFacts(a)
	sys.System = true
	wantCode(t, "system update", attachment.Validate(a, planner.OpUpdate, sys), nil)
	wantCode(t, "system purge", attachment.Validate(a, planner.OpPurge, sys), nil)
	wantCode(t, "system delete", attachment.Validate(a, planner.OpDelete, sys), invalid)
	wantCode(t, "system restore", attachment.Validate(a, planner.OpRestore, sys), invalid)
}

func TestValidateServerFields(t *testing.T) {
	cases := map[string]func(*attachment.Attachment){
		"ready":         func(a *attachment.Attachment) { a.Ready = true },
		"preview_mime":  func(a *attachment.Attachment) { a.PreviewMime = "image/webp" },
		"preview_bytes": func(a *attachment.Attachment) { a.PreviewMime, a.PreviewBytes = "image/webp", 100 },
		"width":         func(a *attachment.Attachment) { a.Width, a.Height = 800, 600 },
		"referenced":    func(a *attachment.Attachment) { a.Referenced = true },
	}
	for name, set := range cases {
		a := valid(attachment.KindImage)
		set(&a)
		wantCode(t, "client "+name, attachment.Validate(a, planner.OpCreate, okFacts(a)), invalid)
		f := okFacts(a)
		f.System = true
		wantCode(t, "system "+name, attachment.Validate(a, planner.OpCreate, f), nil)
		wantCode(t, "system update "+name, attachment.Validate(a, planner.OpUpdate, f), nil)
	}
	// The original as its own preview: a preview mime with zero bytes.
	a := valid(attachment.KindImage)
	a.Ready, a.PreviewMime, a.Width, a.Height = true, "image/png", 1, 100_000
	wantCode(t, "original as preview", attachment.Validate(a, planner.OpUpdate, attachment.Facts{TaskExists: true, System: true}), nil)
}

func TestValidateBounds(t *testing.T) {
	sys := func(a attachment.Attachment) attachment.Facts { f := okFacts(a); f.System = true; return f }
	cases := []struct {
		name string
		kind attachment.Kind
		set  func(*attachment.Attachment)
		sys  bool
	}{
		{"size 0", attachment.KindFile, func(a *attachment.Attachment) { a.SizeBytes = 0 }, false},
		{"size negative", attachment.KindFile, func(a *attachment.Attachment) { a.SizeBytes = -1 }, false},
		{"size MaxSize+1", attachment.KindFile, func(a *attachment.Attachment) { a.SizeBytes = attachment.MaxSize + 1 }, false},
		{"name 256 runes", attachment.KindFile, func(a *attachment.Attachment) { a.Name = strings.Repeat("é", 256) }, false},
		{"name NUL", attachment.KindFile, func(a *attachment.Attachment) { a.Name = "a\x00b" }, false},
		{"name invalid UTF-8", attachment.KindFile, func(a *attachment.Attachment) { a.Name = "a\xffb" }, false},
		{"mime without subtype", attachment.KindFile, func(a *attachment.Attachment) { a.Mime = "image" }, false},
		{"mime empty", attachment.KindFile, func(a *attachment.Attachment) { a.Mime = "" }, false},
		{"mime 128 chars", attachment.KindFile, func(a *attachment.Attachment) { a.Mime = "application/" + strings.Repeat("x", 116) }, false},
		{"mime with a newline", attachment.KindFile, func(a *attachment.Attachment) { a.Mime = "text/plain\r\nX-Evil: 1" }, false},
		{"kind unset", attachment.KindFile, func(a *attachment.Attachment) { a.Kind = 0 }, false},
		{"kind unknown", attachment.KindFile, func(a *attachment.Attachment) { a.Kind = 9 }, false},
		{"duration 86 400 001", attachment.KindAudio, func(a *attachment.Attachment) { a.DurationMs = 86_400_001 }, false},
		{"audio without duration", attachment.KindAudio, func(a *attachment.Attachment) { a.DurationMs = 0 }, false},
		{"47-byte waveform", attachment.KindAudio, func(a *attachment.Attachment) { a.Waveform = make([]byte, 47) }, false},
		{"duration on a file", attachment.KindFile, func(a *attachment.Attachment) { a.DurationMs = 1000 }, false},
		{"waveform on an image", attachment.KindImage, func(a *attachment.Attachment) { a.Waveform = make([]byte, 48) }, false},
		{"task id unset", attachment.KindFile, func(a *attachment.Attachment) { a.TaskID = uuid.Nil }, false},
		// Server fields out of bounds, even from the system.
		{"preview mime not allowed", attachment.KindImage, func(a *attachment.Attachment) { a.PreviewMime = "text/html" }, true},
		{"preview bytes without mime", attachment.KindImage, func(a *attachment.Attachment) { a.PreviewBytes = 10 }, true},
		{"preview bytes over 32 MB", attachment.KindImage, func(a *attachment.Attachment) {
			a.PreviewMime, a.PreviewBytes = "image/webp", attachment.MaxPreviewSize+1
		}, true},
		{"preview on a file", attachment.KindFile, func(a *attachment.Attachment) { a.PreviewMime = "image/png" }, true},
		{"width 100 001", attachment.KindImage, func(a *attachment.Attachment) { a.Width, a.Height = 100_001, 10 }, true},
		{"width without height", attachment.KindImage, func(a *attachment.Attachment) { a.Width = 10 }, true},
		{"dimensions on audio", attachment.KindAudio, func(a *attachment.Attachment) { a.Width, a.Height = 10, 10 }, true},
	}
	for _, c := range cases {
		a := valid(c.kind)
		c.set(&a)
		f := okFacts(a)
		if c.sys {
			f = sys(a)
		}
		f.QuotaLeft = attachment.MaxSize * 2
		wantCode(t, c.name, attachment.Validate(a, planner.OpCreate, f), invalid)
	}
}

func TestValidateFacts(t *testing.T) {
	a := valid(attachment.KindImage)
	f := okFacts(a)
	f.TaskExists = false
	wantCode(t, "no owner task", attachment.Validate(a, planner.OpCreate, f), invalid)

	f = okFacts(a)
	f.QuotaLeft = a.SizeBytes - 1
	wantCode(t, "over quota", attachment.Validate(a, planner.OpCreate, f), code(planner.CodeQuotaExceeded))
	f.QuotaLeft = -5 // already over (a lowered quota): refused, never negative arithmetic
	wantCode(t, "already over quota", attachment.Validate(a, planner.OpCreate, f), code(planner.CodeQuotaExceeded))
	f.QuotaLeft = a.SizeBytes
	wantCode(t, "exactly fits", attachment.Validate(a, planner.OpCreate, f), nil)

	// Above 5 GiB is INVALID, not QUOTA_EXCEEDED, whatever the quota.
	a.SizeBytes = attachment.MaxSize + 1
	wantCode(t, "over 5 GiB", attachment.Validate(a, planner.OpCreate, attachment.Facts{TaskExists: true, QuotaLeft: 0}), invalid)

	// The quota is checked on CREATE only.
	b := valid(attachment.KindFile)
	wantCode(t, "system update ignores quota", attachment.Validate(b, planner.OpUpdate, attachment.Facts{TaskExists: true, System: true}), nil)
}

func TestKeys(t *testing.T) {
	ws, id := uuid.MustParse("01937c1e-0000-7000-8000-000000000001"), uuid.MustParse("01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d")
	o, p, prefix := attachment.Keys(ws, id)
	base := "ws/01937c1e-0000-7000-8000-000000000001/01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d/"
	if o != base+"o" || p != base+"p" || prefix != base {
		t.Fatalf("Keys = %q %q %q", o, p, prefix)
	}
}

func TestDisposition(t *testing.T) {
	cases := []struct {
		mime     string
		name     string
		download bool
		want     string
	}{
		{"image/png", "a.png", false, `inline; filename="a.png"; filename*=UTF-8''a.png`},
		{"application/zip", "a.zip", false, `attachment; filename="a.zip"; filename*=UTF-8''a.zip`},
		{"image/png", "a.png", true, `attachment; filename="a.png"; filename*=UTF-8''a.png`},
		{"application/pdf", "doc.pdf", false, `inline; filename="doc.pdf"; filename*=UTF-8''doc.pdf`},
		{"video/mp4", "v.mp4", false, `inline; filename="v.mp4"; filename*=UTF-8''v.mp4`},
		{"audio/webm;codecs=opus", "Voice note.webm", false, `inline; filename="Voice note.webm"; filename*=UTF-8''Voice%20note.webm`},
		{"Image/PNG", "a.png", false, `inline; filename="a.png"; filename*=UTF-8''a.png`},
		{"text/html", "page.html", false, `attachment; filename="page.html"; filename*=UTF-8''page.html`},
		// The client's kind is not trusted (ruling R6a): a page the client labelled an image is still a download.
		{"text/html", "shot.png", false, `attachment; filename="shot.png"; filename*=UTF-8''shot.png`},
		{"image/svg+xml", "logo.svg", true, `attachment; filename="logo.svg"; filename*=UTF-8''logo.svg`},
		// SVG can carry script (A14): never inline, whatever its parameters or case.
		{"image/svg+xml", "logo.svg", false, `attachment; filename="logo.svg"; filename*=UTF-8''logo.svg`},
		{"Image/SVG+XML; charset=utf-8", "logo.svg", false, `attachment; filename="logo.svg"; filename*=UTF-8''logo.svg`},
		{"image/foo+xml", "x.xml", false, `attachment; filename="x.xml"; filename*=UTF-8''x.xml`},
		{"application/pdf", `résumé "final".pdf`, false,
			`inline; filename="r_sum_ _final_.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22.pdf`},
		{"application/zip", "a\\b%c;d.zip", false, `attachment; filename="a_b_c;d.zip"; filename*=UTF-8''a%5Cb%25c%3Bd.zip`},
		{"application/octet-stream", "😀 [x](y) \"q\".bin", true,
			`attachment; filename="_ [x](y) _q_.bin"; filename*=UTF-8''%F0%9F%98%80%20%5Bx%5D%28y%29%20%22q%22.bin`},
		{"application/zip", "", false, `attachment`},
	}
	for _, c := range cases {
		if got := attachment.Disposition(c.mime, c.name, c.download); got != c.want {
			t.Errorf("Disposition(%q, %q, %v) = %s, want %s", c.mime, c.name, c.download, got, c.want)
		}
	}
}

func TestMimes(t *testing.T) {
	for _, m := range []string{"image/webp", "image/jpeg", "image/png", "image/gif", "image/avif"} {
		if !attachment.PreviewMimeAllowed(m) {
			t.Errorf("PreviewMimeAllowed(%q) = false", m)
		}
	}
	for _, m := range []string{"", "image/svg+xml", "image/bmp", "text/html", "IMAGE/PNG", "image/png; charset=x"} {
		if attachment.PreviewMimeAllowed(m) {
			t.Errorf("PreviewMimeAllowed(%q) = true", m)
		}
	}
	for _, m := range []string{"image/png", "application/octet-stream", "audio/webm;codecs=opus", "audio/mp4; codecs=\"mp4a.40.2\"",
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/svg+xml", "Text/Plain"} {
		if !attachment.ValidMime(m) {
			t.Errorf("ValidMime(%q) = false", m)
		}
	}
	for _, m := range []string{"", "image", "/png", "image/", "image/png/x", "image /png", "image/png\n", "image/p\x00ng", "imäge/png",
		"image/png;", "image/png; =x", "application/" + strings.Repeat("x", 116)} {
		if attachment.ValidMime(m) {
			t.Errorf("ValidMime(%q) = true", m)
		}
	}
}
