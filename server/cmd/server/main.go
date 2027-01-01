// Command server is the long-lived todopia HTTP server.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata" // IANA zones for planner timezone validation, independent of the host

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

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
	"todopia/server/internal/api/router"
	"todopia/server/internal/api/statsapi"
	"todopia/server/internal/api/syncapi"
	"todopia/server/internal/api/weatherapi"
	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/assistants/tools"
	"todopia/server/internal/billing"
	"todopia/server/internal/billing/lifecycle"
	"todopia/server/internal/calendars/connect"
	"todopia/server/internal/calendars/google"
	"todopia/server/internal/calendars/icloud"
	"todopia/server/internal/calendars/link"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/calendars/syncer"
	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/imports/pull"
	importrun "todopia/server/internal/imports/run"
	"todopia/server/internal/notify/device"
	"todopia/server/internal/notify/loop"
	"todopia/server/internal/notify/queue"
	"todopia/server/internal/notify/weekly"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/planner/settings"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db"
	tplog "todopia/server/internal/platform/log"
	"todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/metno"
	"todopia/server/internal/platform/msgraph"
	"todopia/server/internal/platform/places"
	"todopia/server/internal/platform/push"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/rates"
	"todopia/server/internal/platform/safehttp"
	"todopia/server/internal/platform/secretbox"
	"todopia/server/internal/platform/site"
	"todopia/server/internal/platform/umami"
	"todopia/server/internal/platform/unsplash"
	"todopia/server/internal/sync/attachments"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
	"todopia/server/internal/sync/hub"
	"todopia/server/internal/sync/lifephotos"
)

// hubBufferFrames is the per-subscriber delta buffer; a subscriber that falls
// further behind is disconnected and catches up on reconnect.
const hubBufferFrames = 256

const shutdownGrace = 10 * time.Second

// tillCheck bounds the look at Dodo's products at start; an outage of Dodo's holds nothing up longer.
const tillCheck = 10 * time.Second

// statsDrain is how long a stop waits for queued analytics events (funnel analytics spec §5.2).
const statsDrain = 2 * time.Second

