package unsplash

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// timeout bounds every upstream call on top of the caller's context.
	timeout = 5 * time.Second
	// perPage is the number of photos per search page (A19).
	perPage = 30
	// maxBody bounds a decoded response body (a search page is about 150 KB).
	maxBody = 4 << 20
	// maxLocation bounds a download location.
	maxLocation = 2048
	// maxID is the longest photo id or username (A23).
	maxID = 64
	// imageHost is the only host a photo's urls.raw may name (A23).
	imageHost = "images.unsplash.com"
	// defaultAPIBase is used when Config.APIBase is empty.
	defaultAPIBase = "https://api.unsplash.com"
)

var (
	// ErrNotConfigured: the client has no access key.
	ErrNotConfigured = errors.New("unsplash: not configured")
	// ErrUpstream: Unsplash could not be reached or answered with an error (not the quota).
	ErrUpstream = errors.New("unsplash: upstream failed")
	// errBadLocation: a download location that is not this API's /photos/<id>/download.
	errBadLocation = errors.New("unsplash: download location refused")
)

// QuotaError means the application's hourly quota is spent; no call reaches Unsplash before
// RetryAfter has passed (the next full UTC hour).
type QuotaError struct{ RetryAfter time.Duration }

func (e *QuotaError) Error() string { return "unsplash: hourly quota exhausted" }

// Config configures a Client.
type Config struct {
	// AccessKey is the application's access key; empty = not configured.
	AccessKey string
	// APIBase is the API origin (https://api.unsplash.com in production; tests pass an
	// httptest URL). Empty means the production API.
	APIBase string
	// HTTP is the HTTP client; nil means one that never follows redirects.
	HTTP *http.Client
	// Now is the clock of the quota state; nil means time.Now.
	Now func() time.Time
}

// redacted is what fmt shows in place of an access key: whether there is one, never its value.
func redacted(key string) string {
	if key == "" {
		return "unset"
	}
	return "set"
}

// Format implements fmt.Formatter for every verb, so %v, %+v, %#v and %s never print the key.
func (c Config) Format(f fmt.State, _ rune) {
	_, _ = fmt.Fprintf(f, "unsplash.Config{AccessKey:%s APIBase:%s}", redacted(c.AccessKey), c.APIBase)
}

// MarshalJSON keeps the key out of JSON (production logs are JSON).
func (c Config) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct{ AccessKey, APIBase string }{redacted(c.AccessKey), c.APIBase})
}

// Client calls the Unsplash API. It is safe for concurrent use.
type Client struct {
	key  string
	base *url.URL // scheme and host only
	http *http.Client
	now  func() time.Time

	mu         sync.Mutex
	quotaUntil time.Time
}

// Page is one page of search results.
type Page struct {
	Photos     []Photo
	TotalPages int
}

// Photo is one search result.
type Photo struct {
	ID, Raw, Color, Alt, AuthorName, AuthorUsername, DownloadLocation string
	Width, Height                                                     int
}

// New returns a client. An empty AccessKey (or an unusable APIBase, which config refuses
// earlier) leaves it not configured: every call returns ErrNotConfigured.
func New(c Config) *Client {
	cl := &Client{key: c.AccessKey, http: c.HTTP, now: c.Now}
	if cl.http == nil {
		cl.http = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	if cl.now == nil {
		cl.now = time.Now
	}
	raw := c.APIBase
	if raw == "" {
		raw = defaultAPIBase
	}
	if u, err := url.Parse(strings.TrimSuffix(raw, "/")); err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" {
		cl.base = &url.URL{Scheme: u.Scheme, Host: u.Host}
	} else {
		cl.key = ""
	}
	return cl
}

// Format implements fmt.Formatter for every verb, so a logged *Client never prints the key.
func (c *Client) Format(f fmt.State, _ rune) {
	base := ""
	if c.base != nil {
		base = c.base.String()
	}
	_, _ = fmt.Fprintf(f, "unsplash.Client{AccessKey:%s Base:%s}", redacted(c.key), base)
}

