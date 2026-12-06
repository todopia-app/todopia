package mail

import (
	"bufio"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"errors"
	"io"
	"math/big"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	netmail "net/mail"
	"strings"
	"sync"
	"testing"
	"time"
)

// received is one message as the fake server saw it.
type received struct {
	from, data string
	rcpt       []string
	user, pass string
	viaTLS     bool
}

// fakeSMTP is an in-process SMTP server speaking just enough of RFC 5321: EHLO, STARTTLS, AUTH PLAIN,
// MAIL, RCPT, DATA, QUIT.
type fakeSMTP struct {
	ln       net.Listener
	tlsConf  *tls.Config
	implicit bool   // TLS from the first byte
	starttls bool   // offer STARTTLS
	rcptErr  string // when set, RCPT answers it instead of 250
	silent   bool   // never greet (a hung server)

	mu   sync.Mutex
	msgs []received
}

func selfSigned(t *testing.T) (*tls.Config, *x509.CertPool) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "fake smtp"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses: []net.IP{net.ParseIP("127.0.0.1")}, BasicConstraintsValid: true, IsCA: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(cert)
	return &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}}, pool
}

func startFake(t *testing.T, f *fakeSMTP) (host string, port int) {
	t.Helper()
	ln, err := (&net.ListenConfig{}).Listen(context.Background(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	f.ln = ln
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go f.serve(c)
		}
	}()
	addr := ln.Addr().(*net.TCPAddr)
	return "127.0.0.1", addr.Port
}

func (f *fakeSMTP) serve(conn net.Conn) {
	defer func() { _ = conn.Close() }()
	if f.silent {
		_, _ = io.Copy(io.Discard, conn)
		return
	}
	viaTLS := false
	if f.implicit {
		conn = tls.Server(conn, f.tlsConf)
		viaTLS = true
	}
	r := bufio.NewReader(conn)
	say := func(s string) { _, _ = io.WriteString(conn, s+"\r\n") }
	say("220 fake ESMTP")
	cur := received{}
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		verb := strings.ToUpper(strings.SplitN(line, " ", 2)[0])
		switch verb {
		case "EHLO", "HELO":
			say("250-fake")
			if f.starttls && !viaTLS {
				say("250-STARTTLS")
			}
			say("250-AUTH PLAIN")
			say("250 8BITMIME")
		case "STARTTLS":
			say("220 ready")
			conn = tls.Server(conn, f.tlsConf)
			r = bufio.NewReader(conn)
			viaTLS = true
			cur = received{}
		case "AUTH":
			parts := strings.Fields(line)
			raw, _ := base64.StdEncoding.DecodeString(parts[len(parts)-1])
			fields := strings.Split(string(raw), "\x00")
			if len(fields) == 3 {
				cur.user, cur.pass = fields[1], fields[2]
			}
			say("235 ok")
		case "MAIL":
			cur.from = line
			say("250 ok")
		case "RCPT":
			if f.rcptErr != "" {
				say(f.rcptErr + " " + line)
				continue
			}
			cur.rcpt = append(cur.rcpt, line)
			say("250 ok")
		case "DATA":
			say("354 go")
			var b strings.Builder
			for {
				l, err := r.ReadString('\n')
				if err != nil {
					return
				}
				if l == ".\r\n" {
					break
				}
				l = strings.TrimPrefix(l, ".") // dot-unstuffing
				b.WriteString(l)
			}
			cur.data = b.String()
			cur.viaTLS = viaTLS
			f.mu.Lock()
			f.msgs = append(f.msgs, cur)
			f.mu.Unlock()
			cur = received{user: cur.user, pass: cur.pass}
			say("250 queued")
		case "QUIT":
			say("221 bye")
			return
		default:
			say("502 unknown")
		}
	}
}

func (f *fakeSMTP) only(t *testing.T) received {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.msgs) != 1 {
		t.Fatalf("server received %d messages, want 1", len(f.msgs))
	}
	return f.msgs[0]
}

func (f *fakeSMTP) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.msgs)
}

func newTestSMTP(cfg SMTPConfig, pool *x509.CertPool) Sender {
	tc := &tls.Config{MinVersion: tls.VersionTLS12}
	if pool != nil {
		tc.RootCAs = pool
	}
	s := newSMTP(cfg, tc)
	s.now = func() time.Time { return time.Date(2026, 12, 4, 10, 30, 0, 0, time.UTC) }
	return s
}

func decodeQP(t *testing.T, r io.Reader) string {
	t.Helper()
	b, err := io.ReadAll(quotedprintable.NewReader(r))
	if err != nil {
		t.Fatal(err)
	}
	return strings.ReplaceAll(string(b), "\r\n", "\n")
}

