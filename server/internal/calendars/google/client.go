package google

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
)

// The Google client (spec 2026-11-27 §6.3, §6.4): token refresh, the calendar list and events with
// sync tokens and paging, push channels, revocation. Thin over the pure reader: it does HTTP and
// classifies errors; nothing of a token or an event reaches an error message.

// Errors of the client. Every other failure wraps ErrUnavailable.
var (
	// ErrInvalidGrant: the refresh token is revoked or expired; the person reconnects.
	ErrInvalidGrant = errors.New("google: the grant is no longer valid")
	// ErrUnauthorized: the access token was refused (401).
	ErrUnauthorized = errors.New("google: unauthorized")
	// ErrSyncTokenGone: the sync token expired (410); fetch everything again.
	ErrSyncTokenGone = errors.New("google: sync token gone")
	// ErrRateLimited: Google's rate limit (403 rateLimitExceeded and the like, or 429); back off.
	ErrRateLimited = errors.New("google: rate limited")
	// ErrNotFound: the calendar is gone or no longer readable (404, or another 403).
	ErrNotFound = errors.New("google: not found")
	// ErrUnavailable: Google is down, slow or unreachable (5xx, a timeout, a network error).
	ErrUnavailable = errors.New("google: unavailable")
)

const (
	// DefaultAPIBase, DefaultTokenURL, DefaultRevokeURL and DefaultAuthURL are Google's own.
	DefaultAPIBase   = "https://www.googleapis.com"
	DefaultTokenURL  = "https://oauth2.googleapis.com/token"
	DefaultRevokeURL = "https://oauth2.googleapis.com/revoke"
	DefaultAuthURL   = "https://accounts.google.com/o/oauth2/v2/auth"
	// ScopeCalendar is the read-only calendar scope (sensitive, not restricted: spec §9).
	ScopeCalendar = "https://www.googleapis.com/auth/calendar.readonly"

	maxBody      = 32 << 20
	eventsPage   = 2500
	listPage     = 250
	channelTTL   = 7 * 24 * time.Hour
	calendarPath = "/calendar/v3"
)

// Client talks to Google. Its zero Calls counter is ready; use it by pointer.
type Client struct {
	HTTP                   *http.Client
	APIBase                string
	TokenURL, RevokeURL    string
	ClientID, ClientSecret string
	calls                  atomic.Int64
}

// Calls counts the requests sent to Google (the API and the token endpoint), for the quota's daily
// log line (spec §7.1).
func (c *Client) Calls() int64 { return c.calls.Load() }

// Channel is a push channel (events.watch / calendarList.watch).
type Channel struct {
	ID         uuid.UUID
	Token      string
	Address    string
	ResourceID string
	Expires    time.Time
}

// do sends req and reads the answer: its status and body (closed).
func (c *Client) do(req *http.Request) (int, []byte, error) {
	c.calls.Add(1)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return 0, nil, fmt.Errorf("%w: %s %s: transport", ErrUnavailable, req.Method, endpointOf(req.URL.Path))
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if err != nil {
		return 0, nil, fmt.Errorf("%w: %s %s: reading the answer", ErrUnavailable, req.Method, endpointOf(req.URL.Path))
	}
	return resp.StatusCode, body, nil
}

// endpointOf names a request in an error by its path's last segment (events, watch, calendarList, stop, token,
// revoke), never the path itself: a calendar's id in it is a person's email address.
func endpointOf(path string) string {
	return path[strings.LastIndexByte(path, '/')+1:]
}

// apiError classifies a Calendar API answer that is not 2xx.
func apiError(status int, body []byte) error {
	var e struct {
		Error struct {
			Errors []struct {
				Reason string `json:"reason"`
			} `json:"errors"`
		} `json:"error"`
	}
	_ = json.Unmarshal(body, &e)
	reason := ""
	if len(e.Error.Errors) > 0 {
		reason = e.Error.Errors[0].Reason
	}
	switch s := status; {
	case s == http.StatusUnauthorized:
		return ErrUnauthorized
	case s == http.StatusGone:
		return ErrSyncTokenGone
	case s == http.StatusTooManyRequests,
		s == http.StatusForbidden && (reason == "rateLimitExceeded" || reason == "userRateLimitExceeded" || reason == "quotaExceeded"):
		return ErrRateLimited
	case s == http.StatusNotFound, s == http.StatusForbidden:
		return ErrNotFound
	default:
		return fmt.Errorf("%w: status %d", ErrUnavailable, s)
	}
}

// Token trades a refresh token for an access token and its lifetime.
func (c *Client) Token(ctx context.Context, refresh string) (string, time.Duration, error) {
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refresh},
		"client_id": {c.ClientID}, "client_secret": {c.ClientSecret}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	status, body, err := c.do(req)
	if err != nil {
		return "", 0, err
	}
	var t struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
		Error       string `json:"error"`
	}
	_ = json.Unmarshal(body, &t)
	switch {
	case t.Error == "invalid_grant":
		return "", 0, ErrInvalidGrant
	case status != http.StatusOK || t.AccessToken == "":
		return "", 0, fmt.Errorf("%w: token status %d", ErrUnavailable, status)
	}
	return t.AccessToken, time.Duration(t.ExpiresIn) * time.Second, nil
}

func (c *Client) get(ctx context.Context, access, path string, q url.Values) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.APIBase+calendarPath+path+"?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+access)
	status, body, err := c.do(req)
	if err != nil {
		return nil, err
	}
	if status != http.StatusOK {
		return nil, apiError(status, body)
	}
	return body, nil
}