// Configured reports whether the client has an access key.
func (c *Client) Configured() bool { return c.key != "" }

// Search returns one page (1-based) of landscape, content-filtered photos for q. Photos whose
// urls.raw is not an https://images.unsplash.com/ URL, whose id or username is not
// [A-Za-z0-9_-]{1,64}, or whose download location fails CheckDownloadLocation are dropped.
func (c *Client) Search(ctx context.Context, q string, page int) (Page, error) {
	if !c.Configured() {
		return Page{}, ErrNotConfigured
	}
	if err := c.quota(); err != nil {
		return Page{}, err
	}
	v := url.Values{
		"query":          {q},
		"page":           {strconv.Itoa(page)},
		"per_page":       {strconv.Itoa(perPage)},
		"orientation":    {"landscape"},
		"content_filter": {"high"},
	}
	var body searchJSON
	if err := c.get(ctx, c.base.String()+"/search/photos?"+v.Encode(), &body); err != nil {
		return Page{}, err
	}
	out := Page{Photos: make([]Photo, 0, len(body.Results)), TotalPages: body.TotalPages}
	for _, r := range body.Results {
		if p, ok := c.photo(r); ok {
			out.Photos = append(out.Photos, p)
		}
	}
	return out, nil
}

// photo is r as a Photo, false for one Search drops.
func (c *Client) photo(r photoJSON) (Photo, bool) {
	if !isImageURL(r.URLs.Raw) || !isID(r.ID) || !isID(r.User.Username) ||
		c.CheckDownloadLocation(r.ID, r.Links.DownloadLocation) != nil {
		return Photo{}, false
	}
	return Photo{
		ID: r.ID, Raw: r.URLs.Raw, Color: r.Color, Alt: r.AltDescription,
		AuthorName: r.User.Name, AuthorUsername: r.User.Username,
		DownloadLocation: r.Links.DownloadLocation, Width: r.Width, Height: r.Height,
	}, true
}

// ErrNoPhoto: Unsplash has no photo of that id, or one a cover cannot take.
var ErrNoPhoto = errors.New("unsplash: no such photo")

// Photo returns the photo id, checked as Search's are.
func (c *Client) Photo(ctx context.Context, id string) (Photo, error) {
	if !c.Configured() {
		return Photo{}, ErrNotConfigured
	}
	if !isID(id) {
		return Photo{}, ErrNoPhoto
	}
	if err := c.quota(); err != nil {
		return Photo{}, err
	}
	var body photoJSON
	err := c.get(ctx, c.base.String()+"/photos/"+id, &body)
	var status statusError
	if errors.As(err, &status) && status == http.StatusNotFound {
		return Photo{}, ErrNoPhoto
	}
	if err != nil {
		return Photo{}, err
	}
	p, ok := c.photo(body)
	if !ok {
		return Photo{}, ErrNoPhoto
	}
	return p, nil
}

// statusError is the status of an answer that is no success.
type statusError int

func (s statusError) Error() string { return fmt.Sprintf("status %d", int(s)) }

// Track sends the download trigger (A22): a GET of the download location, query kept, with
// the key. The location must pass the same origin and path check as CheckDownloadLocation, so
// the key is never sent anywhere but the configured API.
func (c *Client) Track(ctx context.Context, downloadLocation string) error {
	if !c.Configured() {
		return ErrNotConfigured
	}
	if _, err := c.location(downloadLocation); err != nil {
		return err
	}
	if err := c.quota(); err != nil {
		return err
	}
	return c.get(ctx, downloadLocation, nil)
}

// CheckDownloadLocation accepts loc only when it is this API's /photos/<photoID>/download
// (B7): scheme, host and port equal the configured base's, the path exactly that (no escapes,
// no traversal), no userinfo or fragment; the query is free (Unsplash's ixid).
func (c *Client) CheckDownloadLocation(photoID, loc string) error {
	id, err := c.location(loc)
	if err != nil {
		return err
	}
	if !isID(photoID) || id != photoID {
		return errBadLocation
	}
	return nil
}

