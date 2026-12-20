package google

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/provider"
)

// Provider is Google Calendar behind calendars/provider: the stored secret is a refresh token. It keeps
// the access tokens in memory until a minute before they expire (never stored), retries once with a fresh
// one after a 401, and reads a calendar whole when its sync token is gone (410). Use it by pointer;
// Client and Now are required.
type Provider struct {
	Client *Client
	Now    func() time.Time
	tokens sync.Map // account id → accessToken
}

type accessToken struct {
	token   string
	expires time.Time
}

var (
	_ provider.Provider = (*Provider)(nil)
	_ provider.Revoker  = (*Provider)(nil)
	_ provider.Counter  = (*Provider)(nil)
	_ provider.Lister   = (*session)(nil)
	_ provider.Watcher  = (*session)(nil)
)

// Open is a session of account with its refresh token.
func (p *Provider) Open(account uuid.UUID, secret []byte) provider.Session {
	return &session{p: p, account: account, refresh: string(secret)}
}

// Revoke revokes a refresh token at Google.
func (p *Provider) Revoke(ctx context.Context, secret []byte) error {
	return p.Client.Revoke(ctx, string(secret))
}

// Calls counts the requests sent to Google.
func (p *Provider) Calls() int64 { return p.Client.Calls() }

type session struct {
	p       *Provider
	account uuid.UUID
	refresh string
}

// access is the account's access token, refreshed when it is about to expire.
func (s *session) access(ctx context.Context) (string, error) {
	if v, ok := s.p.tokens.Load(s.account); ok {
		if t := v.(accessToken); s.p.Now().Add(time.Minute).Before(t.expires) {
			return t.token, nil
		}
	}
	tok, life, err := s.p.Client.Token(ctx, s.refresh)
	if err != nil {
		if errors.Is(err, ErrInvalidGrant) {
			s.p.tokens.Delete(s.account)
		}
		return "", err
	}
	s.p.tokens.Store(s.account, accessToken{token: tok, expires: s.p.Now().Add(life)})
	return tok, nil
}

// with runs call with an access token, once more with a fresh one when Google refuses the first (401).
func (s *session) with(ctx context.Context, call func(access string) error) error {
	for attempt := 0; ; attempt++ {
		tok, err := s.access(ctx)
		if err != nil {
			return err
		}
		if err = call(tok); errors.Is(err, ErrUnauthorized) && attempt == 0 {
			s.p.tokens.Delete(s.account)
			continue
		}
		return err
	}
}

// Calendars is the whole calendar list (one call: lists are small, their sync token is not used).
func (s *session) Calendars(ctx context.Context) ([]model.Calendar, error) {
	var page CalendarListPage
	err := s.with(ctx, func(access string) (err error) {
		page, err = s.p.Client.CalendarList(ctx, access, "")
		return err
	})
	return page.Items, err
}

// Events reads a calendar from its sync token, or whole without one or when Google no longer knows it.
func (s *session) Events(ctx context.Context, r provider.EventsRequest) (provider.EventsPage, error) {
	cursor := r.Cursor
	for {
		var page EventsPage
		err := s.with(ctx, func(access string) (err error) {
			page, err = s.p.Client.Events(ctx, access, r.CalendarID, r.Zone, r.BusyOnly, cursor)
			return err
		})
		if errors.Is(err, ErrSyncTokenGone) && cursor != "" {
			cursor = ""
			continue
		}
		if err != nil {
			return provider.EventsPage{}, err
		}
		return provider.EventsPage{Items: page.Items, Full: cursor == "", Cursor: page.NextSyncToken}, nil
	}
}

// WebhookPath is where Google's push arrives (api/calendarapi).
func (s *session) WebhookPath() string { return "/api/calendars/google/notify" }

// WatchCalendars makes a push channel for the account's calendar list.
func (s *session) WatchCalendars(ctx context.Context, ch provider.Channel) (made provider.Channel, err error) {
	err = s.with(ctx, func(access string) (err error) {
		made, err = s.p.Client.WatchList(ctx, access, ch)
		return err
	})
	return made, err
}

// WatchEvents makes a push channel for a calendar's events.
func (s *session) WatchEvents(ctx context.Context, calendarID string, ch provider.Channel) (made provider.Channel, err error) {
	err = s.with(ctx, func(access string) (err error) {
		made, err = s.p.Client.Watch(ctx, access, calendarID, ch)
		return err
	})
	return made, err
}

// Stop stops a push channel.
func (s *session) Stop(ctx context.Context, ch provider.Channel) error {
	return s.with(ctx, func(access string) error { return s.p.Client.Stop(ctx, access, ch) })
}
