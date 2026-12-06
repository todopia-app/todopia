package attachment

import (
	"mime"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
)

// Kind is the client's classification of an attachment (spec A14). The zero value is unset.
type Kind uint8

// Attachment kinds (the pb AttachmentKind values).
const (
	KindImage Kind = iota + 1 // a previewable raster image
	KindAudio                 // a recorded voice note or an audio file
	KindFile
)

// Bounds (spec §4.1), mirrored by the migration's CHECK constraints.
const (
	// MaxSize is S3's single-PUT ceiling (5 GiB, A5): the only per-file limit besides the quota.
	MaxSize = 5 << 30
	// MaxPreviewSize is the largest preview a client may upload (32 MiB).
	MaxPreviewSize = 32 << 20
	// WaveformLen is the number of peaks a voice note stores (or none).
	WaveformLen = 48

	maxNameRunes  = 255
	maxMimeLen    = 127
	maxDurationMs = 86_400_000 // 24 h
	maxDimension  = 100_000
)

// Attachment is one attachment row. Ready, Referenced, the preview fields and the dimensions are
// written by the server only; the rest by the client's CREATE.
type Attachment struct {
	ID, WorkspaceID, TaskID uuid.UUID
	Kind                    Kind
	Name, Mime              string
	SizeBytes               int64
	DurationMs              uint32
	Waveform                []byte
	PreviewMime             string
	PreviewBytes            int64
	Width, Height           uint32
	Ready, Referenced       bool
}

// Facts are what Validate needs from the database. TaskExists: the owner task is a row of the
// workspace (live or trashed). QuotaLeft: the user's quota minus their usage (spec A6), checked on
// CREATE. System: the server itself writes (ApplySystem), so server fields and UPDATE / PURGE are
// allowed.
type Facts struct {
	TaskExists bool
	QuotaLeft  int64
	System     bool
}

// Validate decides a mutation of an attachment. Clients may only CREATE (UPDATE / DELETE / RESTORE
// / PURGE are CodeInvalid); the server (Facts.System) may also UPDATE and PURGE. Attachments are
// never trashed, so DELETE and RESTORE are refused even for the server. A CREATE over the quota is
// CodeQuotaExceeded; every other failure is CodeInvalid.
func Validate(a Attachment, op planner.Op, f Facts) *planner.Error {
	switch op {
	case planner.OpCreate:
	case planner.OpUpdate, planner.OpPurge:
		if !f.System {
			return planner.Reject(planner.CodeInvalid, "an attachment cannot be changed after it is created")
		}
		if op == planner.OpPurge {
			return nil
		}
	default:
		return planner.Reject(planner.CodeInvalid, "an attachment is never trashed")
	}
	if !f.System && (a.Ready || a.Referenced || a.PreviewMime != "" || a.PreviewBytes != 0 || a.Width != 0 || a.Height != 0) {
		return planner.Reject(planner.CodeInvalid, "attachment upload_state, referenced, preview and dimensions are written by the server")
	}
	if e := validateFields(a); e != nil {
		return e
	}
	if !f.TaskExists {
		return planner.Reject(planner.CodeInvalid, "attachment task %s is not a task of this workspace", a.TaskID)
	}
	if op == planner.OpCreate && f.QuotaLeft < a.SizeBytes {
		return planner.Reject(planner.CodeQuotaExceeded, "not enough storage space for %d bytes", a.SizeBytes)
	}
	return nil
}

func validateFields(a Attachment) *planner.Error {
	if a.TaskID == uuid.Nil {
		return planner.Reject(planner.CodeInvalid, "an attachment needs a task")
	}
	if a.Kind < KindImage || a.Kind > KindFile {
		return planner.Reject(planner.CodeInvalid, "attachment kind %d is not image, audio or file", a.Kind)
	}
	if !utf8.ValidString(a.Name) || planner.HasNUL(a.Name) || utf8.RuneCountInString(a.Name) > maxNameRunes {
		return planner.Reject(planner.CodeInvalid, "an attachment name is valid text of at most %d characters", maxNameRunes)
	}
	if !ValidMime(a.Mime) {
		return planner.Reject(planner.CodeInvalid, "attachment mime %q is not type/subtype of at most %d characters", a.Mime, maxMimeLen)
	}
	if a.SizeBytes < 1 || a.SizeBytes > MaxSize {
		return planner.Reject(planner.CodeInvalid, "attachment size %d is not 1 byte to 5 GiB", a.SizeBytes)
	}
	if a.Kind == KindAudio {
		if a.DurationMs < 1 || a.DurationMs > maxDurationMs {
			return planner.Reject(planner.CodeInvalid, "an audio attachment needs a duration of 1 ms to 24 h")
		}
		if len(a.Waveform) != 0 && len(a.Waveform) != WaveformLen {
			return planner.Reject(planner.CodeInvalid, "an audio waveform has %d peaks or none", WaveformLen)
		}
	} else if a.DurationMs != 0 || len(a.Waveform) != 0 {
		return planner.Reject(planner.CodeInvalid, "only audio attachments have a duration and a waveform")
	}
	switch {
	case a.PreviewMime != "" && (a.Kind != KindImage || !PreviewMimeAllowed(a.PreviewMime)):
		return planner.Reject(planner.CodeInvalid, "attachment preview mime %q is not allowed", a.PreviewMime)
	case a.PreviewBytes < 0 || a.PreviewBytes > MaxPreviewSize || (a.PreviewMime == "" && a.PreviewBytes != 0):
		return planner.Reject(planner.CodeInvalid, "attachment preview size %d is not allowed", a.PreviewBytes)
	}
	if a.Width != 0 || a.Height != 0 {
		if a.Kind != KindImage || a.Width < 1 || a.Width > maxDimension || a.Height < 1 || a.Height > maxDimension {
			return planner.Reject(planner.CodeInvalid, "image dimensions are both 1 to %d", maxDimension)
		}
	}
	return nil
}