// location checks loc's shape (see CheckDownloadLocation) and returns the photo id in its path.
func (c *Client) location(loc string) (string, error) {
	if c.base == nil || loc == "" || len(loc) > maxLocation || strings.Contains(loc, "#") {
		return "", errBadLocation
	}
	u, err := url.Parse(loc)
	if err != nil || u.Scheme != c.base.Scheme || u.Host != c.base.Host || u.User != nil ||
		u.Opaque != "" || u.RawPath != "" {
		return "", errBadLocation
	}
	rest, ok := strings.CutPrefix(u.Path, "/photos/")
	if !ok {
		return "", errBadLocation
	}
	id, ok := strings.CutSuffix(rest, "/download")
	if !ok || !isID(id) {
		return "", errBadLocation
	}
	return id, nil
}

// quota returns a QuotaError while the quota state is set.
func (c *Client) quota() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if now := c.now(); now.Before(c.quotaUntil) {
		return &QuotaError{RetryAfter: c.quotaUntil.Sub(now)}
	}
	return nil
}

// exhausted sets the quota state until the next full UTC hour (Unsplash's window).
func (c *Client) exhausted() error {
	now := c.now()
	until := now.UTC().Truncate(time.Hour).Add(time.Hour)
	c.mu.Lock()
	if until.After(c.quotaUntil) {
		c.quotaUntil = until
	}
	c.mu.Unlock()
	return &QuotaError{RetryAfter: until.Sub(now)}
}

// get calls rawURL with the key and decodes a 2xx JSON body into out (nil = discard). A 403 or
// 429 with X-Ratelimit-Remaining: 0 sets the quota state. Errors never carry the URL (its
// query holds the user's search or Unsplash's ixid) nor the body.
func (c *Client) get(ctx context.Context, rawURL string, out any) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return fmt.Errorf("%w: building the request", ErrUpstream)
	}
	req.Header.Set("Authorization", "Client-ID "+c.key)
	req.Header.Set("Accept-Version", "v1")
	resp, err := c.http.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return fmt.Errorf("%w: %v", ErrUpstream, err)
	}
	defer func() {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxBody))
		_ = resp.Body.Close()
	}()
	switch {
	case (resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests) &&
		resp.Header.Get("X-Ratelimit-Remaining") == "0":
		return c.exhausted()
	case resp.StatusCode < 200 || resp.StatusCode > 299:
		return fmt.Errorf("%w: %w", ErrUpstream, statusError(resp.StatusCode))
	case out == nil:
		return nil
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxBody)).Decode(out); err != nil {
		return fmt.Errorf("%w: undecodable response", ErrUpstream)
	}
	return nil
}

// searchJSON is the part of GET /search/photos this client reads.
type searchJSON struct {
	TotalPages int         `json:"total_pages"`
	Results    []photoJSON `json:"results"`
}

type photoJSON struct {
	ID             string `json:"id"`
	Width          int    `json:"width"`
	Height         int    `json:"height"`
	Color          string `json:"color"`
	AltDescription string `json:"alt_description"`
	URLs           struct {
		Raw string `json:"raw"`
	} `json:"urls"`
	Links struct {
		DownloadLocation string `json:"download_location"`
	} `json:"links"`
	User struct {
		Name     string `json:"name"`
		Username string `json:"username"`
	} `json:"user"`
}

// isImageURL: https, exactly images.unsplash.com, no userinfo or fragment, a path.
func isImageURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host == imageHost && u.User == nil && u.Opaque == "" &&
		!strings.Contains(raw, "#") && len(u.Path) > 1
}

// isID: ^[A-Za-z0-9_-]{1,64}$ (A23).
func isID(s string) bool {
	if s == "" || len(s) > maxID {
		return false
	}
	for i := 0; i < len(s); i++ {
		if !isIDByte(s[i]) {
			return false
		}
	}
	return true
}

func isIDByte(b byte) bool {
	return 'a' <= b && b <= 'z' || 'A' <= b && b <= 'Z' || '0' <= b && b <= '9' || b == '_' || b == '-'
}