// publicHost is origin's host (todopia.app), the hostname Umami counts the events under.
func publicHost(origin string) string {
	u, err := url.Parse(origin)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// pushSendTimeout bounds one Web Push request (spec §5.6).
const pushSendTimeout = 10 * time.Second

// newPushSender picks the capture file when it is set (dev and e2e, A38; it wins over keys so e2e
// can run both), else Web Push with the VAPID keys. Call it only when cfg.PushOn(). config.Load
// already refuses TP_PUSH_CAPTURE_FILE when TP_ENV=prod; the check here makes it visible that the
// capture never runs in production.
func newPushSender(cfg config.Config) (push.Sender, error) {
	if cfg.PushCaptureFile != "" {
		if cfg.Env == "prod" {
			return nil, errors.New("push: the capture sender must not run when TP_ENV=prod")
		}
		return push.NewCapture(cfg.PushCaptureFile), nil
	}
	return push.NewWebPush(push.VAPID{Public: cfg.VAPIDPublic, Private: cfg.VAPIDPrivate, Subject: cfg.VAPIDSubject}, nil), nil
}

// providerConstructors builds each supported OAuth provider (production endpoints).
var providerConstructors = map[string]func(id, secret, redirect string, ep *oauth.Endpoints) oauth.Provider{
	"google":   oauth.NewGoogle,
	"github":   oauth.NewGitHub,
	"linkedin": oauth.NewLinkedIn,
}

// newProviders builds the configured providers of a site; each redirects back to
// {its origin}/api/auth/oauth/{name}/callback. A site without OAuth has none (ADR 0111).
func newProviders(cfg config.Config, s site.Site) map[string]oauth.Provider {
	out := make(map[string]oauth.Provider, len(cfg.OAuth))
	if !s.OAuth {
		return out
	}
	for name, c := range cfg.OAuth {
		out[name] = providerConstructors[name](c.ID, c.Secret, s.Origin+"/api/auth/oauth/"+name+"/callback", nil)
	}
	return out
}

// calendarHTTPTimeout bounds one request to Google's Calendar API or token endpoint.
const calendarHTTPTimeout = 30 * time.Second

// microsoftHTTPTimeout bounds one request to Microsoft's sign-in or to Microsoft Graph.
const microsoftHTTPTimeout = 60 * time.Second

// newCalendars builds external calendars (ADR 0045, ADR 0084) when they are on (a token key): the jobs loop and the
// connect flow of each site (Google returns to the address the person came from) with the services cfg has; nil, nil when off. TP_CALENDAR_GOOGLE_AUTH_BASE points Google's OAuth
// endpoints at a fake laid out as calendars/google/googletest's (/auth, /token, /revoke, /jwks, the base as the ID
// token's issuer). Push channels need an https public origin.
func newCalendars(cfg config.Config, pool *pgxpool.Pool, eng *engine.Engine, logger *slog.Logger) (*syncer.Loop, func(site.Site) *connect.Service, error) {
	if !cfg.CalendarsOn() {
		return nil, nil, nil
	}
	box, err := secretbox.New(cfg.Calendar.TokenKeys, cfg.Calendar.CurrentKey)
	if err != nil {
		return nil, nil, fmt.Errorf("calendar token key: %w", err)
	}
	links := link.New(nil)
	if base := cfg.Calendar.LinkBase; base != "" {
		links = link.New(&http.Client{Timeout: calendarHTTPTimeout, Transport: safehttp.FakeHost(base)})
	}
	var apple http.RoundTripper
	if base := cfg.Calendar.ICloudBase; base != "" {
		apple = safehttp.FakeHost(base)
	}
	cloud := icloud.New(apple)
	providers := map[string]provider.Provider{calendar.ProviderLink: links, calendar.ProviderICloud: cloud}
	cc := connect.Config{Pool: pool, Engine: eng, Box: box, Now: time.Now, Log: logger, Links: links, ICloud: cloud}
	if g, ok := cfg.OAuth["google"]; ok {
		client := &google.Client{HTTP: &http.Client{Timeout: calendarHTTPTimeout}, APIBase: google.DefaultAPIBase,
			TokenURL: google.DefaultTokenURL, RevokeURL: google.DefaultRevokeURL, ClientID: g.ID, ClientSecret: g.Secret}
		if cfg.Calendar.APIBase != "" {
			client.APIBase = cfg.Calendar.APIBase
		}
		cc.ClientID, cc.ClientSecret = g.ID, g.Secret
		if base := cfg.Calendar.AuthBase; base != "" {
			client.TokenURL, client.RevokeURL = base+"/token", base+"/revoke"
			cc.AuthURL, cc.TokenURL, cc.Issuer, cc.JWKSURL = base+"/auth", base+"/token", base, base+"/jwks"
		}
		providers[calendar.ProviderGoogle] = &google.Provider{Client: client, Now: time.Now}
	}
	public := ""
	if strings.HasPrefix(cfg.PublicOrigin, "https://") {
		public = cfg.PublicOrigin
	}
	l := &syncer.Loop{S: &syncer.Syncer{Pool: pool, Engine: eng, Box: box, Providers: providers, Now: time.Now, Log: logger},
		Public: public, Poll: cfg.Calendar.Poll}
	cc.Jobs = l
	return l, func(s site.Site) *connect.Service {
		c := cc
		if c.ClientID != "" {
			c.RedirectURL = s.Origin + "/api/calendars/google/callback"
		}
		return connect.New(c)
	}, nil
}

// reconcileRetry is how often a start whose billing reconcile met an unreachable database tries again.
const reconcileRetry = 10 * time.Second

// reconciler is billing's start-up reconcile (*billing.Service).
type reconciler interface {
	Reconcile(ctx context.Context) error
}

// pinger answers whether the database is reachable (*pgxpool.Pool).
type pinger interface {
	Ping(ctx context.Context) error
}

// reconcileBilling runs billing's reconcile at start (billing spec §5.2): every account's entitlement in line with
// the billing switch. A failure against a live database (the ping answers) is fatal (the start fails, release.sh's
// health check with it); with the database unreachable the server starts degraded, as it does without billing, and a
// goroutine tries again every `every` until it succeeds, until a failure meets a live database (logged as an error:
// the next start's reconcile is fatal then, so the operator sees it), or until ctx ends (a missing row reads as
// access meanwhile). wait blocks until that goroutine has stopped (at once when there is none).
func reconcileBilling(ctx context.Context, bill reconciler, db pinger, logger *slog.Logger, every time.Duration) (func(), error) {
	err := bill.Reconcile(ctx)
	if err == nil {
		return func() {}, nil
	}
	if db.Ping(ctx) == nil {
		return func() {}, fmt.Errorf("billing reconcile: %w", err)
	}
	logger.Warn("billing reconcile deferred: the database is unreachable", "err", err)
	done := make(chan struct{})
	go func() {
		defer close(done)
		t := time.NewTicker(every)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
			err := bill.Reconcile(ctx)
			switch {
			case err == nil:
				logger.Info("billing reconcile done")
				return
			case ctx.Err() != nil:
				return
			case db.Ping(ctx) == nil:
				logger.Error("billing reconcile failed against a live database; not retrying", "err", err)
				return
			default:
				logger.Warn("billing reconcile failed: the database is unreachable", "err", err)
			}
		}
	}()
	return func() { <-done }, nil
}