func TestSMTPNoneDeliversBothParts(t *testing.T) {
	f := &fakeSMTP{}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "todopia <noreply@todopia.example>"}, nil)
	text := "Your code: 123456\n.A line starting with a dot\nUnicode: café — ünï"
	err := s.Send(context.Background(), Message{To: "ann@example.com", Subject: "Sign in to todopia — your code", Text: text, HTML: "<p>Your code: <b>123456</b></p>"})
	if err != nil {
		t.Fatal(err)
	}
	got := f.only(t)
	if got.viaTLS || got.user != "" {
		t.Fatalf("none mode used TLS or auth: %+v", got)
	}
	if !strings.Contains(got.from, "<noreply@todopia.example>") || len(got.rcpt) != 1 || !strings.Contains(got.rcpt[0], "<ann@example.com>") {
		t.Fatalf("envelope = %q %q", got.from, got.rcpt)
	}
	msg, err := netmail.ReadMessage(strings.NewReader(got.data))
	if err != nil {
		t.Fatal(err)
	}
	h := msg.Header
	if from, _ := netmail.ParseAddress(h.Get("From")); from == nil || from.Address != "noreply@todopia.example" || from.Name != "todopia" {
		t.Fatalf("From = %q", h.Get("From"))
	}
	if h.Get("To") != "<ann@example.com>" && h.Get("To") != "ann@example.com" {
		t.Fatalf("To = %q", h.Get("To"))
	}
	if subj, err := new(mime.WordDecoder).DecodeHeader(h.Get("Subject")); err != nil || subj != "Sign in to todopia — your code" {
		t.Fatalf("Subject = %q (%v)", h.Get("Subject"), err)
	}
	if strings.ContainsAny(h.Get("Subject"), "—") {
		t.Fatalf("subject is not RFC 2047 encoded: %q", h.Get("Subject"))
	}
	if d, err := h.Date(); err != nil || !d.Equal(time.Date(2026, 12, 4, 10, 30, 0, 0, time.UTC)) {
		t.Fatalf("Date = %q (%v)", h.Get("Date"), err)
	}
	if id := h.Get("Message-ID"); !strings.HasPrefix(id, "<") || !strings.HasSuffix(id, "@todopia.example>") {
		t.Fatalf("Message-ID = %q", id)
	}
	if h.Get("MIME-Version") != "1.0" {
		t.Fatalf("MIME-Version = %q", h.Get("MIME-Version"))
	}
	mt, params, err := mime.ParseMediaType(h.Get("Content-Type"))
	if err != nil || mt != "multipart/alternative" {
		t.Fatalf("Content-Type = %q (%v)", h.Get("Content-Type"), err)
	}
	mr := multipart.NewReader(msg.Body, params["boundary"])
	var types []string
	var bodies []string
	for {
		p, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		pt, pp, _ := mime.ParseMediaType(p.Header.Get("Content-Type"))
		// multipart.Reader decodes quoted-printable itself and drops that header.
		if pp["charset"] != "utf-8" {
			t.Fatalf("part headers = %v", p.Header)
		}
		types = append(types, pt)
		b, _ := io.ReadAll(p)
		bodies = append(bodies, strings.ReplaceAll(string(b), "\r\n", "\n"))
	}
	if strings.Join(types, ",") != "text/plain,text/html" {
		t.Fatalf("parts = %v", types)
	}
	if bodies[0] != text {
		t.Fatalf("text part = %q, want %q", bodies[0], text)
	}
	if bodies[1] != "<p>Your code: <b>123456</b></p>" {
		t.Fatalf("html part = %q", bodies[1])
	}
}

func TestSMTPTextOnlyIsSinglePart(t *testing.T) {
	f := &fakeSMTP{}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "noreply@todopia.example"}, nil)
	if err := s.Send(context.Background(), Message{To: "ann@example.com", Subject: "Plain", Text: "Hello café"}); err != nil {
		t.Fatal(err)
	}
	msg, err := netmail.ReadMessage(strings.NewReader(f.only(t).data))
	if err != nil {
		t.Fatal(err)
	}
	mt, params, _ := mime.ParseMediaType(msg.Header.Get("Content-Type"))
	if mt != "text/plain" || params["charset"] != "utf-8" || msg.Header.Get("Content-Transfer-Encoding") != "quoted-printable" {
		t.Fatalf("headers = %v", msg.Header)
	}
	if got := strings.TrimSuffix(decodeQP(t, msg.Body), "\n"); got != "Hello café" {
		t.Fatalf("body = %q", got)
	}
	if msg.Header.Get("Subject") != "Plain" {
		t.Fatalf("Subject = %q", msg.Header.Get("Subject"))
	}
}

