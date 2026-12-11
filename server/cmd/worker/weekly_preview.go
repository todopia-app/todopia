package main

import (
	"flag"
	"fmt"
	"io"
	"os"

	"todopia/server/internal/notify/weekly"
)

// runWeeklyPreview writes the weekly report of weekly.Sample (made-up lists) as HTML to a file, for the
// look review in a browser: the full week in the personal voice, the quiet week, or the full week in the
// self-host voice. It reads no environment and no database.
func runWeeklyPreview(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("weekly-preview", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	out := fs.String("out", "", "the HTML file to write")
	variant := fs.String("variant", "full", "full, quiet or selfhost")
	if err := fs.Parse(args); err != nil || *out == "" || fs.NArg() != 0 ||
		(*variant != "full" && *variant != "quiet" && *variant != "selfhost") {
		_, _ = fmt.Fprint(stderr, usage)
		return 2
	}
	s, week := weekly.Sample(*variant == "quiet")
	v := weekly.Voice{Personal: true, From: "Dima from todopia <dima@todopia.example>", ReplyTo: "hello@todopia.example"}
	if *variant == "selfhost" {
		v = weekly.Voice{From: "todopia <todopia@selfhost.example>"}
	}
	m, err := weekly.Render(s, v, week, "https://todopia.example/app", "https://todopia.example/api/mail/weekly/unsubscribe?t=preview")
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	if err := os.WriteFile(*out, []byte(m.HTML), 0o644); err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "%s (%d bytes): %s\n", *out, len(m.HTML), m.Subject)
	return 0
}