// billingDeps are the /api/billing routes' collaborators; with billing off nil (every path answers 404), or only
// the lifecycle mail's opt-out while TP_MAIL_PERSONAL_FROM is set (the links of mail already sent keep working).
func billingDeps(cfg config.Config, s site.Site, bill *billing.Service, limits *ratelimit.Limiter, logger *slog.Logger, pool *pgxpool.Pool) *billingapi.Deps {
	var unsub billingapi.Unsubscriber
	if cfg.MailPersonalFrom != "" {
		unsub = &lifecycle.Unsubscriber{DB: pool, Key: cfg.MailUnsubscribeKey}
	}
	if cfg.Billing == nil {
		if unsub == nil {
			return nil
		}
		return &billingapi.Deps{Limits: limits, Log: logger, Unsubscribe: unsub}
	}
	return &billingapi.Deps{Billing: bill, WebhookSecret: cfg.Billing.WebhookSecret, Limits: limits,
		PublicOrigin: s.Origin, Till: s.Till, DodoWebhook: cfg.Billing.Dodo != nil, PayFirst: bill.PayFirst(s.PayFirst), Secure: cfg.SecureCookies(), Log: logger, Now: time.Now, Unsubscribe: unsub}
}

// newLifecycle is the lifecycle mail loop (billing spec §5.8) when TP_MAIL_PERSONAL_FROM is set, else nil. It
// sends through the codes' sender with its own From and Reply-To; the codes never count against its cap.
func newLifecycle(cfg config.Config, pool *pgxpool.Pool, sender mail.Sender, bill *billing.Service, logger *slog.Logger) *lifecycle.Loop {
	if cfg.MailPersonalFrom == "" {
		return nil
	}
	return &lifecycle.Loop{Pool: pool, Mail: sender, Offers: bill,
		Envelope:     lifecycle.Envelope{From: cfg.MailPersonalFrom, ReplyTo: cfg.MailReplyTo},
		PublicOrigin: cfg.PublicOrigin, Key: cfg.MailUnsubscribeKey, DailyCap: cfg.MailLifecycleDailyCap,
		Now: time.Now, Log: logger}
}

// newWeekly is the weekly report loop (retention-email spec, Part 2) when a sender that delivers is configured, or in
// dev with the log sender (the e2e reads its capture); else nil (production on the log sender sends no report), and
// nil with TP_MAIL_WEEKLY=off whatever the sender.
func newWeekly(cfg config.Config, pool *pgxpool.Pool, sender mail.Sender, logger *slog.Logger) *weekly.Loop {
	if cfg.MailWeeklyOff || (!mail.Delivers(cfg) && cfg.Env != "dev") {
		return nil
	}
	return weekly.NewLoop(cfg, pool, sender, logger)
}

// version is the build's commit, set by deploy/release.sh (-X main.version=<sha>); "dev" otherwise.
// It names the app to MET Norway in the User-Agent.
var version = "dev"

// placeIndex loads the embedded city index once, on the first places request (~0.2 s, ~26 MB);
// a failed load is remembered, so every later call answers the same error.
var placeIndex = sync.OnceValues(places.Load)