func TestSMTPStartTLSUpgradesAndAuthenticates(t *testing.T) {
	conf, pool := selfSigned(t)
	f := &fakeSMTP{tlsConf: conf, starttls: true}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSStartTLS, Username: "mailer", Password: "s3cret", From: "noreply@todopia.example"}, pool)
	if err := s.Send(context.Background(), Message{To: "ann@example.com", Subject: "Hi", Text: "x"}); err != nil {
		t.Fatal(err)
	}
	got := f.only(t)
	if !got.viaTLS {
		t.Fatal("the message was not sent over TLS")
	}
	if got.user != "mailer" || got.pass != "s3cret" {
		t.Fatalf("auth = %q / %q", got.user, got.pass)
	}
}

func TestSMTPImplicitTLS(t *testing.T) {
	conf, pool := selfSigned(t)
	f := &fakeSMTP{tlsConf: conf, implicit: true}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSImplicit, Username: "mailer", Password: "s3cret", From: "noreply@todopia.example"}, pool)
	if err := s.Send(context.Background(), Message{To: "ann@example.com", Subject: "Hi", Text: "x"}); err != nil {
		t.Fatal(err)
	}
	if got := f.only(t); !got.viaTLS || got.user != "mailer" {
		t.Fatalf("got %+v", got)
	}
}

func TestSMTPStartTLSRequiredWhenNotOffered(t *testing.T) {
	conf, pool := selfSigned(t)
	f := &fakeSMTP{tlsConf: conf, starttls: false}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSStartTLS, Username: "mailer", Password: "s3cret", From: "noreply@todopia.example"}, pool)
	err := s.Send(context.Background(), Message{To: "ann@example.com", Subject: "Hi", Text: "x"})
	if err == nil {
		t.Fatal("a server without STARTTLS was accepted in starttls mode")
	}
	if f.count() != 0 {
		t.Fatal("a message was delivered in clear text")
	}
}

func TestSMTPRefusedRecipientLeaksNothing(t *testing.T) {
	f := &fakeSMTP{rcptErr: "550 5.1.1 no such user"}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "noreply@todopia.example"}, nil)
	err := s.Send(context.Background(), Message{To: "secret.person@example.com", Subject: "Subject-secret", Text: "Body-secret 424242"})
	if err == nil {
		t.Fatal("a refused recipient was not an error")
	}
	for _, leak := range []string{"secret.person", "example.com", "Body-secret", "424242", "Subject-secret"} {
		if strings.Contains(err.Error(), leak) {
			t.Fatalf("error %q leaks %q", err, leak)
		}
	}
	if !strings.Contains(err.Error(), "550") {
		t.Fatalf("error %q lacks the status code", err)
	}
}

func TestSMTPSubjectCannotInjectHeaders(t *testing.T) {
	f := &fakeSMTP{}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "noreply@todopia.example"}, nil)
	if err := s.Send(context.Background(), Message{To: "ann@example.com", Subject: "Hi\r\nBcc: evil@example.com", Text: "x"}); err != nil {
		t.Fatal(err)
	}
	msg, err := netmail.ReadMessage(strings.NewReader(f.only(t).data))
	if err != nil {
		t.Fatal(err)
	}
	if msg.Header.Get("Bcc") != "" {
		t.Fatal("a header was injected through the subject")
	}
}

func TestSMTPRejectsBadAddress(t *testing.T) {
	f := &fakeSMTP{}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "noreply@todopia.example"}, nil)
	err := s.Send(context.Background(), Message{To: "not an address", Subject: "Hi", Text: "x"})
	if err == nil || strings.Contains(err.Error(), "not an address") {
		t.Fatalf("err = %v", err)
	}
}

func TestSMTPRespectsContext(t *testing.T) {
	f := &fakeSMTP{silent: true}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "noreply@todopia.example"}, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	start := time.Now()
	if err := s.Send(ctx, Message{To: "ann@example.com", Subject: "Hi", Text: "x"}); err == nil {
		t.Fatal("a hung server was not an error")
	}
	if took := time.Since(start); took > 3*time.Second {
		t.Fatalf("Send took %v after the context ended", took)
	}
}