// Keys returns the object keys of an attachment (A9): the original, the preview and the prefix
// both live under (the unit of deletion).
func Keys(ws, id uuid.UUID) (original, preview, prefix string) {
	prefix = "ws/" + ws.String() + "/" + id.String() + "/"
	return prefix + "o", prefix + "p", prefix
}

var previewMimes = map[string]bool{"image/webp": true, "image/jpeg": true, "image/png": true, "image/gif": true, "image/avif": true}

// PreviewMimeAllowed reports whether m may be a preview's (and the preview endpoint's) type:
// exactly one of image/webp, image/jpeg, image/png, image/gif, image/avif.
func PreviewMimeAllowed(m string) bool { return previewMimes[m] }

// ValidMime reports whether m is a media type: type/subtype (RFC 6838 restricted names), optionally
// followed by parameters (`audio/webm;codecs=opus`), at most 127 characters, ASCII only.
func ValidMime(m string) bool {
	if len(m) > maxMimeLen {
		return false
	}
	for i := 0; i < len(m); i++ {
		if m[i] < 0x20 || m[i] > 0x7e {
			return false
		}
	}
	base, params, hasParams := strings.Cut(m, ";")
	typ, sub, ok := strings.Cut(base, "/")
	if !ok || !restrictedName(typ) || !restrictedName(sub) {
		return false
	}
	if hasParams {
		// ParseMediaType checks the parameter syntax (no control characters, token=value pairs).
		if _, p, err := mime.ParseMediaType(m); err != nil || len(p) == 0 || strings.TrimSpace(params) == "" {
			return false
		}
	}
	return true
}

// restrictedName is RFC 6838 §4.2: a letter or digit, then letters, digits and !#$&-^_.+ .
func restrictedName(s string) bool {
	if s == "" || len(s) > maxMimeLen {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
		case i > 0 && strings.IndexByte("!#$&-^_.+", c) >= 0:
		default:
			return false
		}
	}
	return true
}

// Disposition is the Content-Disposition of an original (A16): `inline` for an image, audio, video
// or PDF mime, `attachment` for anything else (SVG and every other `+xml` type included: A14) or
// when download is set. It is decided from the mime
// alone, never from the client's kind (a client could label text/html an image). The name goes as an
// RFC 5987 `filename*` plus an ASCII `filename` fallback (non-ASCII, control characters, `"`, `\` and
// `%` replaced by `_`). An empty name sends no file name.
func Disposition(m, name string, download bool) string {
	typ := "attachment"
	if !download && inlineMime(m) {
		typ = "inline"
	}
	if name == "" {
		return typ
	}
	var ascii, enc strings.Builder
	for _, r := range name {
		if r < 0x20 || r > 0x7e || r == '"' || r == '\\' || r == '%' {
			ascii.WriteByte('_')
		} else {
			ascii.WriteRune(r)
		}
	}
	const hex = "0123456789ABCDEF"
	for i := 0; i < len(name); i++ {
		c := name[i]
		if attrChar(c) {
			enc.WriteByte(c)
		} else {
			enc.WriteByte('%')
			enc.WriteByte(hex[c>>4])
			enc.WriteByte(hex[c&15])
		}
	}
	return typ + `; filename="` + ascii.String() + `"; filename*=UTF-8''` + enc.String()
}

// attrChar is RFC 5987's attr-char: ALPHA / DIGIT / "!#$&+-.^_`|~".
func attrChar(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte("!#$&+-.^_`|~", c) >= 0
}

func inlineMime(m string) bool {
	base, _, _ := strings.Cut(m, ";")
	base = strings.ToLower(strings.TrimSpace(base))
	if strings.HasSuffix(base, "+xml") {
		return false // SVG (and any XML image type) can carry script (A14): always a download
	}
	return strings.HasPrefix(base, "image/") || strings.HasPrefix(base, "audio/") || strings.HasPrefix(base, "video/") || base == "application/pdf"
}
