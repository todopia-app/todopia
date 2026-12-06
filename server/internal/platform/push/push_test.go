package push

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// browser is a test user agent: its P-256 key pair and auth secret, as PushSubscription.getKey gives them.
type browser struct {
	priv *ecdh.PrivateKey
	auth []byte
}

func newBrowser(t *testing.T) browser {
	t.Helper()
	priv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	auth := make([]byte, 16)
	if _, err := rand.Read(auth); err != nil {
		t.Fatal(err)
	}
	return browser{priv: priv, auth: auth}
}

func (b browser) target(endpoint string) Target {
	return Target{Endpoint: endpoint, P256dh: b.priv.PublicKey().Bytes(), Auth: b.auth}
}

// decrypt opens an aes128gcm body (RFC 8188) encrypted for this browser (RFC 8291), written out here
// independently of webpush-go.
func (b browser) decrypt(t *testing.T, body []byte) []byte {
	t.Helper()
	if len(body) < 21 {
		t.Fatalf("body of %d bytes is shorter than the header", len(body))
	}
	salt := body[:16]
	rs := binary.BigEndian.Uint32(body[16:20])
	idLen := int(body[20])
	if len(body) < 21+idLen {
		t.Fatalf("body of %d bytes is shorter than its key id (%d)", len(body), idLen)
	}
	asPublic := body[21 : 21+idLen]
	ciphertext := body[21+idLen:]
	if uint32(len(body)) > rs+uint32(21+idLen) || len(ciphertext) > int(rs) {
		t.Fatalf("more than one record: rs=%d ciphertext=%d", rs, len(ciphertext))
	}

	asKey, err := ecdh.P256().NewPublicKey(asPublic)
	if err != nil {
		t.Fatalf("key id is not a P-256 point: %v", err)
	}
	ecdhSecret, err := b.priv.ECDH(asKey)
	if err != nil {
		t.Fatal(err)
	}
	keyInfo := append(append([]byte("WebPush: info\x00"), b.priv.PublicKey().Bytes()...), asPublic...)
	ikm, err := hkdf.Key(sha256.New, ecdhSecret, b.auth, string(keyInfo), 32)
	if err != nil {
		t.Fatal(err)
	}
	cek, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		t.Fatal(err)
	}
	nonce, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		t.Fatal(err)
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	// The last record ends with the delimiter 0x02 followed by zero padding.
	end := bytes.LastIndexFunc(plain, func(r rune) bool { return r != 0 })
	if end < 0 || plain[end] != 0x02 {
		t.Fatalf("no last-record delimiter in %d plaintext bytes", len(plain))
	}
	return plain[:end]
}

// vapidKeys returns a fresh VAPID pair and its decoded public key.
func vapidKeys(t *testing.T) (VAPID, *ecdsa.PublicKey) {
	t.Helper()
	pub, priv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := base64.RawURLEncoding.DecodeString(pub)
	if err != nil {
		t.Fatal(err)
	}
	key, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), raw)
	if err != nil {
		t.Fatal(err)
	}
	return VAPID{Public: pub, Private: priv, Subject: "mailto:ops@example.com"}, key
}

// request is what the fake push service saw.
type request struct {
	method string
	path   string
	header http.Header
	body   []byte
}

// pushService is an httptest push service answering every request with status.
func pushService(t *testing.T, status int) (*httptest.Server, func() []request) {
	t.Helper()
	var mu sync.Mutex
	var got []request
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		got = append(got, request{r.Method, r.URL.Path, r.Header.Clone(), body})
		mu.Unlock()
		w.WriteHeader(status)
		_, _ = io.WriteString(w, "a body the sender discards")
	}))
	t.Cleanup(srv.Close)
	return srv, func() []request {
		mu.Lock()
		defer mu.Unlock()
		return append([]request(nil), got...)
	}
}