func TestSMTPDefaultPort(t *testing.T) {
	for mode, want := range map[SMTPTLS]int{SMTPTLSStartTLS: 587, SMTPTLSImplicit: 465, SMTPTLSNone: 587} {
		if got := (SMTPConfig{TLS: mode}).port(); got != want {
			t.Errorf("%s default port = %d, want %d", mode, got, want)
		}
	}
	if got := (SMTPConfig{TLS: SMTPTLSNone, Port: 25}).port(); got != 25 {
		t.Errorf("explicit port = %d", got)
	}
}

// The lifecycle mail's From, Reply-To and List-Unsubscribe headers reach the SMTP message as they reach Resend and SES;
// the envelope sender follows From; the idempotency key has no SMTP equivalent and is ignored.
func TestSMTPHonoursFromReplyToAndHeaders(t *testing.T) {
	f := &fakeSMTP{}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "todopia <noreply@todopia.example>"}, nil)
	err := s.Send(context.Background(), Message{
		To: "ann@example.com", Subject: "Hi", Text: "x",
		From: "Dima from todopia <dima@todopia.example>", ReplyTo: "hello@todopia.example",
		Headers: map[string]string{
			"List-Unsubscribe":      "<https://todopia.example/u?t=abc>, <mailto:unsubscribe@todopia.example>",
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		},
		IdempotencyKey: "lifecycle/u/personal_hello",
	})
	if err != nil {
		t.Fatal(err)
	}
	got := f.only(t)
	if !strings.Contains(got.from, "<dima@todopia.example>") {
		t.Fatalf("envelope sender = %q, want the message's From", got.from)
	}
	msg, err := netmail.ReadMessage(strings.NewReader(got.data))
	if err != nil {
		t.Fatal(err)
	}
	h := msg.Header
	if from, _ := netmail.ParseAddress(h.Get("From")); from == nil || from.Address != "dima@todopia.example" || from.Name != "Dima from todopia" {
		t.Fatalf("From = %q", h.Get("From"))
	}
	if rt, _ := netmail.ParseAddress(h.Get("Reply-To")); rt == nil || rt.Address != "hello@todopia.example" {
		t.Fatalf("Reply-To = %q", h.Get("Reply-To"))
	}
	if v := h.Get("List-Unsubscribe"); v != "<https://todopia.example/u?t=abc>, <mailto:unsubscribe@todopia.example>" {
		t.Fatalf("List-Unsubscribe = %q", v)
	}
	if v := h.Get("List-Unsubscribe-Post"); v != "List-Unsubscribe=One-Click" {
		t.Fatalf("List-Unsubscribe-Post = %q", v)
	}
	if strings.Contains(got.data, "lifecycle/u/personal_hello") {
		t.Fatal("the idempotency key leaked into the message")
	}
}

// A header's name or value cannot start another header, and the message's own headers cannot be overridden.
func TestSMTPHeadersCannotInject(t *testing.T) {
	f := &fakeSMTP{}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "noreply@todopia.example"}, nil)
	for name, m := range map[string]Message{
		"reply-to":     {ReplyTo: "a@example.com\r\nBcc: evil@example.com"},
		"bad name":     {Headers: map[string]string{"Bad Name:": "v"}},
		"own header":   {Headers: map[string]string{"to": "evil@example.com"}},
		"newline name": {Headers: map[string]string{"X-A\r\nBcc": "evil@example.com"}},
	} {
		m.To, m.Subject, m.Text = "ann@example.com", "Hi", "x"
		if err := s.Send(context.Background(), m); err == nil {
			t.Errorf("%s: sent", name)
		}
	}
	if err := s.Send(context.Background(), Message{To: "ann@example.com", Subject: "Hi", Text: "x",
		Headers: map[string]string{"X-Note": "a\r\nBcc: evil@example.com"}}); err != nil {
		t.Fatal(err)
	}
	msg, err := netmail.ReadMessage(strings.NewReader(f.only(t).data))
	if err != nil {
		t.Fatal(err)
	}
	if msg.Header.Get("Bcc") != "" || msg.Header.Get("X-Note") != "a Bcc: evil@example.com" {
		t.Fatalf("a header was injected through a value: %v", msg.Header)
	}
}

// A bad message From is refused like a bad configured one.
func TestSMTPRejectsBadMessageFrom(t *testing.T) {
	f := &fakeSMTP{}
	host, port := startFake(t, f)
	s := newTestSMTP(SMTPConfig{Host: host, Port: port, TLS: SMTPTLSNone, From: "noreply@todopia.example"}, nil)
	if err := s.Send(context.Background(), Message{To: "ann@example.com", From: "not an address", Subject: "Hi", Text: "x"}); err == nil {
		t.Fatal("a bad From was sent")
	}
}
