package mail

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	netmail "net/mail"
	"net/smtp"
	"net/textproto"
	"strconv"
	"strings"
	"time"
)

const smtpTimeout = 10 * time.Second

// SMTPTLS is how an SMTP connection is secured.
type SMTPTLS string

const (
	// SMTPTLSStartTLS connects in clear text and upgrades with STARTTLS (port 587); a server that does
	// not offer it is refused.
	SMTPTLSStartTLS SMTPTLS = "starttls"
	// SMTPTLSImplicit wraps the connection in TLS from the first byte (port 465).
	SMTPTLSImplicit SMTPTLS = "implicit"
	// SMTPTLSNone sends in clear text: for a relay on the same machine or network only.
	SMTPTLSNone SMTPTLS = "none"
)

// SMTPConfig is one SMTP relay. Username and Password are both set or both empty (no AUTH).
type SMTPConfig struct {
	Host string
	// Port 0 means the TLS mode's usual port: 465 for implicit, 587 otherwise.
	Port     int
	Username string
	Password string
	TLS      SMTPTLS // empty means starttls
	From     string  // "Name <addr>" or "addr"
}

func (c SMTPConfig) port() int {
	switch {
	case c.Port != 0:
		return c.Port
	case c.TLS == SMTPTLSImplicit:
		return 465
	default:
		return 587
	}
}

type smtpSender struct {
	cfg     SMTPConfig
	tlsConf *tls.Config
	now     func() time.Time
}

// NewSMTP returns a Sender that relays through an SMTP server with the standard library's net/smtp.
func NewSMTP(cfg SMTPConfig) Sender {
	return newSMTP(cfg, &tls.Config{MinVersion: tls.VersionTLS12})
}

// newSMTP is NewSMTP with the TLS configuration given (tests trust a self-signed certificate).
func newSMTP(cfg SMTPConfig, tlsConf *tls.Config) *smtpSender {
	if cfg.TLS == "" {
		cfg.TLS = SMTPTLSStartTLS
	}
	return &smtpSender{cfg: cfg, tlsConf: tlsConf, now: time.Now}
}

// Send delivers m. m.From, when set, replaces the configured sender (header and envelope); m.ReplyTo and m.Headers
// are written into the message; m.IdempotencyKey has no SMTP equivalent and is ignored. Errors name the step and the
// server's status code, never the addresses, the subject or the body (servers echo recipients in their replies).
func (s *smtpSender) Send(ctx context.Context, m Message) error {
	sender := s.cfg.From
	if m.From != "" {
		sender = m.From
	}
	from, err := netmail.ParseAddress(sender)
	if err != nil {
		return errors.New("smtp: invalid sender address")
	}
	to, err := netmail.ParseAddress(m.To)
	if err != nil {
		return errors.New("smtp: invalid recipient address")
	}
	var replyTo *netmail.Address
	if m.ReplyTo != "" {
		if replyTo, err = netmail.ParseAddress(m.ReplyTo); err != nil {
			return errors.New("smtp: invalid reply-to address")
		}
	}
	if err := checkHeaders(m.Headers); err != nil {
		return err
	}
	msg, err := s.build(from, to, replyTo, m)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(ctx, smtpTimeout)
	defer cancel()
	conn, err := s.dial(ctx)
	if err != nil {
		return err
	}
	// The context ending (the timeout or the caller's) closes the connection, which unblocks any read.
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	defer func() { _ = conn.Close() }()
	if dl, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(dl)
	}

	c, err := smtp.NewClient(conn, s.cfg.Host)
	if err != nil {
		return smtpErr(ctx, "greeting", err)
	}
	if err := c.Hello("localhost"); err != nil {
		return smtpErr(ctx, "hello", err)
	}
	if s.cfg.TLS == SMTPTLSStartTLS {
		if ok, _ := c.Extension("STARTTLS"); !ok {
			return errors.New("smtp: the server does not offer STARTTLS (set TP_SMTP_TLS=none only for a local relay)")
		}
		tc := s.tlsConf.Clone()
		tc.ServerName = s.cfg.Host
		if err := c.StartTLS(tc); err != nil {
			return smtpErr(ctx, "starttls", err)
		}
	}
	if s.cfg.Username != "" {
		if err := c.Auth(smtp.PlainAuth("", s.cfg.Username, s.cfg.Password, s.cfg.Host)); err != nil {
			return smtpErr(ctx, "auth", err)
		}
	}
	if err := c.Mail(from.Address); err != nil {
		return smtpErr(ctx, "sender", err)
	}
	if err := c.Rcpt(to.Address); err != nil {
		return smtpErr(ctx, "recipient", err)
	}
	w, err := c.Data()
	if err != nil {
		return smtpErr(ctx, "data", err)
	}
	if _, err := w.Write(msg); err != nil {
		return smtpErr(ctx, "data", err)
	}
	if err := w.Close(); err != nil {
		return smtpErr(ctx, "data", err)
	}
	_ = c.Quit() // the message is accepted; a failed goodbye changes nothing
	return nil
}