// claims checks the VAPID Authorization header (RFC 8292, the "vapid" scheme) against pub and returns
// the JWT's claims.
func claims(t *testing.T, header string, v VAPID, pub *ecdsa.PublicKey) map[string]any {
	t.Helper()
	rest, ok := strings.CutPrefix(header, "vapid t=")
	if !ok {
		t.Fatalf("Authorization = %q, want the vapid scheme", header)
	}
	jwt, k, ok := strings.Cut(rest, ", k=")
	if !ok {
		t.Fatalf("Authorization = %q, want t=…, k=…", header)
	}
	if k != v.Public {
		t.Fatalf("k = %q, want the VAPID public key %q", k, v.Public)
	}
	parts := strings.Split(jwt, ".")
	if len(parts) != 3 {
		t.Fatalf("JWT has %d parts", len(parts))
	}
	var head map[string]any
	decodePart(t, parts[0], &head)
	if head["alg"] != "ES256" {
		t.Fatalf("JWT header = %v, want ES256", head)
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) != 64 {
		t.Fatalf("JWT signature: %d bytes, %v", len(sig), err)
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	r, s := new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])
	if !ecdsa.Verify(pub, digest[:], r, s) {
		t.Fatal("the JWT is not signed by the VAPID key")
	}
	var c map[string]any
	decodePart(t, parts[1], &c)
	return c
}

func decodePart(t *testing.T, part string, v any) {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, v); err != nil {
		t.Fatal(err)
	}
}

func TestSendDeliversAnEncryptedSignedRequest(t *testing.T) {
	for _, subject := range []string{"mailto:ops@example.com", "https://todopia.app/contact"} {
		t.Run(subject, func(t *testing.T) {
			srv, got := pushService(t, http.StatusCreated)
			v, pub := vapidKeys(t)
			v.Subject = subject
			b := newBrowser(t)
			payload := []byte(`{"v":1,"task":"0193","title":"Stand-up · 10:00 ✓"}`)
			opts := Options{TTL: time.Hour, Urgency: "high", Topic: "abcdefghijklmnopqrstuvwxyz012345"}

			start := time.Now()
			if err := NewWebPush(v, nil).Send(context.Background(), b.target(srv.URL+"/fcm/send/xyz"), payload, opts); err != nil {
				t.Fatalf("Send = %v", err)
			}

			reqs := got()
			if len(reqs) != 1 {
				t.Fatalf("%d requests, want 1", len(reqs))
			}
			r := reqs[0]
			if r.method != http.MethodPost || r.path != "/fcm/send/xyz" {
				t.Fatalf("request = %s %s", r.method, r.path)
			}
			for name, want := range map[string]string{
				"TTL":              "3600",
				"Urgency":          "high",
				"Topic":            opts.Topic,
				"Content-Encoding": "aes128gcm",
			} {
				if h := r.header.Get(name); h != want {
					t.Errorf("%s = %q, want %q", name, h, want)
				}
			}
			c := claims(t, r.header.Get("Authorization"), v, pub)
			if c["aud"] != srv.URL {
				t.Errorf("aud = %v, want the endpoint's origin %q", c["aud"], srv.URL)
			}
			if c["sub"] != subject {
				t.Errorf("sub = %v, want %q", c["sub"], subject)
			}
			exp, _ := c["exp"].(float64)
			if at := time.Unix(int64(exp), 0); at.Before(start) || at.After(start.Add(24*time.Hour)) {
				t.Errorf("exp = %v, want within 24 h (RFC 8292)", at)
			}
			if plain := b.decrypt(t, r.body); !bytes.Equal(plain, payload) {
				t.Fatalf("decrypted payload = %q, want %q", plain, payload)
			}
		})
	}
}

func TestSendTTLInWholeSeconds(t *testing.T) {
	srv, got := pushService(t, http.StatusCreated)
	v, _ := vapidKeys(t)
	if err := NewWebPush(v, nil).Send(context.Background(), newBrowser(t).target(srv.URL), []byte(`{}`), Options{TTL: 61900 * time.Millisecond, Urgency: "high"}); err != nil {
		t.Fatal(err)
	}
	if h := got()[0].header; h.Get("TTL") != "61" || h.Get("Topic") != "" {
		t.Fatalf("TTL = %q, Topic = %q; want 61 and none", h.Get("TTL"), h.Get("Topic"))
	}
}

