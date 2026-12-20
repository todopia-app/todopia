package todoist

import (
	"encoding/json"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// labels splits the "@labels" that end a task's content from its title. An
// "@word" before other text stays in the title: the file does not tell a label
// from text there. A content of labels only keeps them as its title too.
func labels(content string) (title string, tags []string) {
	title = content
	for {
		trimmed := strings.TrimRightFunc(title, unicode.IsSpace)
		word := trimmed
		if i := strings.LastIndexFunc(trimmed, unicode.IsSpace); i >= 0 {
			_, n := utf8.DecodeRuneInString(trimmed[i:])
			word = trimmed[i+n:]
		}
		name, isLabel := strings.CutPrefix(word, "@")
		if !isLabel || name == "" || strings.Contains(name, "@") {
			break
		}
		title = trimmed[:len(trimmed)-len(name)-1]
		if !slices.Contains(tags, name) {
			tags = append(tags, name)
		}
	}
	slices.Reverse(tags)
	if title = strings.TrimSpace(title); title == "" {
		title = content
	}
	return title, tags
}

var personID = regexp.MustCompile(`\s*\(\d+\)$`)

// person is the name of "Evan (14781400)".
func person(s string) string { return personID.ReplaceAllString(s, "") }

// describe is a task's description: Todoist's own, then the facts kept as text,
// then the comments.
func describe(r *row) string {
	var parts []string
	if r.task.Description != "" {
		parts = append(parts, r.task.Description)
	}
	parts = append(parts, r.facts...)
	if len(r.comments) > 0 {
		parts = append(parts, "**Comments**")
		parts = append(parts, r.comments...)
	}
	return strings.Join(parts, "\n\n")
}

// comment is a note row as text, headed by its author and day, and the names of
// the files attached to it, which stay in Todoist. An empty one is "".
func comment(c cells, loc *time.Location) (string, []string) {
	text, files := attachments(c.text("CONTENT"))
	if text = strings.TrimSpace(text); text == "" {
		return "", nil
	}
	var head []string
	if who := person(c.text("AUTHOR")); who != "" {
		head = append(head, who)
	}
	if t, err := time.Parse(time.RFC3339, c.text("DATE")); err == nil {
		head = append(head, t.In(loc).Format(time.DateOnly))
	}
	if len(head) > 0 {
		text = "*" + strings.Join(head, ", ") + "*\n\n" + text
	}
	return text, files
}

const fileMark = "[[file "

// attached is the JSON of a "[[file …]]": an uploaded file, or a link's preview.
type attached struct {
	Name  string `json:"file_name"`
	URL   string `json:"file_url"`
	Title string `json:"title"`
	Link  string `json:"url"`
}

// attachments replaces each "[[file {json}]]" of a comment: a file by a line
// that says it stayed in Todoist and links to it, a link's preview by the link.
// Anything else stays as it is.
func attachments(text string) (string, []string) {
	var out strings.Builder
	var names []string
	for {
		before, rest, found := strings.Cut(text, fileMark)
		out.WriteString(before)
		if !found {
			return out.String(), names
		}
		var f attached
		dec := json.NewDecoder(strings.NewReader(rest))
		err := dec.Decode(&f)
		tail, closed := strings.CutPrefix(rest[dec.InputOffset():], "]]")
		switch {
		case err != nil || !closed || f == attached{}:
			out.WriteString(fileMark)
			text = rest
			continue
		case f.Name == "" && f.URL == "":
			out.WriteString(link(firstOf(f.Title, f.Link), f.Link))
		default:
			name := firstOf(f.Name, "file")
			names = append(names, name)
			out.WriteString("📎 " + link(name, f.URL) + " — left in Todoist")
		}
		text = tail
	}
}

func firstOf(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

var (
	linkText = strings.NewReplacer(`\`, `\\`, "[", `\[`, "]", `\]`, "\n", " ")
	linkURL  = strings.NewReplacer("(", "%28", ")", "%29", " ", "%20")
)

// link is a markdown link, or the text alone when raw is no web address.
func link(text, raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return text
	}
	return "[" + linkText.Replace(text) + "](" + linkURL.Replace(raw) + ")"
}
