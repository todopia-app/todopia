package mail

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLogSenderCaptures(t *testing.T) {
	file := filepath.Join(t.TempDir(), "mail.jsonl")
	var logs strings.Builder
	s := NewLog(slog.New(slog.NewTextHandler(&logs, nil)), file)

	msgs := []Message{
		{To: "a@example.com", Subject: "Your code", Text: "123 456", HTML: "<b>123 456</b>"},
		{To: "b@example.com", Subject: "Second", Text: "hello"},
	}
	for _, m := range msgs {
		if err := s.Send(context.Background(), m); err != nil {
			t.Fatal(err)
		}
	}

	f, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	sc := bufio.NewScanner(f)
	var got []map[string]string
	for sc.Scan() {
		var row map[string]string
		if err := json.Unmarshal(sc.Bytes(), &row); err != nil {
			t.Fatalf("line %q: %v", sc.Text(), err)
		}
		got = append(got, row)
	}
	if len(got) != len(msgs) {
		t.Fatalf("captured %d lines, want %d", len(got), len(msgs))
	}
	for i, m := range msgs {
		row := got[i]
		if len(row) != 5 {
			t.Errorf("line %d has fields %v, want to, subject, text, html, at", i, row)
		}
		if row["to"] != m.To || row["subject"] != m.Subject || row["text"] != m.Text || row["html"] != m.HTML {
			t.Errorf("line %d = %v, want %+v", i, row, m)
		}
		if _, err := time.Parse(time.RFC3339Nano, row["at"]); err != nil {
			t.Errorf("line %d: at = %q: %v", i, row["at"], err)
		}
	}
	for _, want := range []string{"mail sent", "to=a@example.com", `subject="Your code"`, `text="123 456"`} {
		if !strings.Contains(logs.String(), want) {
			t.Errorf("log %q missing %q", logs.String(), want)
		}
	}
}

func TestLogSenderWithoutCaptureFile(t *testing.T) {
	var logs strings.Builder
	s := NewLog(slog.New(slog.NewTextHandler(&logs, nil)), "")
	if err := s.Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(logs.String(), "mail sent") {
		t.Fatalf("log %q missing the entry", logs.String())
	}
}

func TestResendRequest(t *testing.T) {
	var gotMethod, gotPath, gotAuth, gotType string
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotMethod, gotPath = r.Method, r.URL.Path
		gotAuth, gotType = r.Header.Get("Authorization"), r.Header.Get("Content-Type")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Error(err)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, `{"id":"abc"}`)
	}))
	defer srv.Close()

	s := NewResend("k", "todopia <noreply@example.com>", srv.Client(), srv.URL)
	err := s.Send(context.Background(), Message{To: "a@example.com", Subject: "Your code", Text: "123 456", HTML: "<b>123 456</b>"})
	if err != nil {
		t.Fatal(err)
	}
	if gotMethod != http.MethodPost || gotPath != "/emails" {
		t.Errorf("request = %s %s, want POST /emails", gotMethod, gotPath)
	}
	if gotAuth != "Bearer k" {
		t.Errorf("Authorization = %q", gotAuth)
	}
	if gotType != "application/json" {
		t.Errorf("Content-Type = %q", gotType)
	}
	to, _ := gotBody["to"].([]any)
	if gotBody["from"] != "todopia <noreply@example.com>" || len(to) != 1 || to[0] != "a@example.com" ||
		gotBody["subject"] != "Your code" || gotBody["text"] != "123 456" || gotBody["html"] != "<b>123 456</b>" {
		t.Errorf("body = %v", gotBody)
	}
}

func TestResendTrailingSlashEndpoint(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { gotPath = r.URL.Path }))
	defer srv.Close()
	s := NewResend("k", "f", srv.Client(), srv.URL+"/")
	if err := s.Send(context.Background(), Message{To: "a@example.com"}); err != nil {
		t.Fatal(err)
	}
	if gotPath != "/emails" {
		t.Fatalf("path = %q, want /emails", gotPath)
	}
}

func TestResendNon2xxIsError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = io.WriteString(w, `{"message":"secret-body-detail"}`)
	}))
	defer srv.Close()

	s := NewResend("k", "f", srv.Client(), srv.URL)
	err := s.Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"})
	if err == nil {
		t.Fatal("expected an error")
	}
	if !strings.Contains(err.Error(), "422") {
		t.Errorf("error %q should carry the status", err)
	}
	if strings.Contains(err.Error(), "secret-body-detail") {
		t.Errorf("error %q must not echo the response body", err)
	}
}