func TestSendStatus(t *testing.T) {
	v, _ := vapidKeys(t)
	b := newBrowser(t)
	for _, tc := range []struct {
		status int
		gone   bool
		code   int // a *StatusError with this code; 0 = nil (when not gone)
	}{
		{status: 201},
		{status: 200},
		{status: 404, gone: true},
		{status: 410, gone: true},
		{status: 400, gone: true},
		{status: 403, gone: true},
		{status: 429, code: 429},
		{status: 500, code: 500},
		{status: 413, code: 413},
	} {
		t.Run(http.StatusText(tc.status), func(t *testing.T) {
			srv, _ := pushService(t, tc.status)
			err := NewWebPush(v, nil).Send(context.Background(), b.target(srv.URL), []byte(`{}`), Options{TTL: time.Minute, Urgency: "high"})
			var se *StatusError
			switch {
			case tc.gone:
				if !errors.Is(err, ErrGone) {
					t.Fatalf("Send = %v, want ErrGone", err)
				}
			case tc.code != 0:
				if !errors.As(err, &se) || se.Code != tc.code {
					t.Fatalf("Send = %v, want *StatusError{%d}", err, tc.code)
				}
				if errors.Is(err, ErrGone) {
					t.Fatalf("Send = %v is ErrGone", err)
				}
			default:
				if err != nil {
					t.Fatalf("Send = %v, want nil", err)
				}
			}
		})
	}
}

// A redirect is never followed: the server POSTs only to the allow-listed endpoint a browser gave.
func TestSendDoesNotFollowRedirects(t *testing.T) {
	inner, got := pushService(t, http.StatusCreated)
	outer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, inner.URL, http.StatusTemporaryRedirect)
	}))
	defer outer.Close()
	v, _ := vapidKeys(t)
	err := NewWebPush(v, nil).Send(context.Background(), newBrowser(t).target(outer.URL), []byte(`{}`), Options{TTL: time.Minute})
	var se *StatusError
	if !errors.As(err, &se) || se.Code != http.StatusTemporaryRedirect {
		t.Fatalf("Send = %v, want *StatusError{307}", err)
	}
	if n := len(got()); n != 0 {
		t.Fatalf("the redirect target got %d requests", n)
	}
}

func TestSendCancelledMidSend(t *testing.T) {
	entered := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// The body read first: only then does the server watch the connection and cancel r's context.
		_, _ = io.ReadAll(r.Body)
		close(entered)
		<-r.Context().Done()
	}))
	defer srv.Close()
	v, _ := vapidKeys(t)
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		<-entered
		cancel()
	}()
	err := NewWebPush(v, nil).Send(ctx, newBrowser(t).target(srv.URL+"/secret-token"), []byte(`{}`), Options{TTL: time.Minute})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Send = %v, want context.Canceled", err)
	}
	// The endpoint is a capability URL: an error never carries it into a log.
	if strings.Contains(err.Error(), "secret-token") {
		t.Fatalf("error %q names the endpoint", err)
	}
}

func TestSendPayloadLimit(t *testing.T) {
	srv, got := pushService(t, http.StatusCreated)
	v, _ := vapidKeys(t)
	b := newBrowser(t)
	w := NewWebPush(v, nil)
	largest := bytes.Repeat([]byte("x"), MaxPayload)
	if err := w.Send(context.Background(), b.target(srv.URL), largest, Options{TTL: time.Minute}); err != nil {
		t.Fatalf("a %d-byte payload: %v", MaxPayload, err)
	}
	if plain := b.decrypt(t, got()[0].body); !bytes.Equal(plain, largest) {
		t.Fatal("the largest payload does not round-trip")
	}
	err := w.Send(context.Background(), b.target(srv.URL), append(largest, 'x'), Options{TTL: time.Minute})
	if err == nil || errors.Is(err, ErrGone) {
		t.Fatalf("a %d-byte payload: %v, want an error", MaxPayload+1, err)
	}
	if n := len(got()); n != 1 {
		t.Fatalf("%d requests, want the oversized payload never sent", n)
	}
}

