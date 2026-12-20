package todoist

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"path"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"todopia/server/internal/imports/model"
)

// Limits of an upload, unpacked (variables: tests lower them).
var (
	maxBytes int64 = 100 << 20
	maxFiles       = 1000
)

// inboxName is the project that is the Inbox.
const inboxName = "Inbox"

// project is one project's CSV.
type project struct {
	file string // the file's name, for the report
	name string // the project's: the file's name without its id and extension
	id   string // Todoist's id, "" when the file's name has none
	data []byte // without a byte order mark
	asOf time.Time
	// backup says the file came in a backup ZIP, whose dates are absolute.
	backup bool
}

type upload struct {
	projects   []project
	unreadable []string // files that could not be opened at all, or are not UTF-8
	older      []string // files of a project that came in a newer one too
	others     int      // files of a ZIP that are no CSV
}

var (
	zipMagic = []byte("PK")
	utf8BOM  = []byte("\xef\xbb\xbf")
	// backupStamp is the time in a backup's name: Todoist_backup_2026-09-19_2210_UTC.zip.
	backupStamp = regexp.MustCompile(`(\d{4}-\d{2}-\d{2}_\d{4})_UTC`)
	// projectID is the id a backup puts after a project's name: 16 letters and
	// digits, or the older numbers; a browser may add " (1)" to it. A shorter
	// bracket ("Plans [2027]") is the name's own.
	projectID = regexp.MustCompile(`^(.*?)\s*\[([0-9]{6,}|[0-9A-Za-z]{16})\](?:\s*\(\d+\))?$`)
)

// unpack takes the CSVs out of the uploaded files. The same file twice counts
// once, and of two files with one project id (two backups, a download repeated)
// the newer one is read.
func unpack(files []model.File) (upload, error) {
	var up upload
	left := maxBytes
	seen := map[string]bool{}
	read := func(r io.Reader) ([]byte, error) {
		data, err := io.ReadAll(io.LimitReader(r, left+1))
		if left -= int64(len(data)); left < 0 {
			return nil, ErrTooLarge
		}
		return data, err
	}
	byID := map[string]int{}
	add := func(file string, data []byte, asOf time.Time, backup bool) {
		file = clean(file)
		k := file + "\x00" + string(data)
		switch {
		case seen[k]:
			return
		case !utf8.Valid(data): // re-saved in another encoding: its text would be garbled
			up.unreadable = append(up.unreadable, file)
			return
		}
		seen[k] = true
		name, id := projectName(file)
		p := project{file: file, name: name, id: id, data: bytes.ReplaceAll(bytes.TrimPrefix(data, utf8BOM), []byte{0}, nil), asOf: asOf, backup: backup}
		i, twice := byID[id]
		switch {
		case id == "" || !twice:
			byID[id] = len(up.projects)
			up.projects = append(up.projects, p)
		case p.asOf.After(up.projects[i].asOf):
			up.older = append(up.older, up.projects[i].file)
			up.projects[i] = p
		default:
			up.older = append(up.older, file)
		}
	}
	if len(files) > maxFiles {
		return up, ErrTooLarge
	}
	for _, f := range files {
		data, err := read(f)
		if err != nil {
			return up, wrap(err)
		}
		if !bytes.HasPrefix(data, zipMagic) {
			add(f.Name, data, f.Modified, false)
			continue
		}
		zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			up.unreadable = append(up.unreadable, clean(f.Name))
			continue
		}
		if len(zr.File) > maxFiles {
			return up, ErrTooLarge
		}
		asOf := backupTime(f, zr.File)
		for _, e := range zr.File {
			base := path.Base(e.Name)
			switch {
			case e.FileInfo().IsDir(), strings.HasPrefix(base, "."), strings.HasPrefix(e.Name, "__MACOSX/"):
				continue // what a Mac adds to a ZIP packed again
			case !strings.EqualFold(path.Ext(base), ".csv"):
				up.others++
				continue
			}
			data, err := readEntry(e, read)
			switch {
			case errors.Is(err, ErrTooLarge):
				return up, err
			case err != nil:
				up.unreadable = append(up.unreadable, clean(base))
			default:
				add(base, data, asOf, true)
			}
		}
	}
	return up, nil
}

// clean makes a file's name storable: valid UTF-8 without NUL.
func clean(name string) string {
	return strings.ToValidUTF8(strings.ReplaceAll(name, "\x00", ""), "\uFFFD")
}

func wrap(err error) error {
	if errors.Is(err, ErrTooLarge) {
		return err
	}
	return fmt.Errorf("todoist: read: %w", err)
}

func readEntry(e *zip.File, read func(io.Reader) ([]byte, error)) ([]byte, error) {
	rc, err := e.Open()
	if err != nil {
		return nil, err
	}
	defer func() { _ = rc.Close() }() // a read-only decompressor: the read reported its errors
	return read(rc)
}

// backupTime is when a backup was made: the stamp in its name, else its newest
// entry, else the file's own time.
func backupTime(f model.File, entries []*zip.File) time.Time {
	if m := backupStamp.FindStringSubmatch(f.Name); m != nil {
		if t, err := time.Parse("2006-01-02_1504", m[1]); err == nil {
			return t
		}
	}
	var newest time.Time
	for _, e := range entries {
		// A ZIP without times says 1979 or 1980; Todoist is of 2007.
		if t := e.Modified; t.Year() >= 2007 && t.After(newest) {
			newest = t
		}
	}
	if newest.IsZero() {
		return f.Modified
	}
	return newest
}

// projectName reads a project's name and id off its file's name.
func projectName(file string) (name, id string) {
	if ext := path.Ext(file); strings.EqualFold(ext, ".csv") {
		file = file[:len(file)-len(ext)]
	}
	file = strings.TrimSpace(file)
	if m := projectID.FindStringSubmatch(file); m != nil && strings.ContainsAny(m[2], "0123456789") { // not a word of 16 letters
		return m[1], m[2]
	}
	return file, ""
}