// Resend's error name (validation_error, invalid_from_address, daily_quota_exceeded…) says why a send failed and
// carries no address, so the error keeps it; its message, which may echo the address, never reaches the error.
func TestResendErrorCarriesName(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = io.WriteString(w, `{"statusCode":429,"name":"daily_quota_exceeded","message":"quota for a@example.com"}`)
	}))
	defer srv.Close()
	err := NewResend("k", "f", srv.Client(), srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"})
	if err == nil || err.Error() != "resend: unexpected status 429 (daily_quota_exceeded)" {
		t.Fatalf("err = %v", err)
	}
}

// A name that is not a plain identifier, or a body that is not JSON, adds nothing to the error.
func TestResendErrorNameNotAnIdentifierIsDropped(t *testing.T) {
	for _, body := range []string{`{"name":"a@example.com"}`, `{"name":"two words"}`, `not json`, ``} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusUnprocessableEntity)
			_, _ = io.WriteString(w, body)
		}))
		err := NewResend("k", "f", srv.Client(), srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"})
		srv.Close()
		if err == nil || err.Error() != "resend: unexpected status 422" {
			t.Errorf("body %q: err = %v", body, err)
		}
	}
}

func TestResendHonoursContext(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body) // the server notices a closed client only after the body is read
		<-r.Context().Done()
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	s := NewResend("k", "f", srv.Client(), srv.URL)
	if err := s.Send(ctx, Message{To: "a@example.com"}); err == nil {
		t.Fatal("expected an error when the context expires")
	}
}

func TestResendFromReplyToHeaders(t *testing.T) {
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Error(err)
		}
	}))
	defer srv.Close()

	s := NewResend("k", "todopia <hello@example.com>", srv.Client(), srv.URL)
	err := s.Send(context.Background(), Message{
		To: "a@example.com", Subject: "Hi", Text: "hello",
		From: "Dima from todopia <dima@example.com>", ReplyTo: "hello@example.com",
		Headers: map[string]string{"List-Unsubscribe": "<https://example.com/u?t=x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if gotBody["from"] != "Dima from todopia <dima@example.com>" {
		t.Errorf("from = %v, want the message's own From", gotBody["from"])
	}
	if gotBody["reply_to"] != "hello@example.com" {
		t.Errorf("reply_to = %v", gotBody["reply_to"])
	}
	h, _ := gotBody["headers"].(map[string]any)
	if h["List-Unsubscribe"] != "<https://example.com/u?t=x>" || h["List-Unsubscribe-Post"] != "List-Unsubscribe=One-Click" || len(h) != 2 {
		t.Errorf("headers = %v", gotBody["headers"])
	}
	if _, ok := gotBody["html"]; ok {
		t.Errorf("a plain-text message sends no html: %v", gotBody)
	}
}

func TestResendOmitsEmptyReplyToAndHeaders(t *testing.T) {
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
	}))
	defer srv.Close()
	if err := NewResend("k", "f@example.com", srv.Client(), srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"}); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"reply_to", "headers"} {
		if _, ok := gotBody[k]; ok {
			t.Errorf("body has %q: %v", k, gotBody)
		}
	}
	if gotBody["from"] != "f@example.com" {
		t.Errorf("from = %v, want the sender's default", gotBody["from"])
	}
}

func TestResendIdempotencyKey(t *testing.T) {
	var got []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.Header.Get("Idempotency-Key"))
		_, _ = io.Copy(io.Discard, r.Body)
	}))
	defer srv.Close()
	s := NewResend("k", "f@example.com", srv.Client(), srv.URL)
	for _, m := range []Message{
		{To: "a@example.com", Subject: "s", Text: "t", IdempotencyKey: "lifecycle/u/personal_hello"},
		{To: "a@example.com", Subject: "s", Text: "t"},
	} {
		if err := s.Send(context.Background(), m); err != nil {
			t.Fatal(err)
		}
	}
	if len(got) != 2 || got[0] != "lifecycle/u/personal_hello" || got[1] != "" {
		t.Fatalf("Idempotency-Key headers = %q", got)
	}
}