func run(ctx context.Context, getenv func(string) string, stdout io.Writer) error {
	cfg, err := config.Load(getenv)
	if err != nil {
		return err
	}
	logger := tplog.New(stdout, cfg.LogLevel, cfg.Env)
	sender, err := mail.FromConfig(cfg, logger)
	if err != nil {
		return err
	}

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	ln, err := (&net.ListenConfig{}).Listen(ctx, "tcp", cfg.HTTPAddr)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	h := hub.New(hubBufferFrames)
	reg := entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes})
	eng := engine.New(pool, reg, h, time.Now).WithLogger(logger)
	// The queue is kept current whether or not push is on (spec §5.7): rows that come due while no
	// loop runs are skipped as late once one does.
	eng.OnApply((&queue.Queue{Now: time.Now, Log: logger}).Hook)
	// Funnel analytics (spec 2026-12-04-funnel-analytics-design.md): with no Umami configured the
	// sender is nil and nothing is sent, but activated_at is still kept (billing's e-mails read it).
	stats := umami.New(umami.Config{URL: cfg.Umami.URL, WebsiteID: cfg.Umami.WebsiteID, Hostname: publicHost(cfg.PublicOrigin)}, logger)
	defer stats.Close(statsDrain)
	funnelRec := funnel.New(pool, stats, logger, time.Now)
	sites := cfg.Sites()
	funnelRec.Hosts = make(map[string]string, len(sites))
	for _, s := range sites {
		funnelRec.Hosts[string(s.Key)] = publicHost(s.Origin)
	}
	eng.OnApply(funnelRec.Hook)
	// The AI assistants' action log (ADR 0072): a push carrying an actions.Meta (an assistant's write tool) is recorded
	// in its own transaction, so it can be undone; any other push only passes through.
	eng.OnApply(actions.NewRecorder(reg).Hook)
	calLoop, calConnectAt, err := newCalendars(cfg, pool, eng, logger)
	if err != nil {
		return err
	}
	devices := device.NewStore(pool, time.Now)
	var reminders *loop.Loop
	if cfg.PushOn() {
		pushSender, err := newPushSender(cfg)
		if err != nil {
			return err
		}
		deliver := &device.Deliverer{Store: devices, Transports: map[string]device.Transport{"webpush": device.WebPush(pushSender)}, Log: logger, Timeout: pushSendTimeout}
		reminders = loop.New(pool, deliver, time.Now, logger)
	}
	// The object store is built before anything serves (a bad TP_BLOB_* fails the start); the
	// deletion loop, the attachment and the life photo routes share it. Without it attachments are off.
	var store *blob.Store
	if cfg.Blob != nil {
		if store, err = blob.New(ctx, blob.Config{Endpoint: cfg.Blob.Endpoint, Region: cfg.Blob.Region, Bucket: cfg.Blob.Bucket,
			AccessKeyID: cfg.Blob.AccessKeyID, SecretAccessKey: cfg.Blob.SecretAccessKey, PublicEndpoint: cfg.Blob.PublicEndpoint}); err != nil {
			return fmt.Errorf("blob store: %w", err)
		}
	}
	sessions := session.NewStore(pool, time.Now)
	sessions.Log = logger
	life := syncapi.NewLifecycle()
	limits := ratelimit.New(time.Now)
	uploads := attachments.NewUploads(pool, eng, entity.Quota{Default: cfg.StorageQuotaBytes, Paid: cfg.StorageQuotaPaidBytes}, time.Now)
	// One copy of the day's rates and one keeper of photos for the pages and for the assistants' tools.
	dayRates := rates.New(rates.Options{URL: cfg.RatesURL, Log: logger})
	photos := lifephotos.New(pool, entity.Quota{Default: cfg.StorageQuotaBytes, Paid: cfg.StorageQuotaPaidBytes}, time.Now)
	var pictures tools.Pictures // nil without a store: an assistant's book has no cover then
	if store != nil {
		pictures = lifephotos.Links{Photos: photos, Store: store}
	}
	// One client each of the forecast and of Unsplash for the app and for the assistants' tools: they keep the answers and the
	// hour's allowance.
	forecast := metno.New(metno.Options{BaseURL: cfg.Metno.BaseURL, UserAgent: metno.UserAgent(version, cfg.PublicOrigin), Log: logger})
	coverPhotos := unsplash.New(unsplash.Config{AccessKey: cfg.Unsplash.AccessKey, APIBase: cfg.Unsplash.APIBase})
	toolDeps := tools.Deps{DB: pool, Engine: eng, Limits: limits, Log: logger, Now: time.Now, Rates: dayRates, Pictures: pictures, Places: placeIndex,
		Weather: forecast, Covers: coverPhotos, Uploads: uploads}
	if store != nil { // never a typed nil: without a store there are no attachments
		toolDeps.Files = store
	}
	secure := cfg.SecureCookies() // one rule for every site: config refuses a mix of schemes
	// Billing (ADR 0064): a new account's trial starts in its creation transaction, after its workspace. Its
	// FunnelRecorder (checkout, paid, refund) is the funnel's recorder (spec §8.4).
	billDeps := billing.Deps{Pool: pool, Engine: eng, Config: cfg.Billing, Now: time.Now, Log: logger, Funnel: funnelRec, Mail: sender}
	for _, s := range sites {
		if s.PayFirst {
			billDeps.PayFirstSite = s
		}
	}
	if cfg.Billing != nil {
		billDeps.Paddle = billing.PaddleClient(cfg.Billing)
		billDeps.Dodo = billing.DodoClient(cfg.Billing.Dodo)
	}
	bill := billing.New(billDeps)
	checkCtx, checked := context.WithTimeout(ctx, tillCheck)
	bill.CheckDodo(checkCtx)
	checked()
	// The AI assistants' grants (ADR 0071): revoked with the sessions by the account flows, served by api/mcpapi.
	grants := grant.NewStore(pool, time.Now)
	// The accounts as each site makes them (ADR 0111): its name and sender in the mail, its defaults for a new account.
	accountsAt := func(s site.Site) *account.Service {
		return account.New(account.Deps{
			Pool: pool, Sessions: sessions, Grants: grants, Codes: emailcode.New(pool, time.Now), Mail: sender, Limits: limits,
			Sockets: h, Site: s, Log: logger,
			CreateWorkspace: func(ctx context.Context, tx pgx.Tx, u uuid.UUID) (uuid.UUID, error) {
				ws, err := eng.CreatePersonalWorkspaceWithTx(ctx, tx, u, func(p *settings.Settings) {
					if s.LifePages {
						p.LifePages = settings.LifePagesOn
					}
				})
				if err != nil {
					return uuid.Nil, err
				}
				if s.PayFirst {
					return ws, bill.StartPayFirstTx(ctx, tx, u, ws)
				}
				return ws, bill.StartTx(ctx, tx, u, ws)
			},
			Created: func(ctx context.Context, userID uuid.UUID) {
				_ = funnelRec.SignedUp(ctx, userID)
				if bill.Enabled() {
					bill.Created(ctx, userID) // what was paid for before the account was made
				}
			},
		})
	}
	if calLoop != nil {
		eng.OnApply(syncer.Hook)
	}
	// After every OnApply hook, before serving: the reconcile's writes run them as any system write does. A deferred
	// retry stops before the pool closes.
	reconcileCtx, stopReconcile := context.WithCancel(ctx)
	waitReconcile, err := reconcileBilling(reconcileCtx, bill, pool, logger, reconcileRetry)
	defer func() { stopReconcile(); waitReconcile() }()
	if err != nil {
		return err
	}
	if cfg.DevAccount != nil {
		if err := ensureDevAccount(ctx, *cfg.DevAccount, accountsAt(sites[0]), sessions, bill, eng, logger); err != nil {
			return err
		}
	}
	// One whole handler tree per site, each closed over its own address (ADR 0111): no part of a tree can compare with, or
	// build, another site's. What is shared is what has no address: the stores, the engine, the hub, the limits.
	treeOf := func(s site.Site, first bool) http.Handler {
		siteTools := toolDeps
		if s.Key != site.Todopia {
			siteTools.Name = tools.Name{Product: s.Name, Host: publicHost(s.Origin)}
		}
		attachmentDeps := &attachmentapi.Deps{Uploads: uploads, DB: pool, Now: time.Now, Limits: limits, PublicOrigin: s.Origin, Log: logger}
		lifeDeps := &lifeapi.Deps{Rates: dayRates, Photos: photos, DB: pool, Now: time.Now, Limits: limits, PublicOrigin: s.Origin, Log: logger}
		if store != nil { // never a typed nil: a nil Store answers 503 attachments_off
			attachmentDeps.Store, lifeDeps.Store = store, store
		}
		imports := &importapi.Deps{
			Runner: &importrun.Runner{Pool: pool, Engine: eng, Now: time.Now, Log: logger}, Engine: eng,
			DB: pool, Now: time.Now, Limits: limits, PublicOrigin: s.Origin, Log: logger, Funnel: funnelRec,
		}
		if ms := cfg.Microsoft; ms.On() { // else the import screen offers no Microsoft To Do (never a typed nil)
			graph := &msgraph.Client{HTTP: &http.Client{Timeout: microsoftHTTPTimeout}, ClientID: ms.ClientID, ClientSecret: ms.ClientSecret,
				AuthBase: ms.AuthBase, GraphBase: ms.GraphBase}
			imports.Microsoft = pull.New(graph, s.Origin+"/api/import/microsoft-todo/callback", 0, logger)
		}
		syncDeps := &syncapi.Deps{Engine: eng, Hub: h, Sessions: sessions, PublicOrigin: s.Origin, Log: logger, Life: life, Limits: limits}
		// Always mounted: without calendars every route answers 503 calendars_off (never a typed nil).
		calendarDeps := &calendarapi.Deps{Engine: eng, DB: pool, Now: time.Now, Limits: limits, PublicOrigin: s.Origin, Log: logger}
		if calLoop != nil {
			calendarDeps.Connect, calendarDeps.Jobs = calConnectAt(s), calLoop
			syncDeps.OnConnect = calLoop.OnConnect
		}
		d := router.Deps{
			DB: pool, Log: logger,
			Sessions: sessions, Secure: secure,
			Sync: syncDeps,
			Auth: &authapi.Deps{
				Account: accountsAt(s), Providers: newProviders(cfg, s), Limits: limits,
				PublicOrigin: s.Origin, Secure: secure, Log: logger,
				Attachments: store != nil, Calendars: cfg.CalendarProviders(), Trial: cfg.Billing != nil && !bill.PayFirst(s.PayFirst),
				StorageQuota: cfg.StorageQuotaBytes, StoragePaidQuota: cfg.StorageQuotaPaidBytes,
			},
			// Always mounted: without keys /api/push/key answers 404 push_disabled.
			Push: &pushapi.Deps{Store: devices, PublicKey: cfg.VAPIDPublic, Limits: limits, PublicOrigin: s.Origin, Log: logger},
			Covers: &coverapi.Deps{
				Unsplash: coverPhotos,
				Limits:   limits, PublicOrigin: s.Origin, Log: logger, Now: time.Now,
			},
			// Always mounted: no key, no database; the place index loads on the first places request. One copy of MET's
			// forecasts for every site: they are asked for in todopia's name.
			Weather: &weatherapi.Deps{Metno: forecast, Places: placeIndex, Limits: limits, Log: logger, Now: time.Now},
			// Always mounted: without a store every route answers 503 attachments_off.
			Attachments: attachmentDeps,
			Life:        lifeDeps,
			Imports:     imports,
			Calendars:   calendarDeps,
			Billing:     billingDeps(cfg, s, bill, limits, logger, pool),
			Mail:        &mailapi.Deps{Engine: eng, DB: pool, Key: cfg.MailUnsubscribeKey, Limits: limits, Log: logger},
			// Always mounted: with Umami off it answers 204 and sends nothing.
			Stats: &statsapi.Deps{Tracker: funnelRec.At(publicHost(s.Origin)), Limits: limits, Log: logger},
			// Always mounted: the assistants' authorization server, the consent page's API and /mcp, their tools (which
			// write through the engine as the person).
			Assistants: &mcpapi.Deps{Grants: grants, Origin: s.Origin, Name: s.Name, DB: pool, Limits: limits, Log: logger, Now: time.Now,
				Engine: eng, Activation: funnelRec,
				Tools: tools.NewServer(siteTools)},
		}
		if first { // the phone apps are todopia's: their links and their native sign-in are its address's alone
			d.AndroidApps, d.IOSApps, d.Auth.NativeRedirect = cfg.AndroidApps, cfg.IOSApps, cfg.NativeRedirect
		}
		return router.New(d)
	}
	trees := make([]http.Handler, len(sites))
	for i, s := range sites {
		trees[i] = treeOf(s, i == 0)
	}
	srv := &http.Server{
		Handler:           site.Handler(sites, trees),
		ReadHeaderTimeout: 5 * time.Second,
	}

	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.Serve(ln) }()
	logger.Info("listening", "addr", ln.Addr().String())

	// The loop's context is its own: it stops after the WebSockets, not with the signal.
	loopCtx, stopLoop := context.WithCancel(context.Background())
	defer stopLoop()
	loopDone := make(chan struct{})
	if reminders != nil {
		go func() {
			defer close(loopDone)
			_ = reminders.Run(loopCtx)
		}()
		logger.Info("reminder loop started", "capture", cfg.PushCaptureFile != "")
	} else {
		close(loopDone)
		logger.Info("push is off: no VAPID keys and no capture file")
	}
	// The object deletion loop (A10, A37) runs whenever the store is configured; without it attachments
	// are off and nothing is enqueued.
	blobsDone := make(chan struct{})
	if store != nil {
		blobs := attachments.NewLoop(pool, store, logger, time.Now)
		go func() {
			defer close(blobsDone)
			_ = blobs.Run(loopCtx)
		}()
		logger.Info("blob deletion loop started")
	} else {
		close(blobsDone)
		logger.Info("attachments are off: no TP_BLOB_* settings")
	}

	// The calendars loop (ADR 0045) runs when calendars are on.
	calDone := make(chan struct{})
	if calLoop != nil {
		go func() {
			defer close(calDone)
			_ = calLoop.Run(loopCtx)
		}()
		logger.Info("calendar loop started", "providers", cfg.CalendarProviders(), "push", calLoop.Public != "", "poll", cfg.Calendar.Poll)
	} else {
		close(calDone)
		logger.Info("calendars are off: no TP_CALENDAR_TOKEN_KEY")
	}

	// The lifecycle mail loop (billing spec §5.8) runs when TP_MAIL_PERSONAL_FROM is set.
	mailDone := make(chan struct{})
	if lc := newLifecycle(cfg, pool, sender, bill, logger); lc != nil {
		go func() {
			defer close(mailDone)
			_ = lc.Run(loopCtx)
		}()
		logger.Info("lifecycle mail loop started", "daily_cap", cfg.MailLifecycleDailyCap)
	} else {
		close(mailDone)
		logger.Info("lifecycle mail is off: no TP_MAIL_PERSONAL_FROM")
	}

	// The weekly report loop runs with a real mail sender, and in dev with the log sender.
	weeklyDone := make(chan struct{})
	if wl := newWeekly(cfg, pool, sender, logger); wl != nil {
		go func() {
			defer close(weeklyDone)
			_ = wl.Run(loopCtx)
		}()
		logger.Info("weekly report loop started", "daily_cap", cfg.MailWeeklyDailyCap)
	} else {
		close(weeklyDone)
		if cfg.MailWeeklyOff {
			logger.Info("weekly report is off: TP_MAIL_WEEKLY=off")
		} else {
			logger.Info("weekly report is off: no mail sender (the log sender runs it only in dev)")
		}
	}

	// The cancel outbox (account deletion → an immediate cancel at Paddle) is drained while billing is on.
	cancelsDone := make(chan struct{})
	if bill.Enabled() {
		go func() {
			defer close(cancelsDone)
			bill.RunCancels(loopCtx)
		}()
	} else {
		close(cancelsDone)
	}

	select {
	case err := <-serveErr:
		return err
	case <-ctx.Done():
	}

	logger.Info("shutting down")
	shutCtx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
	defer cancel()
	// Hijacked WebSockets are invisible to srv.Shutdown: close them first and
	// wait for their handlers so nothing uses the pool after it is closed.
	if err := life.Shutdown(shutCtx); err != nil {
		logger.Warn("websockets did not close in time", "err", err)
	}
	// The reminder loop finishes its sends in flight while the HTTP server drains; rows it claimed
	// and did not finalize are claimed again after their lease (A14).
	stopLoop()
	shutErr := srv.Shutdown(shutCtx)
	select {
	case <-loopDone:
	case <-shutCtx.Done():
		logger.Warn("reminder loop did not stop in time")
	}
	select {
	case <-blobsDone:
	case <-shutCtx.Done():
		logger.Warn("blob deletion loop did not stop in time")
	}
	select {
	case <-calDone:
	case <-shutCtx.Done():
		logger.Warn("calendar loop did not stop in time")
	}
	select {
	case <-mailDone:
	case <-shutCtx.Done():
		logger.Warn("lifecycle mail loop did not stop in time")
	}
	select {
	case <-weeklyDone:
	case <-shutCtx.Done():
		logger.Warn("weekly report loop did not stop in time")
	}
	select {
	case <-cancelsDone:
	case <-shutCtx.Done():
		logger.Warn("billing cancel loop did not stop in time")
	}
	if shutErr != nil {
		return fmt.Errorf("shutdown: %w", shutErr)
	}
	return nil
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Getenv, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		stop()
		os.Exit(1)
	}
}
