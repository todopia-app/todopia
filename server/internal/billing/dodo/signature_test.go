package dodo

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"
)

// A signature by another hand: printf '%s' 'msg_1.1614265330.{"test": 2432232314}' | openssl dgst -sha256 -hmac aaaaaaaaa -binary | base64
const (
	specSecret    = "whsec_YWFhYWFhYWFh"
	specID        = "msg_1"
	specBody      = `{"test": 2432232314}`
	specSignature = "v1,jee+XYK14z/hWCYDwUifp4/i3QCBRKi0eEP0b3AURJw="
)

var specTime = time.Unix(1614265330, 0)

func specHeader() http.Header {
	header := http.Header{}
	header.Set("webhook-id", specID)
	header.Set("webhook-timestamp", "1614265330")
	header.Set("webhook-signature", specSignature)
	return header
}

func signer(t *testing.T, secret string) Signer {
	t.Helper()
	s, err := NewSigner(secret)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestKnownSignature(t *testing.T) {
	s := signer(t, specSecret)
	if got := s.Sign(specID, specTime, []byte(specBody)).Get("webhook-signature"); got != specSignature {
		t.Errorf("Sign = %s, want %s", got, specSignature)
	}
	id, err := s.Verify(specHeader(), []byte(specBody), specTime)
	if err != nil || id != specID {
		t.Errorf("Verify = %q, %v", id, err)
	}
}

func TestVerifyRefusals(t *testing.T) {
	s := signer(t, specSecret)
	for _, test := range []struct {
		name   string
		header func(http.Header)
		body   string
		now    time.Time
	}{
		{"changed body", nil, specBody + " ", specTime},
		{"no id", func(h http.Header) { h.Del("webhook-id") }, specBody, specTime},
		{"changed id", func(h http.Header) { h.Set("webhook-id", "msg_other") }, specBody, specTime},
		{"no timestamp", func(h http.Header) { h.Del("webhook-timestamp") }, specBody, specTime},
		{"moved timestamp", func(h http.Header) { h.Set("webhook-timestamp", "1614265331") }, specBody, specTime},
		{"no signature", func(h http.Header) { h.Del("webhook-signature") }, specBody, specTime},
		{"garbage", func(h http.Header) { h.Set("webhook-signature", "v1,!!!") }, specBody, specTime},
		{"empty mac", func(h http.Header) { h.Set("webhook-signature", "v1,") }, specBody, specTime},
		{"other version", func(h http.Header) { h.Set("webhook-signature", strings.Replace(specSignature, "v1,", "v1a,", 1)) }, specBody, specTime},
		{"stale", nil, specBody, specTime.Add(signatureTolerance + time.Second)},
		{"from the future", nil, specBody, specTime.Add(-signatureTolerance - time.Second)},
	} {
		header := specHeader()
		if test.header != nil {
			test.header(header)
		}
		if _, err := s.Verify(header, []byte(test.body), test.now); !errors.Is(err, ErrBadSignature) {
			t.Errorf("%s: Verify = %v", test.name, err)
		}
	}
	other := signer(t, "whsec_b3RoZXI=")
	if _, err := other.Verify(specHeader(), []byte(specBody), specTime); !errors.Is(err, ErrBadSignature) {
		t.Errorf("another secret: Verify = %v", err)
	}
	if _, err := (Signer{}).Verify((Signer{}).Sign("x", specTime, nil), nil, specTime); !errors.Is(err, ErrBadSignature) {
		t.Errorf("an empty key verified: %v", err)
	}
}

func TestVerifyDuringSecretRotation(t *testing.T) {
	header := specHeader()
	header.Set("webhook-signature", "v1,bm90IHRoaXMgb25l "+specSignature)
	if _, err := signer(t, specSecret).Verify(header, []byte(specBody), specTime.Add(signatureTolerance)); err != nil {
		t.Errorf("Verify = %v", err)
	}
}

func TestBadSecrets(t *testing.T) {
	for _, secret := range []string{"", "whsec_", "whsec_not base64"} {
		if _, err := NewSigner(secret); err == nil {
			t.Errorf("NewSigner(%q) succeeded", secret)
		}
	}
}