// dial opens the connection (wrapped in TLS for implicit mode).
func (s *smtpSender) dial(ctx context.Context) (net.Conn, error) {
	addr := net.JoinHostPort(s.cfg.Host, strconv.Itoa(s.cfg.port()))
	var d net.Dialer
	conn, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, smtpErr(ctx, "connect", err)
	}
	if s.cfg.TLS != SMTPTLSImplicit {
		return conn, nil
	}
	tc := s.tlsConf.Clone()
	tc.ServerName = s.cfg.Host
	tconn := tls.Client(conn, tc)
	if err := tconn.HandshakeContext(ctx); err != nil {
		_ = conn.Close()
		return nil, smtpErr(ctx, "tls", err)
	}
	return tconn, nil
}

// smtpErr names the failed step. A server's reply becomes its status code only (it may echo the
// recipient); other errors are network or TLS errors that carry no message data.
func smtpErr(ctx context.Context, step string, err error) error {
	if ctx.Err() != nil {
		return fmt.Errorf("smtp: %s: %w", step, ctx.Err())
	}
	var te *textproto.Error
	if errors.As(err, &te) {
		return fmt.Errorf("smtp: %s: unexpected status %d", step, te.Code)
	}
	return fmt.Errorf("smtp: %s: %w", step, err)
}

// build renders the RFC 5322 message: text/plain alone, or multipart/alternative with the HTML part
// last (the preferred one), UTF-8 and quoted-printable throughout.
func (s *smtpSender) build(from, to, replyTo *netmail.Address, m Message) ([]byte, error) {
	domain := "localhost"
	if _, d, ok := strings.Cut(from.Address, "@"); ok && d != "" {
		domain = d
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		return nil, fmt.Errorf("smtp: message id: %w", err)
	}

	var b bytes.Buffer
	h := func(k, v string) { b.WriteString(k + ": " + v + "\r\n") }
	h("From", from.String())
	h("To", to.String())
	if replyTo != nil {
		h("Reply-To", replyTo.String())
	}
	for _, k := range headerNames(m.Headers) {
		h(textproto.CanonicalMIMEHeaderKey(k), oneLine(m.Headers[k]))
	}
	h("Subject", mime.QEncoding.Encode("utf-8", oneLine(m.Subject)))
	h("Date", s.now().Format(time.RFC1123Z))
	h("Message-ID", "<"+hex.EncodeToString(id)+"@"+domain+">")
	h("MIME-Version", "1.0")

	if m.HTML == "" {
		h("Content-Type", `text/plain; charset="utf-8"`)
		h("Content-Transfer-Encoding", "quoted-printable")
		b.WriteString("\r\n")
		if err := writeQP(&b, m.Text); err != nil {
			return nil, err
		}
		return b.Bytes(), nil
	}

	mw := multipart.NewWriter(&b)
	h("Content-Type", `multipart/alternative; boundary="`+mw.Boundary()+`"`)
	b.WriteString("\r\n")
	for _, p := range []struct{ typ, body string }{{"text/plain", m.Text}, {"text/html", m.HTML}} {
		pw, err := mw.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {p.typ + `; charset="utf-8"`},
			"Content-Transfer-Encoding": {"quoted-printable"},
		})
		if err != nil {
			return nil, err
		}
		if err := writeQP(pw, p.body); err != nil {
			return nil, err
		}
	}
	if err := mw.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// ownHeaders are the headers build writes itself: an extra header must not repeat or override them.
var ownHeaders = map[string]bool{
	"From": true, "To": true, "Cc": true, "Bcc": true, "Reply-To": true, "Subject": true, "Date": true, "Message-Id": true,
	"Mime-Version": true, "Content-Type": true, "Content-Transfer-Encoding": true, "Sender": true, "Return-Path": true,
}

// checkHeaders refuses an extra header whose name is not an RFC 5322 field name or is one build writes itself (its
// values are kept on one line by build).
func checkHeaders(hs map[string]string) error {
	for k := range hs {
		if k == "" || strings.IndexFunc(k, func(r rune) bool { return r <= ' ' || r > '~' || r == ':' }) >= 0 {
			return errors.New("smtp: invalid header name")
		}
		if ownHeaders[textproto.CanonicalMIMEHeaderKey(k)] {
			return fmt.Errorf("smtp: header %s is the sender's own", textproto.CanonicalMIMEHeaderKey(k))
		}
	}
	return nil
}

func writeQP(w interface{ Write([]byte) (int, error) }, s string) error {
	qp := quotedprintable.NewWriter(w)
	if _, err := qp.Write([]byte(s)); err != nil {
		return err
	}
	return qp.Close()
}

// oneLine keeps a header value on one line: a subject must not start another header.
func oneLine(s string) string {
	return strings.NewReplacer("\r\n", " ", "\r", " ", "\n", " ").Replace(s)
}
