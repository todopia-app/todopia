package mail

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"
)

const sesTimeout = 10 * time.Second

type sesSender struct {
	region, from, endpoint string
	creds                  aws.Credentials
	client                 *http.Client
	now                    func() time.Time
	timeout                time.Duration
	signer                 *v4.Signer
}

// NewSES returns a Sender that posts to the Amazon SES v2 API at endpoint
// (https://email.<region>.amazonaws.com in production; tests pass an httptest URL),
// signing each request with SigV4. A nil client means http.DefaultClient; a nil now means time.Now.
func NewSES(region, accessKeyID, secretAccessKey, from string, c *http.Client, endpoint string, now func() time.Time) Sender {
	if c == nil {
		c = http.DefaultClient
	}
	if now == nil {
		now = time.Now
	}
	return &sesSender{
		region: region, from: from, endpoint: strings.TrimRight(endpoint, "/"),
		creds:  aws.Credentials{AccessKeyID: accessKeyID, SecretAccessKey: secretAccessKey},
		client: c, now: now, timeout: sesTimeout, signer: v4.NewSigner(),
	}
}

type sesHeader struct {
	Name  string `json:"Name"`
	Value string `json:"Value"`
}

type sesContent struct {
	Data    string `json:"Data"`
	Charset string `json:"Charset"`
}

func (s *sesSender) Send(ctx context.Context, m Message) error {
	type bodyT struct {
		Text sesContent  `json:"Text"`
		HTML *sesContent `json:"Html,omitempty"`
	}
	b := bodyT{Text: sesContent{m.Text, "UTF-8"}}
	if m.HTML != "" {
		b.HTML = &sesContent{m.HTML, "UTF-8"}
	}
	var req struct {
		FromEmailAddress string `json:"FromEmailAddress"`
		Destination      struct {
			ToAddresses []string `json:"ToAddresses"`
		} `json:"Destination"`
		ReplyToAddresses []string `json:"ReplyToAddresses,omitempty"`
		Content          struct {
			Simple struct {
				Subject sesContent  `json:"Subject"`
				Body    bodyT       `json:"Body"`
				Headers []sesHeader `json:"Headers,omitempty"`
			} `json:"Simple"`
		} `json:"Content"`
	}
	req.FromEmailAddress = s.from
	if m.From != "" {
		req.FromEmailAddress = m.From
	}
	if m.ReplyTo != "" {
		req.ReplyToAddresses = []string{m.ReplyTo}
	}
	for _, k := range headerNames(m.Headers) {
		req.Content.Simple.Headers = append(req.Content.Simple.Headers, sesHeader{k, m.Headers[k]})
	}
	req.Destination.ToAddresses = []string{m.To}
	req.Content.Simple.Subject = sesContent{m.Subject, "UTF-8"}
	req.Content.Simple.Body = b
	payload, err := json.Marshal(req)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	hr, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint+"/v2/email/outbound-emails", bytes.NewReader(payload))
	if err != nil {
		return err
	}
	hr.Header.Set("Content-Type", "application/json")
	sum := sha256.Sum256(payload)
	if err := s.signer.SignHTTP(ctx, s.creds, hr, hex.EncodeToString(sum[:]), "ses", s.region, s.now()); err != nil {
		return fmt.Errorf("ses: sign: %w", err)
	}
	resp, err := s.client.Do(hr)
	if err != nil {
		return fmt.Errorf("ses: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16)) // never surfaced: bodies may echo the message
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		// x-amzn-ErrorType is "Code:namespace" (MessageRejected, SendingPausedException, …).
		code, _, _ := strings.Cut(resp.Header.Get("X-Amzn-Errortype"), ":")
		return statusError("ses", resp.StatusCode, code)
	}
	return nil
}
