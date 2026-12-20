// Package pull brings in a source that is an account and not a file (spec
// docs/specs/2026-12-20-microsoft-todo-import-design.md §5): the sign-in at the other service, the one read of what
// the person allowed, and the answer kept until they import it or leave. Everything lives in this process's memory:
// a token only while the read runs, the answer for TTL at most; nothing of either is ever written down or logged.
package pull

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"golang.org/x/oauth2"

	"todopia/server/internal/platform/msgraph"
)

// State is where a person's pull stands.
type State string

// States.
const (
	// None: nothing is going on (never begun, imported, left, or forgotten after TTL or a restart).
	None State = "none"
	// Reading: the account is being read; Status.Tasks grows.
	Reading State = "reading"
	// Ready: the answer waits for the preview and the import.
	Ready State = "ready"
	// Failed: Status.Reason says why; another sign-in starts over.
	Failed State = "failed"
)

// Reason is why a pull failed.
type Reason string

// Reasons.
const (
	// Denied: the person left Microsoft's page without allowing.
	Denied Reason = "denied"
	// Refused: Microsoft did not let the account allow it (a work or school account whose administrator must).
	Refused Reason = "refused"
	// ScopeMissing: the sign-in went through without the permission to read tasks.
	ScopeMissing Reason = "scope_missing"
	// Expired: the return came too late, twice, or after a restart.
	Expired Reason = "expired"
	// NoAccess: the account shows no To Do (a work account without a mailbox, or one whose organization closed it).
	NoAccess Reason = "no_access"
	// TooLarge: the account holds more than one import takes.
	TooLarge Reason = "too_large"
	// Unavailable: Microsoft did not answer, or our own registration is broken.
	Unavailable Reason = "unavailable"
)

// Status is what the import screen shows.
type Status struct {
	State  State  `json:"state"`
	Tasks  int    `json:"tasks,omitempty"`
	Reason Reason `json:"reason,omitempty"`
}

const (
	// signInTTL is how long the person may take at Microsoft.
	signInTTL = 10 * time.Minute
	// readTimeout ends a read that never finishes; well under the access token's hour.
	readTimeout = 15 * time.Minute
	// DefaultTTL is how long an answer waits for the person.
	DefaultTTL = 30 * time.Minute
	// maxReading is how many accounts are read at once; the others wait their turn.
	maxReading = 8
)

// Service holds the pulls, one for each person: a new sign-in replaces the last one. Use New.
type Service struct {
	graph    *msgraph.Client
	redirect string
	ttl      time.Duration
	log      *slog.Logger

	slots chan struct{}
	mu    sync.Mutex
	pulls map[uuid.UUID]*entry
}

// entry is one person's pull. Its fields are guarded by Service.mu, but for tasks.
type entry struct {
	ws              uuid.UUID
	state, verifier string // the sign-in in flight; "" once it came back
	status          Status
	tasks           atomic.Int64
	data            []byte // the answer, gzipped
	cancel          context.CancelFunc
	timer           *time.Timer
}

// New builds the service. redirect is the address registered with Microsoft; a ttl of 0 is DefaultTTL.
func New(graph *msgraph.Client, redirect string, ttl time.Duration, log *slog.Logger) *Service {
	if ttl == 0 {
		ttl = DefaultTTL
	}
	return &Service{graph: graph, redirect: redirect, ttl: ttl, log: log, slots: make(chan struct{}, maxReading), pulls: map[uuid.UUID]*entry{}}
}

// put makes e user's pull for at most ttl, in place of the one before, whose read ends.
func (s *Service) put(user uuid.UUID, e *entry, ttl time.Duration) {
	s.drop(user)
	s.pulls[user] = e
	s.expire(user, e, ttl)
}

// expire forgets e after ttl, if it is still user's.
func (s *Service) expire(user uuid.UUID, e *entry, ttl time.Duration) {
	if e.timer != nil {
		e.timer.Stop()
	}
	e.timer = time.AfterFunc(ttl, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.pulls[user] == e {
			s.drop(user)
		}
	})
}

func (s *Service) drop(user uuid.UUID) {
	if e := s.pulls[user]; e != nil {
		e.timer.Stop()
		if e.cancel != nil {
			e.cancel()
		}
		delete(s.pulls, user)
	}
}

