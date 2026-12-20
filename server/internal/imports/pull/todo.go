package pull

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"sync/atomic"

	"todopia/server/internal/imports/mstodo"
	"todopia/server/internal/platform/msgraph"
)

// The read of Microsoft To Do (spec §2): the lists, then each list's tasks page by page, one request at a time,
// written down as the JSON lines imports/mstodo reads.

const (
	// scopeTasks is the one permission asked for.
	scopeTasks = "https://graph.microsoft.com/Tasks.Read"

	pageSize = 100
	// preferUTC makes the zone of every date the one the reader's date rule is for.
	preferUTC = `outlook.timezone="UTC"`
)

// What one account may hold (variables: tests lower them): maxBytes unpacked, maxTasks in all.
var (
	maxBytes = 100 << 20
	maxTasks = mstodo.MaxTasks
)

var (
	errNoAccess = errors.New("pull: the account shows no To Do")
	errNoLists  = errors.New("pull: Microsoft named no list")
	errBroken   = errors.New("pull: an answer that is no JSON")
)

// sheet is the account as it is written down, gzipped. Its first error stays (err), so a writer may go on and ask once.
type sheet struct {
	buf  bytes.Buffer
	zip  *gzip.Writer
	left int
	err  error
}

func newSheet() *sheet {
	s := &sheet{left: maxBytes}
	s.zip = gzip.NewWriter(&s.buf)
	return s
}

// Write fails with errTooLarge past maxBytes.
func (s *sheet) Write(p []byte) (int, error) {
	if s.left -= len(p); s.left < 0 {
		return 0, errTooLarge
	}
	return s.zip.Write(p)
}

func (s *sheet) add(l mstodo.Line) {
	if s.err == nil {
		s.err = json.NewEncoder(s).Encode(l)
	}
}

func (s *sheet) bytes() ([]byte, error) {
	_ = s.zip.Close() // into memory: it does not fail
	return s.buf.Bytes(), s.err
}

// todo writes down the account token opens and counts its tasks.
func (s *Service) todo(ctx context.Context, token string, tasks *atomic.Int64) ([]byte, error) {
	lists, err := s.lists(ctx, token)
	if err != nil {
		return nil, err
	}
	out := newSheet()
	for _, raw := range lists {
		var l mstodo.List
		if err := json.Unmarshal(raw, &l); err != nil || l.ID == "" {
			return nil, fmt.Errorf("%w: a list", errBroken)
		}
		out.add(mstodo.Line{List: raw})
		if l.Flagged() {
			continue
		}
		err := s.tasks(ctx, token, l.ID, out, tasks)
		if errors.Is(err, msgraph.ErrNotFound) || errors.Is(err, msgraph.ErrForbidden) { // this list only: a share that ended
			out.add(mstodo.Line{Unreadable: true})
		} else if err != nil {
			return nil, err
		}
	}
	return out.bytes()
}

// lists are the account's lists. The plain answer has been leaving lists out, the one for changes has them all but is
// the less documented: both are read and joined by id, and only the first has to succeed.
func (s *Service) lists(ctx context.Context, token string) ([]json.RawMessage, error) {
	var out []json.RawMessage
	seen := map[string]bool{}
	collect := func(target string) error {
		for target != "" {
			body, err := s.graph.Get(ctx, token, target)
			if err != nil {
				return err
			}
			var p struct {
				Value []json.RawMessage `json:"value"`
				Next  string            `json:"@odata.nextLink"`
			}
			if err := json.Unmarshal(body, &p); err != nil {
				return fmt.Errorf("%w: the lists", errBroken)
			}
			for _, raw := range p.Value {
				var l struct {
					ID      string          `json:"id"`
					Removed json.RawMessage `json:"@removed"`
				}
				if json.Unmarshal(raw, &l) == nil && l.Removed == nil && !seen[l.ID] {
					seen[l.ID] = true
					out = append(out, raw)
				}
			}
			target = p.Next
		}
		return nil
	}
	err := collect("/me/todo/lists")
	if errors.Is(err, msgraph.ErrUnauthorized) || errors.Is(err, msgraph.ErrForbidden) || errors.Is(err, msgraph.ErrNotFound) {
		return nil, errNoAccess // a fresh token refused: no mailbox, or a tenant that closed it
	}
	if err != nil {
		return nil, err
	}
	if err := collect("/me/todo/lists/delta"); err != nil && ctx.Err() == nil {
		s.log.Warn("microsoft to do: the second read of the lists failed", "error", err)
	}
	if len(out) == 0 { // every account has the built-in one
		return nil, errNoLists
	}
	return out, nil
}

