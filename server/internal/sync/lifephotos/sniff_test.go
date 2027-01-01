package lifephotos_test

import (
	"testing"

	"todopia/server/internal/sync/lifephotos"
)

func TestSniff(t *testing.T) {
	for name, tc := range map[string]struct{ in, want string }{
		"jpeg":                    {"\xff\xd8\xff\xe0\x00\x10JFIF", "image/jpeg"},
		"png":                     {"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR", "image/png"},
		"gif":                     {"GIF89a\x01\x00\x01\x00", "image/gif"},
		"old gif":                 {"GIF87a\x01\x00\x01\x00", "image/gif"},
		"webp":                    {"RIFF\x24\x00\x00\x00WEBPVP8 ", "image/webp"},
		"avif":                    {"\x00\x00\x00\x1cftypavif\x00\x00\x00\x00mif1miaf", "image/avif"},
		"avif by its compatibles": {"\x00\x00\x00\x1cftypmif1\x00\x00\x00\x00miafavif", "image/avif"},

		"empty":                     {"", ""},
		"svg":                       {`<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>`, ""},
		"html":                      {"<!doctype html><html>", ""},
		"wav":                       {"RIFF\x24\x00\x00\x00WAVEfmt ", ""},
		"mp4":                       {"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom", ""},
		"heic":                      {"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic", ""},
		"avif as the minor version": {"\x00\x00\x00\x14ftypmp42avifmp42", ""},
		"avif after the ftyp box":   {"\x00\x00\x00\x14ftypmp42\x00\x00\x00\x00mp42avif", ""},
		"cut short":                 {"\x89PNG", ""},
		"cut short in the ftyp box": {"\x00\x00\x00\x1cftyp", ""},
	} {
		if got := lifephotos.Sniff([]byte(tc.in)); got != tc.want {
			t.Errorf("%s: %q, want %q", name, got, tc.want)
		}
	}
}
