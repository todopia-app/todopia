package safehttp

import (
	"net/http"
	"net/url"
)

// FakeHost sends every request to base instead of its own host, its path and everything else kept: the dev stand and
// the tests of a client whose hosts are fixed or must be https. Configuration refuses such a base in production.
func FakeHost(base string) http.RoundTripper { return fakeHost{base} }

type fakeHost struct{ base string }

func (f fakeHost) RoundTrip(r *http.Request) (*http.Response, error) {
	u, err := url.Parse(f.base)
	if err != nil {
		return nil, err
	}
	out := r.Clone(r.Context())
	out.Header.Set("X-Forwarded-Host", r.URL.Host)
	out.URL.Scheme, out.URL.Host, out.Host = u.Scheme, u.Host, ""
	return http.DefaultTransport.RoundTrip(out)
}