// tasks writes the tasks of a list. A page that breaks off is asked for once more; then its whole tasks and the fields
// of the broken one are taken, and the next request starts after it.
func (s *Service) tasks(ctx context.Context, token, list string, out *sheet, count *atomic.Int64) error {
	start := func(skip int) string {
		q := url.Values{"$top": {strconv.Itoa(pageSize)}, "$expand": {"checklistItems"}}
		if skip > 0 {
			q.Set("$skip", strconv.Itoa(skip))
		}
		return "/me/todo/lists/" + url.PathEscape(list) + "/tasks?" + q.Encode()
	}
	read, retried := 0, false
	for target := start(0); target != ""; {
		body, err := s.graph.Get(ctx, token, target, preferUTC)
		if err != nil {
			return err
		}
		p := parsePage(body)
		if !p.whole && !retried {
			retried = true
			continue
		}
		retried = false
		n := len(p.tasks)
		if p.partial != nil {
			n++
		}
		if !p.whole && n == 0 {
			return fmt.Errorf("%w: a page of tasks", errBroken)
		}
		if n > 0 {
			out.add(mstodo.Line{Tasks: p.tasks, Partial: p.partial})
		}
		read += n
		if count.Add(int64(n)) > int64(maxTasks) || out.err != nil {
			return errTooLarge // the one way a sheet fails
		}
		if target = p.next; !p.whole {
			target = start(read)
		}
	}
	return nil
}

type page struct {
	tasks []json.RawMessage
	// partial is the task the page broke off in, with the fields that came; whole says it did not break.
	partial json.RawMessage
	whole   bool
	next    string
}

// parsePage reads a page of tasks as far as it goes.
func parsePage(body []byte) page {
	var all struct {
		Value []json.RawMessage `json:"value"`
		Next  string            `json:"@odata.nextLink"`
	}
	if json.Unmarshal(body, &all) == nil {
		return page{tasks: all.Value, whole: true, next: all.Next}
	}
	var p page
	dec := json.NewDecoder(bytes.NewReader(body))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return p
	}
	for {
		key, err := dec.Token()
		if err != nil || key == json.Delim('}') {
			return p
		}
		if key == "value" {
			break
		}
		var skip json.RawMessage
		if dec.Decode(&skip) != nil {
			return p
		}
	}
	if t, err := dec.Token(); err != nil || t != json.Delim('[') {
		return p
	}
	for dec.More() {
		from := dec.InputOffset()
		var task json.RawMessage
		if dec.Decode(&task) != nil {
			p.partial = fields(bytes.TrimLeft(body[from:], ", \r\n\t"))
			return p
		}
		p.tasks = append(p.tasks, task)
	}
	return p
}

// fields are the whole fields of an object that breaks off, as an object; nil without one.
func fields(body []byte) json.RawMessage {
	dec := json.NewDecoder(bytes.NewReader(body))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil
	}
	out := map[string]json.RawMessage{}
	for {
		key, err := dec.Token()
		name, ok := key.(string)
		if err != nil || !ok {
			break
		}
		var v json.RawMessage
		if dec.Decode(&v) != nil {
			break
		}
		out[name] = v
	}
	if len(out) == 0 {
		return nil
	}
	raw, _ := json.Marshal(out) // whole JSON values under string keys: it cannot fail
	return raw
}
