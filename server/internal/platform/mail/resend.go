package mail

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const resendTimeout = 10 * time.Second

type resendSender struct {
	apiKey, from, endpoint string
	client                 *http.Client
}

// NewResend returns a Sender that posts to the Resend API at endpoint
// (https://api.resend.com in production; tests pass an httptest URL). A nil
// client means http.DefaultClient.
func NewResend(apiKey, from string, c *http.Client, endpoint string) Sender {
	if c == nil {
		c = http.DefaultClient
	}
	return &resendSender{apiKey: apiKey, from: from, client: c, endpoint: strings.TrimRight(endpoint, "/")}
}

func (s *resendSender) Send(ctx context.Context, m Message) error {
	from := s.from
	if m.From != "" {
		from = m.From
	}
	body, err := json.Marshal(struct {
		From    string            `json:"from"`
		To      []string          `json:"to"`
		Subject string            `json:"subject"`
		Text    string            `json:"text,omitempty"`
		HTML    string            `json:"html,omitempty"`
		ReplyTo string            `json:"reply_to,omitempty"`
		Headers map[string]string `json:"headers,omitempty"`
	}{from, []string{m.To}, m.Subject, m.Text, m.HTML, m.ReplyTo, m.Headers})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, resendTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint+"/emails", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.apiKey)
	req.Header.Set("Content-Type", "application/json")
	if m.IdempotencyKey != "" {
		req.Header.Set("Idempotency-Key", m.IdempotencyKey)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("resend: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		// Only the error's name (validation_error, daily_quota_exceeded, …) is kept: its message may echo the address.
		var e struct {
			Name string `json:"name"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&e) // a body that is not JSON adds no name
		return statusError("resend", resp.StatusCode, e.Name)
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
	return nil
}
