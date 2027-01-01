// Package router assembles the HTTP handler tree.
package router

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"

	"todopia/server/internal/api/attachmentapi"
	"todopia/server/internal/api/authapi"
	"todopia/server/internal/api/billingapi"
	"todopia/server/internal/api/calendarapi"
	"todopia/server/internal/api/coverapi"
	"todopia/server/internal/api/importapi"
	"todopia/server/internal/api/lifeapi"
	"todopia/server/internal/api/mailapi"
	"todopia/server/internal/api/mcpapi"
	"todopia/server/internal/api/pushapi"
	"todopia/server/internal/api/statsapi"
	"todopia/server/internal/api/syncapi"
	"todopia/server/internal/api/weatherapi"
	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/config"
)

// Pinger reports whether a backing store is reachable.
type Pinger interface {
	Ping(ctx context.Context) error
}

// Deps are the collaborators handlers need.
type Deps struct {
	DB  Pinger
	Log *slog.Logger
	// Sessions authenticates requests; nil disables the session middleware.
	Sessions *session.Store
	// Secure marks the session cookie Secure (production).
	Secure bool
	// Sync mounts the sync endpoints when non-nil.
	Sync *syncapi.Deps
	// Auth mounts the /api/auth endpoints when non-nil.
	Auth *authapi.Deps
	// Push mounts the /api/push endpoints when non-nil.
	Push *pushapi.Deps
	// Covers mounts the /api/covers endpoints (the Unsplash proxy) when non-nil.
	Covers *coverapi.Deps
	// Weather mounts the /api/weather endpoints (forecast, place search) when non-nil.
	Weather *weatherapi.Deps
	// Attachments mounts the /api/attachments endpoints when non-nil (without a store they answer
	// 503 attachments_off).
	Attachments *attachmentapi.Deps
	// Life mounts the /api/life/photos endpoints (the life pages' pictures) when non-nil (without a store they answer
	// 503 attachments_off).
	Life *lifeapi.Deps
	// AndroidApps are served as /.well-known/assetlinks.json (TP_ANDROID_APP_LINKS, ADR 0044: the
	// Android App Link of the native OAuth redirect); none = the path is not served (404).
	AndroidApps []config.AndroidApp
	// IOSApps (TEAMID.bundle.id) are served as /.well-known/apple-app-site-association
	// (TP_IOS_APP_IDS, ADR 0047: the universal link and the web credentials of the native OAuth
	// redirect); none = the path is not served (404).
	IOSApps []string
	// Imports mounts the /api/import endpoints when non-nil.
	Imports *importapi.Deps
	// Calendars mounts the /api/calendars endpoints when non-nil (without the connect flow and the
	// loop they answer 503 calendars_off, Google's push 200).
	Calendars *calendarapi.Deps
	// Billing mounts the /api/billing endpoints when non-nil and billing is on (off, they answer 404).
	Billing *billingapi.Deps
	// Mail mounts the mails' one-click opt-outs (/api/mail/weekly/unsubscribe) when non-nil.
	Mail *mailapi.Deps
	// Stats mounts POST /api/e, the browser's analytics collector (funnel analytics spec §5.2), and
	// GET /try/<code> and /lifetime/<code>, the social posts' short links (§5.9), when non-nil.
	Stats *statsapi.Deps
	// Assistants mounts the AI assistants' authorization server (/.well-known/oauth-*, /oauth/*) and the consent
	// page's API (/api/assistants/requests/*) when non-nil, and /mcp, their tools, when its Tools is set.
	Assistants *mcpapi.Deps
}

