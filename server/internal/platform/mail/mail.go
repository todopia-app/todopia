// Package mail sends transactional email through a Sender.
package mail

import (
	"context"
	"fmt"
	"sort"
)

// Message is one email. Text is required; HTML is optional.
type Message struct {
	To, Subject, Text, HTML string
	// From overrides the sender's default From (TP_MAIL_FROM) when set, e.g. the personal mail's
	// "Dima from todopia <…>" (the owner's own address).
	From string
	// ReplyTo is the Reply-To address; empty = none.
	ReplyTo string
	// Headers are extra headers (List-Unsubscribe, List-Unsubscribe-Post); nil = none.
	Headers map[string]string
	// IdempotencyKey makes a provider that supports it send the message once per key (Resend's Idempotency-Key
	// request header, kept 24 hours), so a retry after a lost answer is not a second mail; SES ignores it.
	IdempotencyKey string
}

// Sender delivers a Message or returns an error. Implementations must be safe
// for concurrent use.
type Sender interface {
	Send(ctx context.Context, m Message) error
}

// headerNames are the message's extra header names in order, so a request body is deterministic.
func headerNames(h map[string]string) []string {
	names := make([]string, 0, len(h))
	for k := range h {
		names = append(names, k)
	}
	sort.Strings(names)
	return names
}

// statusError is a provider's non-2xx answer as an error: the status and, when the provider named one, its error code
// (SES's x-amzn-ErrorType, Resend's name), which says why (a rejected address, a paused account, a spent quota) and
// carries no address. The code is kept only when it is a plain identifier, so a provider's message never gets in.
func statusError(provider string, status int, code string) error {
	if isIdentifier(code) {
		return fmt.Errorf("%s: unexpected status %d (%s)", provider, status, code)
	}
	return fmt.Errorf("%s: unexpected status %d", provider, status)
}

// isIdentifier reports whether s is 1 to 64 ASCII letters, digits or underscores.
func isIdentifier(s string) bool {
	if s == "" || len(s) > 64 {
		return false
	}
	for _, r := range s {
		letter := r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z'
		if !letter && (r < '0' || r > '9') && r != '_' {
			return false
		}
	}
	return true
}
