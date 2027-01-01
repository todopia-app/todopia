package lifephotos

import "bytes"

// Sniff is the type of the picture b, told from its first bytes: image/webp, image/jpeg, image/png, image/gif or
// image/avif, the types a browser shows and that carry no script. "" for anything else (SVG and HTML included).
func Sniff(b []byte) string {
	switch {
	case bytes.HasPrefix(b, []byte("\xff\xd8\xff")):
		return "image/jpeg"
	case bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")):
		return "image/png"
	case bytes.HasPrefix(b, []byte("GIF87a")), bytes.HasPrefix(b, []byte("GIF89a")):
		return "image/gif"
	case len(b) >= 12 && bytes.HasPrefix(b, []byte("RIFF")) && string(b[8:12]) == "WEBP":
		return "image/webp"
	case isAVIF(b):
		return "image/avif"
	}
	return ""
}

// isAVIF reports whether b starts with an ISO media `ftyp` box whose brands name AVIF: the major one, then (after the
// minor version) the compatible ones.
func isAVIF(b []byte) bool {
	if len(b) < 16 || string(b[4:8]) != "ftyp" {
		return false
	}
	end := int(b[0])<<24 | int(b[1])<<16 | int(b[2])<<8 | int(b[3])
	for i := 8; i+4 <= min(end, len(b), 256); i += 4 {
		if brand := string(b[i : i+4]); i != 12 && (brand == "avif" || brand == "avis") {
			return true
		}
	}
	return false
}
