// Package provider is what the calendars block asks of a calendar service (ADR 0084): a Provider
// opens an account's stored secret, a Session reads with it. What only some services have (a list of
// calendars, push channels, revocation) are optional interfaces. No I/O of its own.
package provider

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/model"
)

// What a provider's call can fail with; every other failure wraps ErrUnavailable. No message carries
// a secret, an address or anything of an event.
var (
	// ErrInvalidGrant: the stored secret no longer opens the account; the person reconnects.
	ErrInvalidGrant = errors.New("calendar provider: the grant is no longer valid")
	// ErrRefused: the address answers, but not with the calendar (gone, forbidden, a web page). It may pass; when it
	// lasts, the person gives a new one.
	ErrRefused = errors.New("calendar provider: refused")
	// ErrUnauthorized: the service refused an access token it gave.
	ErrUnauthorized = errors.New("calendar provider: unauthorized")
	// ErrRateLimited: too many requests; back off.
	ErrRateLimited = errors.New("calendar provider: rate limited")
	// ErrNotFound: the calendar is gone or no longer readable; the account's list tells.
	ErrNotFound = errors.New("calendar provider: not found")
	// ErrUnavailable: the service is down, slow or unreachable.
	ErrUnavailable = errors.New("calendar provider: unavailable")
)

// Provider is one calendar service.
type Provider interface {
	// Open is a session of account with its secret as stored (a refresh token, a link, a password). It does no I/O.
	Open(account uuid.UUID, secret []byte) Session
}

// Session reads one account.
type Session interface {
	// Events reads a calendar's changes since the request's cursor, or everything it has.
	Events(ctx context.Context, r EventsRequest) (EventsPage, error)
}

// EventsRequest names a calendar to read. Zone is its zone when the service gives none, OwnerZone the
// person's; BusyOnly marks a free/busy calendar (its events have no titles); an empty Cursor asks for everything.
type EventsRequest struct {
	CalendarID, Zone, OwnerZone string
	BusyOnly                    bool
	Cursor                      string
	// Since is where the window begins: a service that can leaves out what ended before it.
	Since time.Time
}

// EventsPage is a whole answer (every page of it).
type EventsPage struct {
	Items []model.SourceEvent
	// Full: Items are all of the calendar's events and replace what is stored; otherwise they are changes.
	Full bool
	// Replaced are the items (SourceEvent.Item) whose stored events go first: the ones that come again in Items and
	// the ones gone. Only of a service that keeps a series and its exceptions in one item.
	Replaced []string
	// Access is the calendar's access as this read shows it (a planner/calendar Access value): a link published with or
	// without details. "" says nothing about it.
	Access string
	// Cursor is where the next read goes on from.
	Cursor string
}

// Lister is a Session whose account has a list of calendars that changes at the service.
type Lister interface {
	Calendars(ctx context.Context) ([]model.Calendar, error)
}

// Watcher is a Session of a service that pushes changes.
type Watcher interface {
	// WebhookPath is the path of todopia's origin the service calls.
	WebhookPath() string
	// WatchCalendars and WatchEvents make a channel for the calendar list and for a calendar's events.
	WatchCalendars(ctx context.Context, ch Channel) (Channel, error)
	WatchEvents(ctx context.Context, calendarID string, ch Channel) (Channel, error)
	// Stop ends a channel; one the service no longer knows is stopped already.
	Stop(ctx context.Context, ch Channel) error
}

// Channel is a push channel: ID, Token and Address are ours, ResourceID and Expires the service's.
type Channel struct {
	ID         uuid.UUID
	Token      string
	Address    string
	ResourceID string
	Expires    time.Time
}

// Revoker is a Provider that can end a grant at the service (a disconnect, an account's deletion).
type Revoker interface {
	Revoke(ctx context.Context, secret []byte) error
}

// Counter is a Provider that counts its requests, for the quota's daily log line.
type Counter interface {
	Calls() int64
}
