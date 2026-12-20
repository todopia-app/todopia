package link

import (
	"net/http"
	"net/url"
)

// FakeHost is a client whose every request goes to base with the link's own path (TP_CALENDAR_LINK_BASE): dev and the
// e2e suite have no https host to publish a calendar on. Configuration refuses it in production.
func FakeHost(base string) *http.Client {
	return &http.Client{Timeout: timeout, Transport: fakeHost{base}}
}

type fakeHost struct{ base string }

func (f fakeHost) RoundTrip(r *http.Request) (*http.Response, error) {
	u, err := url.Parse(f.base)
	if err != nil {
		return nil, err
	}
	out := r.Clone(r.Context())
	out.URL.Scheme, out.URL.Host, out.Host = u.Scheme, u.Host, ""
	return http.DefaultTransport.RoundTrip(out)
}
