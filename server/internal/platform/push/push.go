package push

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

// VAPID is the application server's identity: a P-256 key pair (base64url without padding, the
// public key a 65-byte uncompressed point, the private key 32 bytes) and the contact subject
// ("mailto:…" or "https:…").
type VAPID struct{ Public, Private, Subject string }

// Target is one browser's push subscription: its endpoint and the keys PushSubscription.getKey gives
// (p256dh a 65-byte P-256 point, auth a 16-byte secret).
type Target struct {
	Endpoint     string
	P256dh, Auth []byte
}

// Options are the push message's headers.
type Options struct {
	TTL     time.Duration // sent in whole seconds; negative is refused
	Urgency string        // "high"; an unknown value is not sent
	Topic   string        // ≤ 32 base64url characters, else refused; "" is not sent
}

// ErrGone means the subscription is unusable and should be deleted: 404 and 410 (expired or
// unsubscribed), and 400 / 403, which push services return when the VAPID key does not match the
// subscription's applicationServerKey (spec A19).
var ErrGone = errors.New("push: subscription gone")

// StatusError is any other non-2xx answer of the push service.
type StatusError struct{ Code int }

func (e *StatusError) Error() string { return "push: status " + strconv.Itoa(e.Code) }

// Sender sends one push message to one browser.
type Sender interface {
	Send(ctx context.Context, t Target, payload []byte, o Options) error
}

// MaxPayload is the largest payload WebPush sends: webpush-go pads every message into one 4096-byte
// aes128gcm record, of which the header (86 bytes), the padding delimiter (1) and the AEAD tag (16)
// take 103.
const MaxPayload = 3993

// sendTimeout bounds one send of the default client.
const sendTimeout = 10 * time.Second

// WebPush sends encrypted, VAPID-signed push messages over HTTP.
type WebPush struct {
	v          VAPID
	subscriber string // the JWT's sub as webpush-go takes it
	client     *http.Client
}

var (
	_ Sender = (*WebPush)(nil)
	_ Sender = (*Capture)(nil)
)

// NewWebPush returns a sender with the VAPID identity v. A nil c means a client with a 10 s timeout
// that never follows a redirect (the server POSTs only to the allow-listed endpoint a browser gave);
// a given client is used as is.
func NewWebPush(v VAPID, c *http.Client) *WebPush {
	if c == nil {
		c = &http.Client{
			Timeout:       sendTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}
	}
	// webpush-go prefixes "mailto:" to any subscriber that does not start with "https:".
	sub := strings.TrimPrefix(v.Subject, "mailto:")
	return &WebPush{v: v, subscriber: sub, client: c}
}

// Send encrypts payload for t and POSTs it to t's endpoint: nil on a 2xx answer, ErrGone for a
// subscription to delete, a *StatusError for any other status, otherwise the transport's error (the
// context's own error when it is cancelled). A payload, TTL or Topic a push service would refuse is
// an error before any request. An error never carries the endpoint, a capability URL.
func (w *WebPush) Send(ctx context.Context, t Target, payload []byte, o Options) error {
	if err := check(payload, o); err != nil {
		return err
	}
	resp, err := webpush.SendNotificationWithContext(ctx, payload, &webpush.Subscription{
		Endpoint: t.Endpoint,
		Keys: webpush.Keys{
			P256dh: base64.StdEncoding.EncodeToString(t.P256dh),
			Auth:   base64.StdEncoding.EncodeToString(t.Auth),
		},
	}, &webpush.Options{
		HTTPClient:      w.client,
		Subscriber:      w.subscriber,
		Topic:           o.Topic,
		TTL:             int(o.TTL / time.Second),
		Urgency:         webpush.Urgency(o.Urgency),
		VAPIDPublicKey:  w.v.Public,
		VAPIDPrivateKey: w.v.Private,
	})
	if err != nil {
		if ue, ok := errors.AsType[*url.Error](err); ok {
			return fmt.Errorf("push: %s: %w", ue.Op, ue.Err)
		}
		return fmt.Errorf("push: %w", err)
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4<<10))
	_ = resp.Body.Close()
	switch c := resp.StatusCode; {
	case c >= 200 && c < 300:
		return nil
	case c == http.StatusNotFound, c == http.StatusGone, c == http.StatusBadRequest, c == http.StatusForbidden:
		return ErrGone
	default:
		return &StatusError{Code: c}
	}
}

// check refuses locally what a push service would refuse with 400, which reads as ErrGone and would
// delete the subscription (A19): a payload over MaxPayload, a negative TTL, a Topic that is not at
// most 32 base64url characters (RFC 8030 §5.4).
func check(payload []byte, o Options) error {
	if len(payload) > MaxPayload {
		return fmt.Errorf("push: a payload of %d bytes is over %d", len(payload), MaxPayload)
	}
	if o.TTL < 0 {
		return fmt.Errorf("push: a negative TTL (%v)", o.TTL)
	}
	if len(o.Topic) > 32 || strings.IndexFunc(o.Topic, func(r rune) bool {
		return (r < 'A' || r > 'Z') && (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' && r != '_'
	}) >= 0 {
		return fmt.Errorf("push: the Topic %q is not at most 32 base64url characters", o.Topic)
	}
	return nil
}

// GenerateVAPIDKeys returns a fresh VAPID key pair, base64url without padding: a 65-byte uncompressed
// P-256 public key and its 32-byte private key.
func GenerateVAPIDKeys() (public, private string, err error) {
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", "", fmt.Errorf("push: generate VAPID keys: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(k.PublicKey().Bytes()), base64.RawURLEncoding.EncodeToString(k.Bytes()), nil
}
