// Package site is the short list of sites one server answers as (ADR 0111): todopia, at TP_PUBLIC_ORIGIN, and Chill
// Planner, at TP_CHILL_ORIGIN when that is set. Everything that differs between them on the server is a field here.
//
// This is a security boundary. Each site has one whole handler tree, built with its own address from the configuration, so
// no check of an Origin and no link in a mail can meet another site's address. Handler picks the tree by the request's
// Host: it chooses between constants and is never copied into an address, and no forwarded header is read.
package site

import (
	"net/http"
	"net/url"
	"strings"
)

// Key names a site in the database (app_user.site) and in the web build (web/src/lib/core/site.ts).
type Key string

// The sites.
const (
	Todopia Key = "todopia"
	Chill   Key = "chill"
)

// Till names a payment provider, in the configuration of a site and in every stored payment.
type Till string

// The tills.
const (
	Paddle Till = "paddle"
	Dodo   Till = "dodo"
)

// Site is one address and how a person is met there.
type Site struct {
	Key Key
	// Name is the product's name on the site: in its mail and in the assistants' documents.
	Name string
	// Origin is the site's public address, scheme://host[:port].
	Origin string
	// MailFrom is the From of its mail; "" = the sender's default (TP_MAIL_FROM).
	MailFrom string
	// LifePages: a new account has the life pages on.
	LifePages bool
	// PayFirst: the site sells before there is an account, and a new account has no trial (while Chill is sold here).
	PayFirst bool
	// Till is where the site sells (ADR 0113): Paddle on todopia, Dodo on Chill Planner.
	Till Till
	// OAuth: Google, GitHub and LinkedIn sign people in. Their consent screens carry todopia's name.
	OAuth bool
}

// NewTodopia is the first site, at origin.
func NewTodopia(origin string) Site {
	return Site{Key: Todopia, Name: "todopia", Origin: origin, Till: Paddle, OAuth: true}
}

// NewChill is Chill Planner at origin, its mail from mailFrom.
func NewChill(origin, mailFrom string) Site {
	return Site{Key: Chill, Name: "Chill Planner", Origin: origin, MailFrom: mailFrom, Till: Dodo, LifePages: true, PayFirst: true}
}

// Host is the site's host as a browser sends it in Host: lower case, without the scheme's own port.
func (s Site) Host() string {
	u, err := url.Parse(s.Origin)
	if err != nil {
		return ""
	}
	return canonical(u.Host, u.Scheme)
}

func canonical(host, scheme string) string {
	host = strings.ToLower(host)
	switch scheme {
	case "https":
		return strings.TrimSuffix(host, ":443")
	case "http":
		return strings.TrimSuffix(host, ":80")
	}
	return host
}

// healthPath answers on every host: the deploy and the self-host's health check ask it on the loopback address.
const healthPath = "/healthz"

// Handler serves each site's tree (trees[i] is sites[i]'s, the first one TP_PUBLIC_ORIGIN's) to the requests of its host.
// A host that is no site's gets 421 and nothing of any tree, but for the health check. With one site there is nothing to
// choose and its tree answers every host: a self-host's proxy may rewrite Host, and the tree's own Origin checks hold
// whatever it is.
func Handler(sites []Site, trees []http.Handler) http.Handler {
	if len(sites) == 1 {
		return trees[0]
	}
	byHost := make(map[string]http.Handler, len(sites))
	scheme := ""
	for i, s := range sites {
		byHost[s.Host()] = trees[i]
		scheme, _, _ = strings.Cut(s.Origin, ":") // one for all: config refuses a mix
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if h, ok := byHost[canonical(r.Host, scheme)]; ok {
			h.ServeHTTP(w, r)
			return
		}
		if r.URL.Path == healthPath {
			trees[0].ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "misdirected request", http.StatusMisdirectedRequest)
	})
}