// Begin starts a sign-in of user for ws and returns Microsoft's page to send the browser to.
func (s *Service) Begin(user, ws uuid.UUID) string {
	e := &entry{ws: ws, state: rand.Text(), verifier: oauth2.GenerateVerifier(), status: Status{State: None}}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.put(user, e, signInTTL)
	return s.graph.AuthURL(e.state, e.verifier, s.redirect, scopeTasks)
}

// Finish takes the browser's return from Microsoft: it redeems the code and starts the read, which goes on after the
// request. How it went is Status's to say. A return that is not user's own sign-in in flight changes nothing
// there is, so a forged one cannot spoil an answer that waits.
func (s *Service) Finish(ctx context.Context, user uuid.UUID, state, code, msErr string) {
	s.mu.Lock()
	e := s.pulls[user]
	if e == nil {
		s.put(user, failed(uuid.Nil, Expired), s.ttl)
	}
	if e == nil || e.state == "" || subtle.ConstantTimeCompare([]byte(e.state), []byte(state)) != 1 {
		s.mu.Unlock()
		return
	}
	verifier := e.verifier
	e.state, e.verifier = "", "" // single use
	if msErr != "" || code == "" {
		reason := Refused
		if msErr == "access_denied" {
			reason = Denied
		}
		s.put(user, failed(e.ws, reason), s.ttl)
		s.mu.Unlock()
		return
	}
	// The read outlives this request and ends with the person's leaving, another sign-in or its own timeout.
	read, cancel := context.WithTimeout(context.WithoutCancel(ctx), readTimeout)
	e.cancel, e.status = cancel, Status{State: Reading}
	s.expire(user, e, readTimeout+s.ttl)
	s.mu.Unlock()

	tok, err := s.graph.Exchange(ctx, code, verifier, s.redirect)
	if err == nil && !tok.Allows(scopeTasks) {
		err = errScope
	}
	if err != nil {
		cancel()
		s.done(user, e, nil, err)
		return
	}
	go func() {
		defer cancel()
		data, err := s.read(read, tok.Access, &e.tasks)
		s.done(user, e, data, err)
	}()
}

func failed(ws uuid.UUID, r Reason) *entry {
	return &entry{ws: ws, status: Status{State: Failed, Reason: r}}
}

// done records how e ended; nothing when the person left meanwhile.
func (s *Service) done(user uuid.UUID, e *entry, data []byte, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pulls[user] != e {
		return
	}
	s.expire(user, e, s.ttl)
	if err == nil {
		e.data, e.status = data, Status{State: Ready}
		return
	}
	reason := reasonOf(err)
	e.status = Status{State: Failed, Reason: reason}
	if reason == Unavailable { // the others are the person's to act on
		s.log.Error("microsoft to do: the read failed", "workspace", e.ws, "error", err)
	}
}

var (
	errScope    = errors.New("pull: the permission was not granted")
	errTooLarge = errors.New("pull: too much for one import")
)

func reasonOf(err error) Reason {
	switch {
	case errors.Is(err, errScope):
		return ScopeMissing
	case errors.Is(err, errTooLarge):
		return TooLarge
	case errors.Is(err, msgraph.ErrExpired):
		return Expired
	case errors.Is(err, errNoAccess):
		return NoAccess
	}
	return Unavailable
}

// Status is where user's pull for ws stands.
func (s *Service) Status(user, ws uuid.UUID) Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.pulls[user]
	if e == nil || (e.ws != ws && e.ws != uuid.Nil) {
		return Status{State: None}
	}
	st := e.status
	if st.State != Failed {
		st.Tasks = int(e.tasks.Load())
	}
	return st
}

// Open is the answer that waits for user and ws, to read from the start; false when there is none.
func (s *Service) Open(user, ws uuid.UUID) (io.Reader, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.pulls[user]
	if e == nil || e.ws != ws || e.status.State != Ready {
		return nil, false
	}
	r, err := gzip.NewReader(bytes.NewReader(e.data))
	return r, err == nil
}

// Forget drops user's pull, its read and its answer: imported, or left.
func (s *Service) Forget(user uuid.UUID) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.drop(user)
}

// read waits for a slot and reads the account into the gzipped JSON lines imports/mstodo reads.
func (s *Service) read(ctx context.Context, token string, tasks *atomic.Int64) ([]byte, error) {
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	case <-ctx.Done():
		return nil, fmt.Errorf("waiting for a turn: %w", ctx.Err())
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if err := s.todo(ctx, token, zw, tasks); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