// CalendarList fetches the whole calendar list (every page): incrementally from syncToken, or all
// of it when syncToken is "".
func (c *Client) CalendarList(ctx context.Context, access, syncToken string) (CalendarListPage, error) {
	var all CalendarListPage
	page := ""
	for {
		q := url.Values{"maxResults": {strconv.Itoa(listPage)}, "showDeleted": {"true"}, "showHidden": {"true"}}
		switch {
		case page != "":
			q.Set("pageToken", page)
		case syncToken != "":
			q.Set("syncToken", syncToken)
		}
		body, err := c.get(ctx, access, "/users/me/calendarList", q)
		if err != nil {
			return CalendarListPage{}, err
		}
		p, err := ParseCalendarList(body)
		if err != nil {
			return CalendarListPage{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
		}
		all.Items, all.Removed = append(all.Items, p.Items...), append(all.Removed, p.Removed...)
		if p.NextPageToken == "" {
			all.NextSyncToken = p.NextSyncToken
			return all, nil
		}
		page = p.NextPageToken
	}
}

// Events fetches a calendar's events (every page; masters, exceptions and cancellations):
// incrementally from syncToken, or all of them when syncToken is "". zone and busyOnly are the
// reader's (ParseEvents).
func (c *Client) Events(ctx context.Context, access, calendarID, zone string, busyOnly bool, syncToken string) (EventsPage, error) {
	var all EventsPage
	page := ""
	for {
		q := url.Values{"maxResults": {strconv.Itoa(eventsPage)}, "showDeleted": {"true"}, "singleEvents": {"false"}}
		switch {
		case page != "":
			q.Set("pageToken", page)
		case syncToken != "":
			q.Set("syncToken", syncToken)
		}
		body, err := c.get(ctx, access, "/calendars/"+url.PathEscape(calendarID)+"/events", q)
		if err != nil {
			return EventsPage{}, err
		}
		p, err := ParseEvents(body, zone, busyOnly)
		if err != nil {
			return EventsPage{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
		}
		if all.TimeZone == "" {
			all.TimeZone = p.TimeZone
		}
		all.Items, all.Dropped = append(all.Items, p.Items...), all.Dropped+p.Dropped
		if p.NextPageToken == "" {
			all.NextSyncToken = p.NextSyncToken
			return all, nil
		}
		page = p.NextPageToken
	}
}

func (c *Client) post(ctx context.Context, access, path string, in any) (int, []byte, error) {
	b, err := json.Marshal(in)
	if err != nil {
		return 0, nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.APIBase+calendarPath+path, bytes.NewReader(b))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+access)
	req.Header.Set("Content-Type", "application/json")
	return c.do(req)
}

func (c *Client) watch(ctx context.Context, access, path string, ch Channel) (Channel, error) {
	status, body, err := c.post(ctx, access, path, map[string]any{"id": ch.ID.String(), "type": "web_hook",
		"address": ch.Address, "token": ch.Token, "params": map[string]string{"ttl": strconv.Itoa(int(channelTTL / time.Second))}})
	if err != nil {
		return Channel{}, err
	}
	if status != http.StatusOK {
		return Channel{}, apiError(status, body)
	}
	var out struct {
		ResourceID string `json:"resourceId"`
		Expiration string `json:"expiration"`
	}
	if err := json.Unmarshal(body, &out); err != nil || out.ResourceID == "" {
		return Channel{}, fmt.Errorf("%w: a watch answer without a resource", ErrUnavailable)
	}
	ch.ResourceID = out.ResourceID
	if ms, err := strconv.ParseInt(out.Expiration, 10, 64); err == nil {
		ch.Expires = time.UnixMilli(ms)
	} else {
		ch.Expires = time.Now().Add(channelTTL)
	}
	return ch, nil
}

// Watch makes a push channel for a calendar's events (Google calls ch.Address on every change).
func (c *Client) Watch(ctx context.Context, access, calendarID string, ch Channel) (Channel, error) {
	return c.watch(ctx, access, "/calendars/"+url.PathEscape(calendarID)+"/events/watch", ch)
}

// WatchList makes a push channel for the account's calendar list.
func (c *Client) WatchList(ctx context.Context, access string, ch Channel) (Channel, error) {
	return c.watch(ctx, access, "/users/me/calendarList/watch", ch)
}

// Stop stops a push channel; a channel Google no longer knows is stopped already.
func (c *Client) Stop(ctx context.Context, access string, ch Channel) error {
	status, body, err := c.post(ctx, access, "/channels/stop", map[string]string{"id": ch.ID.String(), "resourceId": ch.ResourceID})
	if err != nil {
		return err
	}
	if status/100 == 2 || status == http.StatusNotFound {
		return nil
	}
	return apiError(status, body)
}

// Revoke revokes a refresh token at Google (a disconnect, an account deletion); a token Google no
// longer knows (invalid_token) is revoked already.
func (c *Client) Revoke(ctx context.Context, refresh string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.RevokeURL, strings.NewReader(url.Values{"token": {refresh}}.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	status, body, err := c.do(req)
	if err != nil {
		return err
	}
	if status == http.StatusOK || bytes.Contains(body, []byte("invalid_token")) {
		return nil
	}
	return fmt.Errorf("%w: revoke status %d", ErrUnavailable, status)
}