// New returns the root handler.
func New(d Deps) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", health(d))
	if len(d.AndroidApps) > 0 {
		mux.HandleFunc("GET /.well-known/assetlinks.json", assetLinks(d.AndroidApps))
	}
	if len(d.IOSApps) > 0 {
		mux.HandleFunc("GET /.well-known/apple-app-site-association", appleAppSiteAssociation(d.IOSApps))
	}
	if d.Sync != nil {
		syncapi.Register(mux, *d.Sync)
	}
	if d.Auth != nil {
		authapi.Register(mux, *d.Auth)
	}
	if d.Push != nil {
		pushapi.Register(mux, *d.Push)
	}
	if d.Covers != nil {
		coverapi.Register(mux, *d.Covers)
	}
	if d.Weather != nil {
		weatherapi.Register(mux, *d.Weather)
	}
	if d.Attachments != nil {
		attachmentapi.Register(mux, *d.Attachments)
	}
	if d.Life != nil {
		lifeapi.Register(mux, *d.Life)
	}
	if d.Imports != nil {
		importapi.Register(mux, *d.Imports)
	}
	if d.Calendars != nil {
		calendarapi.Register(mux, *d.Calendars)
	}
	if d.Billing != nil {
		billingapi.Register(mux, *d.Billing)
	}
	if d.Mail != nil {
		mailapi.Register(mux, *d.Mail)
	}
	if d.Stats != nil {
		statsapi.Register(mux, *d.Stats)
	}
	if d.Assistants != nil {
		mcpapi.Register(mux, *d.Assistants)
	}
	var h http.Handler = mux
	if d.Sessions != nil {
		h = session.Middleware(d.Sessions, d.Secure)(h)
	}
	if d.Assistants != nil && d.Assistants.Tools != nil {
		// /mcp answers an assistant's access token only, outside the session middleware (which reads any bearer as a
		// session token); everything else goes through the wrapped mux as before.
		outer := http.NewServeMux()
		outer.Handle("/mcp", mcpapi.MCP(*d.Assistants))
		outer.Handle("/", h)
		h = outer
	}
	return visitor(h)
}

// visitor puts the request's browser (address and User-Agent) in its context, so a funnel goal the
// request causes (a sign-up, a checkout) joins that browser's Umami session (funnel analytics spec §5.2).
func visitor(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		v := funnel.Visitor{IP: authapi.ClientIP(r), UserAgent: r.UserAgent()}
		next.ServeHTTP(w, r.WithContext(funnel.WithVisitor(r.Context(), v)))
	})
}

// assetLinks serves the Digital Asset Links statement list that verifies the apps' App Links
// (https://developers.google.com/digital-asset-links/v1/getting-started): every app may handle every
// URL of this site.
func assetLinks(apps []config.AndroidApp) http.HandlerFunc {
	type target struct {
		Namespace    string   `json:"namespace"`
		PackageName  string   `json:"package_name"`
		Fingerprints []string `json:"sha256_cert_fingerprints"`
	}
	type statement struct {
		Relation []string `json:"relation"`
		Target   target   `json:"target"`
	}
	list := make([]statement, 0, len(apps))
	for _, a := range apps {
		list = append(list, statement{
			Relation: []string{"delegate_permission/common.handle_all_urls"},
			Target:   target{Namespace: "android_app", PackageName: a.Package, Fingerprints: a.Fingerprints},
		})
	}
	body, err := json.Marshal(list)
	if err != nil { // unreachable: plain strings
		panic(err)
	}
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "public, max-age=300")
		_, _ = w.Write(body)
	}
}

// nativeReturnPath is the https target of a native OAuth sign-in (TP_NATIVE_REDIRECT_URI in prod,
// authapi's static landing page): the one path the iOS apps open as a universal link.
const nativeReturnPath = "/api/auth/oauth/native"

// appleAppSiteAssociation serves the Apple App Site Association file
// (https://developer.apple.com/documentation/xcode/supporting-associated-domains): applinks opens
// the apps for the native OAuth return path only (the landing page's link), and webcredentials lets
// ASWebAuthenticationSession complete on that https callback (iOS 17.4+). Apple's CDN fetches it
// over https without following redirects and wants application/json.
func appleAppSiteAssociation(apps []string) http.HandlerFunc {
	type component struct {
		Path string `json:"/"`
	}
	type detail struct {
		AppIDs     []string    `json:"appIDs"`
		Components []component `json:"components"`
	}
	type file struct {
		AppLinks struct {
			Details []detail `json:"details"`
		} `json:"applinks"`
		WebCredentials struct {
			Apps []string `json:"apps"`
		} `json:"webcredentials"`
	}
	var f file
	f.AppLinks.Details = []detail{{AppIDs: apps, Components: []component{{Path: nativeReturnPath}}}}
	f.WebCredentials.Apps = apps
	body, err := json.Marshal(f)
	if err != nil { // unreachable: plain strings
		panic(err)
	}
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "public, max-age=300")
		_, _ = w.Write(body)
	}
}
