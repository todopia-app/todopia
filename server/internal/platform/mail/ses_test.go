package mail

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

var sesNow = func() time.Time { return time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC) }

func newTestSES(endpoint string) Sender {
	return NewSES("eu-central-1", "AKIDEXAMPLE", "secret", "todopia <noreply@todopia.app>", nil, endpoint, sesNow)
}

func TestSESRequest(t *testing.T) {
	var gotPath, gotCT, gotAuth, gotDate, gotMethod string
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotMethod, gotPath = r.Method, r.URL.Path
		gotCT, gotAuth, gotDate = r.Header.Get("Content-Type"), r.Header.Get("Authorization"), r.Header.Get("X-Amz-Date")
		gotBody, _ = io.ReadAll(r.Body)
		_, _ = w.Write([]byte(`{"MessageId":"x"}`))
	}))
	defer srv.Close()

	err := newTestSES(srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "Your code", Text: "123456", HTML: "<p>123456</p>"})
	if err != nil {
		t.Fatal(err)
	}
	if gotMethod != http.MethodPost || gotPath != "/v2/email/outbound-emails" {
		t.Errorf("request = %s %s", gotMethod, gotPath)
	}
	if gotCT != "application/json" {
		t.Errorf("Content-Type = %q", gotCT)
	}
	if !strings.HasPrefix(gotAuth, "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261201/eu-central-1/ses/aws4_request") {
		t.Errorf("Authorization = %q", gotAuth)
	}
	if gotDate != "20261201T100000Z" {
		t.Errorf("X-Amz-Date = %q", gotDate)
	}
	want := `{"FromEmailAddress":"todopia <noreply@todopia.app>","Destination":{"ToAddresses":["a@example.com"]},"Content":{"Simple":{"Subject":{"Data":"Your code","Charset":"UTF-8"},"Body":{"Text":{"Data":"123456","Charset":"UTF-8"},"Html":{"Data":"<p>123456</p>","Charset":"UTF-8"}}}}}`
	var g, w any
	if err := json.Unmarshal(gotBody, &g); err != nil {
		t.Fatal(err)
	}
	_ = json.Unmarshal([]byte(want), &w)
	gb, _ := json.Marshal(g)
	wb, _ := json.Marshal(w)
	if string(gb) != string(wb) {
		t.Errorf("body = %s\nwant   %s", gotBody, want)
	}
}

func TestSESOmitsEmptyHTML(t *testing.T) {
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
	}))
	defer srv.Close()
	if err := newTestSES(srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(gotBody), "Html") {
		t.Errorf("body has an Html key: %s", gotBody)
	}
}

func TestSESErrorCarriesOnlyStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"message":"bad address a@example.com code 123456"}`))
	}))
	defer srv.Close()
	err := newTestSES(srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "123456"})
	if err == nil || err.Error() != "ses: unexpected status 400" {
		t.Fatalf("err = %v", err)
	}
	if strings.Contains(err.Error(), "a@example.com") || strings.Contains(err.Error(), "123456") {
		t.Errorf("error leaks the message: %v", err)
	}
}

// SES's error type (x-amzn-ErrorType: "Code:namespace") says why a send failed (MessageRejected, SendingPausedException,
// AccountSuspendedException…) and carries no address, so the error keeps it; the body is still never read into it.
func TestSESErrorCarriesErrorType(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("x-amzn-ErrorType", "MessageRejected:http://internal.amazon.com/coral/com.amazonaws.sesv2/")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"message":"Email address is not verified: a@example.com"}`))
	}))
	defer srv.Close()
	err := newTestSES(srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "123456"})
	if err == nil || err.Error() != "ses: unexpected status 400 (MessageRejected)" {
		t.Fatalf("err = %v", err)
	}
}

// An error type that is not a plain identifier never reaches the error.
func TestSESErrorTypeNotAnIdentifierIsDropped(t *testing.T) {
	for _, v := range []string{"a@example.com", "bad value", strings.Repeat("A", 65)} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("x-amzn-ErrorType", v)
			w.WriteHeader(http.StatusBadRequest)
		}))
		err := newTestSES(srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"})
		srv.Close()
		if err == nil || err.Error() != "ses: unexpected status 400" {
			t.Errorf("type %q: err = %v", v, err)
		}
	}
}

func TestSESTimeout(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(release)
	s := newTestSES(srv.URL).(*sesSender)
	s.timeout = 100 * time.Millisecond
	start := time.Now()
	if err := s.Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"}); err == nil {
		t.Fatal("expected a timeout error")
	}
	if d := time.Since(start); d > 11*time.Second {
		t.Errorf("Send took %v", d)
	}
}

func TestSESTrailingSlashEndpoint(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { gotPath = r.URL.Path }))
	defer srv.Close()
	if err := newTestSES(srv.URL+"/").Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"}); err != nil {
		t.Fatal(err)
	}
	if gotPath != "/v2/email/outbound-emails" {
		t.Errorf("path = %q", gotPath)
	}
}

func TestSESFromReplyToHeaders(t *testing.T) {
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
	}))
	defer srv.Close()
	err := newTestSES(srv.URL).Send(context.Background(), Message{
		To: "a@example.com", Subject: "Hi", Text: "hello",
		From: "Dima from todopia <dima@example.com>", ReplyTo: "hello@example.com",
		Headers: map[string]string{"List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "List-Unsubscribe": "<https://example.com/u?t=x>"},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := `{"FromEmailAddress":"Dima from todopia <dima@example.com>","Destination":{"ToAddresses":["a@example.com"]},"ReplyToAddresses":["hello@example.com"],"Content":{"Simple":{"Subject":{"Data":"Hi","Charset":"UTF-8"},"Body":{"Text":{"Data":"hello","Charset":"UTF-8"}},"Headers":[{"Name":"List-Unsubscribe","Value":"<https://example.com/u?t=x>"},{"Name":"List-Unsubscribe-Post","Value":"List-Unsubscribe=One-Click"}]}}}`
	var g, w any
	if err := json.Unmarshal(gotBody, &g); err != nil {
		t.Fatal(err)
	}
	_ = json.Unmarshal([]byte(want), &w)
	gb, _ := json.Marshal(g)
	wb, _ := json.Marshal(w)
	if string(gb) != string(wb) {
		t.Errorf("body = %s\nwant   %s", gotBody, want)
	}
}

func TestSESOmitsEmptyReplyToAndHeaders(t *testing.T) {
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
	}))
	defer srv.Close()
	if err := newTestSES(srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t"}); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"ReplyToAddresses", "Headers"} {
		if strings.Contains(string(gotBody), k) {
			t.Errorf("body has %s: %s", k, gotBody)
		}
	}
}

func TestSESIgnoresIdempotencyKey(t *testing.T) {
	var gotBody []byte
	var gotHeader string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotBody, _ = io.ReadAll(r.Body)
		gotHeader = r.Header.Get("Idempotency-Key")
	}))
	defer srv.Close()
	if err := newTestSES(srv.URL).Send(context.Background(), Message{To: "a@example.com", Subject: "s", Text: "t", IdempotencyKey: "k"}); err != nil {
		t.Fatal(err)
	}
	if gotHeader != "" || strings.Contains(string(gotBody), "dempotency") {
		t.Errorf("SES got the key: header %q body %s", gotHeader, gotBody)
	}
}
