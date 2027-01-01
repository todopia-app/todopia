package lifephotos

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	_ "image/gif" // the formats whose size Links reads
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/platform/safehttp"
)

const (
	// maxURL is the longest address a fetch takes.
	maxURL = 4096
	// fetchTimeout bounds a whole fetch: the name, the redirects and the body.
	fetchTimeout   = 10 * time.Second
	fetchRedirects = 4
	userAgent      = "todopia-pictures/1 (+https://todopia.app)"
	// tooSmall is the side under which a picture is a placeholder (a catalogue's empty pixel), not a cover.
	tooSmall = 24
)

var (
	// ErrAddress means that a link is no address a picture can be fetched from.
	ErrAddress = errors.New("lifephotos: no http address")
	// ErrNotReached means that nothing came: a refusal, a timeout, an address inside our network. One error, so that no
	// answer tells anything about the network.
	ErrNotReached = errors.New("lifephotos: not reached")
	// ErrTooLarge means more bytes than asked for.
	ErrTooLarge = errors.New("lifephotos: too large")
	// ErrNotPicture means that what came is none of the types of Sniff, or a placeholder.
	ErrNotPicture = errors.New("lifephotos: not a picture")
)

// FetchClient is the guarded client pictures are fetched with: public addresses only, checked at every dial, a few
// redirects, each to https.
func FetchClient() *http.Client {
	return safehttp.Client(safehttp.Options{Timeout: fetchTimeout, Redirects: fetchRedirects})
}

// Fetch reads the picture behind a link with client (FetchClient but in tests), at most limit bytes, and tells its type
// from them. The address is the person's business: no error names it.
func Fetch(ctx context.Context, client *http.Client, address string, limit int64) (b []byte, mime string, err error) {
	u, err := url.Parse(address)
	if err != nil || len(address) > maxURL || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil {
		return nil, "", ErrAddress
	}
	u.Fragment, u.RawFragment = "", ""
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, "", ErrNotReached
	}
	req.Header.Set("Accept", "image/webp,image/jpeg,image/png,image/avif,image/gif")
	req.Header.Set("User-Agent", userAgent)
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", ErrNotReached
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("%w: status %d", ErrNotReached, resp.StatusCode)
	}
	b, err = io.ReadAll(io.LimitReader(resp.Body, limit+1))
	switch {
	case err != nil:
		return nil, "", ErrNotReached
	case int64(len(b)) > limit:
		return nil, "", ErrTooLarge
	}
	if mime = Sniff(b); mime == "" {
		return nil, "", ErrNotPicture
	}
	return b, mime, nil
}

// Putter stores an object (platform/blob's Store).
type Putter interface {
	Put(ctx context.Context, key, mime string, body []byte) error
}

// Links keeps the picture behind a link as a photo of a workspace, for what has no device to make it smaller and send
// it: an assistant's tools.
type Links struct {
	Photos *Photos
	Store  Putter
	Client *http.Client // FetchClient when nil
}

// Add fetches the picture, stores it under a new id and answers it with the picture's width divided by its height, 0
// when that is not known. Besides the errors of Fetch: ErrQuota. A record has to name the id, or GC takes it in 30 days.
func (l Links) Add(ctx context.Context, user, ws uuid.UUID, address string) (id uuid.UUID, ratio float64, err error) {
	client := l.Client
	if client == nil {
		client = FetchClient()
	}
	b, mime, err := Fetch(ctx, client, address, MaxSize)
	if err != nil {
		return uuid.Nil, 0, err
	}
	if c, _, err := image.DecodeConfig(bytes.NewReader(b)); err == nil {
		if c.Width < tooSmall || c.Height < tooSmall {
			return uuid.Nil, 0, ErrNotPicture
		}
		ratio = float64(c.Width) / float64(c.Height)
	}
	if id, err = uuid.NewV7(); err != nil {
		return uuid.Nil, 0, fmt.Errorf("photo id: %w", err)
	}
	if err := l.Photos.Reserve(ctx, user, Photo{ID: id, WorkspaceID: ws, Mime: mime, Size: int64(len(b))}); err != nil {
		return uuid.Nil, 0, err
	}
	if err := l.Store.Put(ctx, Key(ws, id), mime, b); err != nil {
		return uuid.Nil, 0, fmt.Errorf("put photo: %w", err)
	}
	return id, ratio, nil
}