func TestGenerateVAPIDKeys(t *testing.T) {
	pub, priv, err := GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	rawPub, err := base64.RawURLEncoding.DecodeString(pub)
	if err != nil || len(rawPub) != 65 || rawPub[0] != 0x04 {
		t.Fatalf("public key %q: %d bytes, %v; want a 65-byte uncompressed point", pub, len(rawPub), err)
	}
	rawPriv, err := base64.RawURLEncoding.DecodeString(priv)
	if err != nil || len(rawPriv) != 32 {
		t.Fatalf("private key: %d bytes, %v; want 32", len(rawPriv), err)
	}
	key, err := ecdh.P256().NewPrivateKey(rawPriv)
	if err != nil || !bytes.Equal(key.PublicKey().Bytes(), rawPub) {
		t.Fatalf("the private key does not match the public key (%v)", err)
	}
	if pub2, _, _ := GenerateVAPIDKeys(); pub2 == pub {
		t.Fatal("two calls returned the same key")
	}
}

func TestNewWebPushClient(t *testing.T) {
	v, _ := vapidKeys(t)
	if c := NewWebPush(v, nil).client; c.Timeout != 10*time.Second {
		t.Fatalf("default client timeout = %v, want 10 s", c.Timeout)
	}
	own := &http.Client{}
	if c := NewWebPush(v, own).client; c != own {
		t.Fatal("a given client is not used")
	}
}

func TestStatusError(t *testing.T) {
	if got := (&StatusError{Code: 429}).Error(); got != "push: status 429" {
		t.Fatalf("Error() = %q", got)
	}
}

// A request every push service refuses with 400 would read as ErrGone and delete every subscription
// (A19), so Send refuses those options locally, before any request.
func TestSendRefusesBadOptionsLocally(t *testing.T) {
	srv, got := pushService(t, http.StatusCreated)
	v, _ := vapidKeys(t)
	w := NewWebPush(v, nil)
	b := newBrowser(t)
	for name, o := range map[string]Options{
		"negative TTL":         {TTL: -time.Second, Urgency: "high"},
		"33-character Topic":   {TTL: time.Minute, Topic: strings.Repeat("a", 33)},
		"Topic outside base64": {TTL: time.Minute, Topic: "abc+/="},
		"Topic with a space":   {TTL: time.Minute, Topic: "a b"},
	} {
		t.Run(name, func(t *testing.T) {
			err := w.Send(context.Background(), b.target(srv.URL), []byte(`{}`), o)
			if err == nil || errors.Is(err, ErrGone) {
				t.Fatalf("Send = %v, want a local error", err)
			}
		})
	}
	if n := len(got()); n != 0 {
		t.Fatalf("%d requests, want none", n)
	}
	// The edges are accepted: TTL 0 and a Topic of exactly 32 base64url characters.
	if err := w.Send(context.Background(), b.target(srv.URL), []byte(`{}`), Options{Topic: "AZaz09-_" + strings.Repeat("x", 24)}); err != nil {
		t.Fatalf("TTL 0 with a 32-character Topic: %v", err)
	}
}

// One payload slice with spare capacity sent to two browsers at once: the library must not write its
// padding into the caller's slice (run with -race).
func TestSendSharedPayloadConcurrently(t *testing.T) {
	srv, got := pushService(t, http.StatusCreated)
	v, _ := vapidKeys(t)
	w := NewWebPush(v, nil)
	payload := make([]byte, 0, 4096)
	payload = append(payload, `{"v":1,"title":"shared"}`...)
	browsers := []browser{newBrowser(t), newBrowser(t)}
	var wg sync.WaitGroup
	for i := range browsers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := w.Send(context.Background(), browsers[i].target(fmt.Sprintf("%s/%d", srv.URL, i)), payload, Options{TTL: time.Minute}); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	for _, r := range got() {
		i := 0
		if r.path == "/1" {
			i = 1
		}
		if plain := browsers[i].decrypt(t, r.body); string(plain) != `{"v":1,"title":"shared"}` {
			t.Fatalf("browser %d got %q", i, plain)
		}
	}
	if string(payload) != `{"v":1,"title":"shared"}` || len(got()) != 2 {
		t.Fatalf("payload became %q after %d sends", payload, len(got()))
	}
}
