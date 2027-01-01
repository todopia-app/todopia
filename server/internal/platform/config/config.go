// Package config loads process configuration from environment variables.
package config

import (
	"bytes"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/mail"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/platform/site"
)

// Config is the validated process configuration.
type Config struct {
	Env          string
	HTTPAddr     string
	DatabaseURL  string
	LogLevel     slog.Level
	PublicOrigin string
	// ChillOrigin is the address of the second site, Chill Planner (TP_CHILL_ORIGIN, ADR 0111); "" = this server is one
	// site, TP_PUBLIC_ORIGIN's. ChillMailFrom is its mail's From (TP_CHILL_MAIL_FROM, required with it in prod).
	ChillOrigin, ChillMailFrom string
	// ChillResendAPIKey is the Resend account that holds the second site's domain (TP_CHILL_RESEND_API_KEY); "" = its mail goes
	// the way of all mail.
	ChillResendAPIKey string

	// MailFrom is the sender address of every email. Required in prod (except with TP_MAIL_LOG alone).
	MailFrom string
	// ResendAPIKey selects the Resend sender, after SES. Prod needs SES, Resend, SMTP or MailLog.
	ResendAPIKey string
	// SESRegion, SESAccessKeyID and SESSecretAccessKey select the Amazon SES sender (TP_SES_*): all
	// three or none. SES is picked before Resend.
	SESRegion, SESAccessKeyID, SESSecretAccessKey string
	// SMTP selects the SMTP sender (TP_SMTP_*, a self-host's mail relay); SMTPOn reports whether it is
	// set. It is picked after SES and Resend.
	SMTP SMTP
	// MailLog allows the log sender when TP_ENV=prod (TP_MAIL_LOG=true: a first self-host run
	// before any mail account exists; the sign-in codes then appear in the server's log).
	MailLog bool
	// MailCaptureFile makes the dev log sender append each message as a JSON line.
	MailCaptureFile string
	// OAuth holds the configured providers (keys google, github, linkedin);
	// a provider is present only when both its client id and secret are set.
	OAuth map[string]OAuthClient
	// Unsplash is the cover photo search (spec task cover B6); an empty key = not configured.
	Unsplash Unsplash
	// Metno is the MET Norway forecast API of the weather feature (no key).
	Metno Metno
	// RatesURL is where the exchange rates of the Money page come from (TP_RATES_URL, default Frankfurter's v2/rates);
	// empty = switched off (TP_RATES_URL=off).
	RatesURL string
	// Umami is the self-hosted analytics the funnel events go to (funnel analytics spec §5.6);
	// the zero value = off.
	Umami Umami
	// NativeRedirect is where a native client's OAuth sign-in returns (TP_NATIVE_REDIRECT_URI, ADR
	// 0038); empty turns native OAuth sign-in off. In prod it is https on the TP_PUBLIC_ORIGIN host
	// (a verified Android App Link, https://todopia.app/api/auth/oauth/native); in dev a custom
	// scheme such as com.todopia.app:/oauth is allowed too.
	NativeRedirect string
	// AndroidApps are the apps /.well-known/assetlinks.json names (TP_ANDROID_APP_LINKS, ADR 0044);
	// empty = the file is not served.
	AndroidApps []AndroidApp
	// IOSApps are the app ids (TEAMID.bundle.id) /.well-known/apple-app-site-association names
	// (TP_IOS_APP_IDS, ADR 0047: the universal link and the web credentials of the native OAuth
	// return); empty = the file is not served.
	IOSApps []string

	// VAPIDPublic, VAPIDPrivate and VAPIDSubject are the Web Push identity (TP_VAPID_*): all three or
	// none; required in prod.
	VAPIDPublic, VAPIDPrivate, VAPIDSubject string
	// PushCaptureFile makes push sends append JSON lines to this file instead of reaching a push
	// service (dev and e2e; refused in prod).
	PushCaptureFile string

	// Blob is the attachment object store (TP_BLOB_*): all five values or none; nil means attachments
	// are off. Required in prod.
	Blob *Blob
	// StorageQuotaBytes is each user's attachment quota (TP_STORAGE_QUOTA_BYTES, default 1 GiB): the
	// trial's, and every account's without an entitlement row.
	StorageQuotaBytes int64
	// StorageQuotaPaidBytes is the attachment quota of an account with Pro, Lifetime or Unlimited
	// (TP_STORAGE_QUOTA_PAID_BYTES, default 10 GiB; billing spec §5.3). A per-user override wins over both.
	StorageQuotaPaidBytes int64

	// Calendar is the external calendars' configuration (ADR 0045).
	Calendar Calendar

	// Microsoft is the app registered with Microsoft (TP_MICROSOFT_*), used to read what a person allows through
	// Microsoft Graph (the Microsoft To Do import); it is no sign-in to todopia. Without an id it is off.
	Microsoft Microsoft

	// Billing is Paddle billing (billing spec §5.12, ADR 0064); nil = billing off (self-host: every account
	// UNLIMITED). On iff the three secrets TP_PADDLE_API_KEY, TP_PADDLE_WEBHOOK_SECRET and TP_PADDLE_CLIENT_TOKEN
	// are set; TP_ENV=prod with billing off needs TP_BILLING=off.
	Billing *Billing
	// MailPersonalFrom is the From of the personal and lifecycle mail (TP_MAIL_PERSONAL_FROM, e.g.
	// "Dima from todopia <…>", the owner's own address); empty = that mail is off.
	MailPersonalFrom string
	// MailReplyTo is their Reply-To (TP_MAIL_REPLY_TO, e.g. hello@todopia.app); empty = none.
	MailReplyTo string
	// MailLifecycleDailyCap caps the lifecycle mail sent a day (TP_MAIL_LIFECYCLE_DAILY_CAP, default 60; 0 = no cap).
	MailLifecycleDailyCap int
	// MailWeeklyDailyCap caps the weekly reports sent a UTC day (TP_MAIL_WEEKLY_DAILY_CAP, default 30; 0 = no cap):
	// with the lifecycle mail's 60 it leaves the sign-in codes room on Resend's free 100 a day.
	MailWeeklyDailyCap int
	// MailWeeklyOff is TP_MAIL_WEEKLY=off: no weekly report loop (TP_MAIL_WEEKLY = on, the default, | off). Hosted
	// deploys keep it off until the owner has seen his own report (`worker weekly-report`).
	MailWeeklyOff bool
	// MailUnsubscribeKey signs the lifecycle mail's one-click opt-out links (TP_MAIL_UNSUBSCRIBE_KEY: at least 32
	// random bytes in base64, `openssl rand -base64 32`); required with TP_MAIL_PERSONAL_FROM. Rotating it voids
	// the links of the mail already sent.
	MailUnsubscribeKey SecretKey

	// DevAccount is the account every dev stand holds (TP_DEV_ACCOUNT_*, ADR 0087); nil = none. Refused when
	// TP_ENV=prod and on a public origin that is not loopback.
	DevAccount *DevAccount
}

// SecretKey is a key whose formatted and JSON forms show only set / unset.
type SecretKey []byte

func (k SecretKey) shown() string {
	if len(k) == 0 {
		return "unset"
	}
	return "set"
}

// Format implements fmt.Formatter for every verb: set / unset, never the key.
func (k SecretKey) Format(f fmt.State, _ rune) { _, _ = fmt.Fprint(f, k.shown()) }

// MarshalJSON keeps the key out of JSON.
func (k SecretKey) MarshalJSON() ([]byte, error) { return json.Marshal(k.shown()) }

// Billing configures Paddle (billing spec §5.12). Its formatted and JSON forms show the secrets only as set /
// unset; the client token is public (the browser's Paddle.js gets it), the prices and the product are ids.
type Billing struct {
	// Env is Paddle's environment (TP_PADDLE_ENV): sandbox (the default in dev) or production (required in prod,
	// where sandbox is refused).
	Env string
	// APIKey (TP_PADDLE_API_KEY) and WebhookSecret (TP_PADDLE_WEBHOOK_SECRET) are secrets.
	APIKey, WebhookSecret string
	// ClientToken is Paddle.js's client-side token (TP_PADDLE_CLIENT_TOKEN).
	ClientToken string
	// PriceMonthly, PriceYearly (TP_PADDLE_PRICE_MONTHLY / _YEARLY: the subscriptions still renewing, no longer sold),
	// PriceYearPass (TP_PADDLE_PRICE_YEAR_PASS: the one-time year pass, ADR 0088) and LifetimeProduct
	// (TP_PADDLE_LIFETIME_PRODUCT) are Paddle ids, required when billing is on.
	PriceMonthly, PriceYearly, PriceYearPass, LifetimeProduct string
	// PriceChill is the one-time price of Chill (TP_PADDLE_PRICE_CHILL, ADR 0110); "" = Chill is not sold.
	PriceChill string
	// Dodo is the till of Chill Planner's site (TP_DODO_*, ADR 0113); nil = that site sells nothing.
	Dodo *Dodo
	// TrialDays is the trial's length (TP_TRIAL_DAYS, default 14, 1–365).
	TrialDays int
	// APIBase overrides the environment's Paddle API base URL (TP_PADDLE_API_BASE; tests and e2e, refused in
	// prod); "" = the environment's own.
	APIBase string
}

// billingShown is Billing with its secrets shown as set / unset.
type billingShown struct {
	Env, APIKey, WebhookSecret, ClientToken, PriceMonthly, PriceYearly, PriceYearPass, LifetimeProduct, PriceChill string
	Dodo                                                                                                           *Dodo
	TrialDays                                                                                                      int
	APIBase                                                                                                        string
}

func (b Billing) shown() billingShown {
	state := func(v string) string {
		if v == "" {
			return "unset"
		}
		return "set"
	}
	return billingShown{b.Env, state(b.APIKey), state(b.WebhookSecret), b.ClientToken, b.PriceMonthly, b.PriceYearly,
		b.PriceYearPass, b.LifetimeProduct, b.PriceChill, b.Dodo, b.TrialDays, b.APIBase}
}

// Format implements fmt.Formatter for every verb: the secrets as set / unset, never their values.
func (b Billing) Format(f fmt.State, _ rune) {
	_, _ = fmt.Fprintf(f, "%+v", b.shown())
}

// MarshalJSON keeps the secrets out of JSON.
func (b Billing) MarshalJSON() ([]byte, error) { return json.Marshal(b.shown()) }

// defaultTrialDays is the trial's length when TP_TRIAL_DAYS is unset.
const defaultTrialDays = 14

// defaultLifecycleDailyCap is TP_MAIL_LIFECYCLE_DAILY_CAP's default, defaultWeeklyDailyCap TP_MAIL_WEEKLY_DAILY_CAP's.
const (
	defaultLifecycleDailyCap = 60
	defaultWeeklyDailyCap    = 30
)

// loadBilling reads the TP_PADDLE_* settings (billing spec §5.10, §5.12): the three secrets all set (on) or none
// (off, nil); on needs the prices and the product; TP_ENV=prod with billing off needs TP_BILLING=off. Errors never
// show a secret.
func loadBilling(getenv func(string) string, prod bool) (*Billing, []error) {
	b := &Billing{
		Env:    getenv("TP_PADDLE_ENV"),
		APIKey: getenv("TP_PADDLE_API_KEY"), WebhookSecret: getenv("TP_PADDLE_WEBHOOK_SECRET"), ClientToken: getenv("TP_PADDLE_CLIENT_TOKEN"),
		PriceMonthly: getenv("TP_PADDLE_PRICE_MONTHLY"), PriceYearly: getenv("TP_PADDLE_PRICE_YEARLY"), PriceYearPass: getenv("TP_PADDLE_PRICE_YEAR_PASS"),
		LifetimeProduct: getenv("TP_PADDLE_LIFETIME_PRODUCT"), PriceChill: getenv("TP_PADDLE_PRICE_CHILL"), TrialDays: defaultTrialDays,
	}
	explicitOff := false
	switch v := getenv("TP_BILLING"); v {
	case "":
	case "off":
		explicitOff = true
	default:
		return nil, []error{errors.New("TP_BILLING: must be off or unset")}
	}
	switch n := countSet(b.APIKey, b.WebhookSecret, b.ClientToken); {
	case n == 0 && prod && !explicitOff:
		return nil, []error{errors.New("TP_PADDLE_API_KEY, TP_PADDLE_WEBHOOK_SECRET and TP_PADDLE_CLIENT_TOKEN are required when TP_ENV=prod; set TP_BILLING=off to run without billing (self-host)")}
	case n == 0:
		return nil, nil
	case n < 3:
		return nil, []error{errors.New("TP_PADDLE_API_KEY, TP_PADDLE_WEBHOOK_SECRET and TP_PADDLE_CLIENT_TOKEN: set all three or none")}
	case explicitOff:
		return nil, []error{errors.New("TP_BILLING=off: unset TP_PADDLE_API_KEY, TP_PADDLE_WEBHOOK_SECRET and TP_PADDLE_CLIENT_TOKEN, or drop TP_BILLING")}
	}

	var errs []error
	switch {
	case b.Env == "" && prod:
		errs = append(errs, errors.New("TP_PADDLE_ENV is required when TP_ENV=prod and billing is on (production)"))
	case b.Env == "":
		b.Env = "sandbox"
	case b.Env != "sandbox" && b.Env != "production":
		errs = append(errs, errors.New("TP_PADDLE_ENV: must be sandbox or production"))
	case b.Env == "sandbox" && prod:
		errs = append(errs, errors.New("TP_PADDLE_ENV must be production when TP_ENV=prod (sandbox is for dev stands)"))
	}
	for _, r := range []struct{ key, v string }{
		{"TP_PADDLE_PRICE_MONTHLY", b.PriceMonthly}, {"TP_PADDLE_PRICE_YEARLY", b.PriceYearly}, {"TP_PADDLE_PRICE_YEAR_PASS", b.PriceYearPass},
		{"TP_PADDLE_LIFETIME_PRODUCT", b.LifetimeProduct},
	} {
		if r.v == "" {
			errs = append(errs, fmt.Errorf("%s is required when billing is on", r.key))
		}
	}
	if v := getenv("TP_TRIAL_DAYS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 365 {
			errs = append(errs, errors.New("TP_TRIAL_DAYS: must be a whole number of days from 1 to 365"))
		}
		b.TrialDays = n
	}
	if raw := getenv("TP_PADDLE_API_BASE"); raw != "" {
		u, err := url.Parse(raw)
		switch {
		case prod:
			errs = append(errs, errors.New("TP_PADDLE_API_BASE is not allowed when TP_ENV=prod"))
		case err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "":
			errs = append(errs, errors.New("TP_PADDLE_API_BASE: must be an absolute http(s) URL"))
		default:
			b.APIBase = strings.TrimSuffix(raw, "/")
		}
	}
	if len(errs) > 0 {
		return nil, errs
	}
	return b, nil
}

// Dodo configures Dodo Payments (ADR 0113). Its formatted and JSON forms show the secrets only as set / unset.
type Dodo struct {
	// Mode is TP_DODO_MODE: test (the default in dev) or live (required in prod, where test cards would open real accounts).
	Mode string
	// APIKey (TP_DODO_API_KEY) and WebhookSecret (TP_DODO_WEBHOOK_SECRET) are secrets.
	APIKey, WebhookSecret string
	// ProductChill and ProductYear are one-time products at their prices, ProductFull the "pay what you want" one whose
	// price each checkout sets (TP_DODO_PRODUCT_CHILL, _YEAR, _FULL).
	ProductChill, ProductYear, ProductFull string
	// APIBase overrides the mode's API (TP_DODO_API_BASE; tests and e2e, refused in prod).
	APIBase string
}

func (d Dodo) shown() map[string]string {
	state := func(v string) string {
		if v == "" {
			return "unset"
		}
		return "set"
	}
	return map[string]string{"Mode": d.Mode, "APIKey": state(d.APIKey), "WebhookSecret": state(d.WebhookSecret), "ProductChill": d.ProductChill,
		"ProductYear": d.ProductYear, "ProductFull": d.ProductFull, "APIBase": d.APIBase}
}

// Format implements fmt.Formatter for every verb: the secrets as set / unset, never their values.
func (d Dodo) Format(f fmt.State, _ rune) { _, _ = fmt.Fprint(f, d.shown()) }

// MarshalJSON keeps the secrets out of JSON.
func (d Dodo) MarshalJSON() ([]byte, error) { return json.Marshal(d.shown()) }

// loadDodo reads TP_DODO_*: all five of the key, the webhook's secret and the products, or none (nil). Live is said by name
// and never with a test key, nor test with a live one.
func loadDodo(getenv func(string) string, prod bool) (*Dodo, []error) {
	d := &Dodo{Mode: getenv("TP_DODO_MODE"), APIKey: getenv("TP_DODO_API_KEY"), WebhookSecret: getenv("TP_DODO_WEBHOOK_SECRET"),
		ProductChill: getenv("TP_DODO_PRODUCT_CHILL"), ProductYear: getenv("TP_DODO_PRODUCT_YEAR"), ProductFull: getenv("TP_DODO_PRODUCT_FULL")}
	switch countSet(d.APIKey, d.WebhookSecret, d.ProductChill, d.ProductYear, d.ProductFull) {
	case 0:
		if d.Mode != "" {
			return nil, []error{errors.New("TP_DODO_MODE: unset it, or set TP_DODO_API_KEY and the rest of TP_DODO_*")}
		}
		return nil, nil
	case 5:
	default:
		return nil, []error{errors.New("TP_DODO_API_KEY, TP_DODO_WEBHOOK_SECRET, TP_DODO_PRODUCT_CHILL, TP_DODO_PRODUCT_YEAR and TP_DODO_PRODUCT_FULL: set all five or none")}
	}
	var errs []error
	switch {
	case d.Mode == "" && prod:
		errs = append(errs, errors.New("TP_DODO_MODE is required when TP_ENV=prod and Dodo is on (live)"))
	case d.Mode == "":
		d.Mode = "test"
	case d.Mode != "test" && d.Mode != "live":
		errs = append(errs, errors.New("TP_DODO_MODE: must be test or live"))
	case d.Mode == "test" && prod:
		errs = append(errs, errors.New("TP_DODO_MODE must be live when TP_ENV=prod (test cards would open real accounts)"))
	}
	if other := map[string]string{"live": "dodo_test_", "test": "dodo_live_"}[d.Mode]; other != "" && strings.HasPrefix(d.APIKey, other) {
		errs = append(errs, fmt.Errorf("TP_DODO_API_KEY belongs to the other mode than TP_DODO_MODE=%s", d.Mode))
	}
	if secret, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(d.WebhookSecret, "whsec_")); err != nil || len(secret) == 0 {
		errs = append(errs, errors.New("TP_DODO_WEBHOOK_SECRET: must be whsec_ followed by base64, as Dodo shows it"))
	}
	if d.ProductChill == d.ProductYear || d.ProductYear == d.ProductFull || d.ProductChill == d.ProductFull {
		errs = append(errs, errors.New("TP_DODO_PRODUCT_CHILL, _YEAR and _FULL: must be three products"))
	}
	if raw := getenv("TP_DODO_API_BASE"); raw != "" {
		if prod {
			errs = append(errs, errors.New("TP_DODO_API_BASE is not allowed when TP_ENV=prod"))
		} else if base, err := apiBase("TP_DODO_API_BASE", raw, false); err != nil {
			errs = append(errs, err)
		} else {
			d.APIBase = base
		}
	}
	if len(errs) > 0 {
		return nil, errs
	}
	return d, nil
}

// loadLifecycleMail reads TP_MAIL_PERSONAL_FROM, TP_MAIL_REPLY_TO, TP_MAIL_UNSUBSCRIBE_KEY, the daily caps
// TP_MAIL_LIFECYCLE_DAILY_CAP and TP_MAIL_WEEKLY_DAILY_CAP and the weekly report's switch TP_MAIL_WEEKLY into cfg.
func loadLifecycleMail(cfg *Config, getenv func(string) string) []error {
	var errs []error
	cfg.MailPersonalFrom, cfg.MailReplyTo = getenv("TP_MAIL_PERSONAL_FROM"), getenv("TP_MAIL_REPLY_TO")
	for _, a := range []struct{ key, v string }{{"TP_MAIL_PERSONAL_FROM", cfg.MailPersonalFrom}, {"TP_MAIL_REPLY_TO", cfg.MailReplyTo}} {
		if a.v == "" {
			continue
		}
		if _, err := mail.ParseAddress(a.v); err != nil {
			errs = append(errs, fmt.Errorf("%s: must be an e-mail address, optionally with a name (Name <local@domain>)", a.key))
		}
	}
	for _, c := range []struct {
		key string
		def int
		dst *int
	}{
		{"TP_MAIL_LIFECYCLE_DAILY_CAP", defaultLifecycleDailyCap, &cfg.MailLifecycleDailyCap},
		{"TP_MAIL_WEEKLY_DAILY_CAP", defaultWeeklyDailyCap, &cfg.MailWeeklyDailyCap},
	} {
		*c.dst = c.def
		if v := getenv(c.key); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 0 {
				errs = append(errs, errors.New(c.key+": must be a whole number (0 = no cap)"))
			}
			*c.dst = n
		}
	}
	switch getenv("TP_MAIL_WEEKLY") {
	case "", "on":
	case "off":
		cfg.MailWeeklyOff = true
	default:
		errs = append(errs, errors.New("TP_MAIL_WEEKLY: must be on or off (empty = on)"))
	}
	if v := getenv("TP_MAIL_UNSUBSCRIBE_KEY"); v != "" {
		k, err := base64.StdEncoding.DecodeString(v)
		if err != nil || len(k) < 32 {
			errs = append(errs, errors.New("TP_MAIL_UNSUBSCRIBE_KEY: must be at least 32 random bytes in base64 (openssl rand -base64 32)"))
		}
		cfg.MailUnsubscribeKey = k
	} else if cfg.MailPersonalFrom != "" {
		errs = append(errs, errors.New("TP_MAIL_UNSUBSCRIBE_KEY is required with TP_MAIL_PERSONAL_FROM (it signs the opt-out links; make one with `openssl rand -base64 32`)"))
	}
	return errs
}

// Calendar configures external calendars (spec 2026-11-27, ADR 0045). Its formatted and JSON forms
// show the key ids, never a key.
type Calendar struct {
	// TokenKeys seal the refresh tokens (TP_CALENDAR_TOKEN_KEY: "id:base64" entries, comma-separated,
	// 32-byte keys, the first one current); empty = calendars off.
	TokenKeys  map[string][]byte
	CurrentKey string
	// Poll is the fixed fetch interval when there is no public push origin (TP_CALENDAR_POLL; default
	// 1m in dev, 0 in prod: the safety poll rules then).
	Poll time.Duration
	// APIBase and AuthBase point the Google client at a fake (TP_CALENDAR_GOOGLE_API_BASE,
	// TP_CALENDAR_GOOGLE_AUTH_BASE; dev and tests only); "" = Google's own.
	APIBase, AuthBase string
	// LinkBase makes a fake host answer for every calendar link, the link's path kept (TP_CALENDAR_LINK_BASE; dev and
	// tests only); "" = the links themselves.
	LinkBase string
	// ICloudBase does the same for iCloud's hosts (TP_CALENDAR_ICLOUD_BASE; dev and tests only).
	ICloudBase string
}

// keyIDs are the configured key ids, the current one first.
func (c Calendar) keyIDs() []string {
	ids := []string{}
	if c.CurrentKey != "" {
		ids = append(ids, c.CurrentKey)
	}
	rest := []string{}
	for id := range c.TokenKeys {
		if id != c.CurrentKey {
			rest = append(rest, id)
		}
	}
	slices.Sort(rest)
	return append(ids, rest...)
}

// Format implements fmt.Formatter for every verb: the key ids, never a key.
func (c Calendar) Format(f fmt.State, _ rune) {
	_, _ = fmt.Fprintf(f, "{TokenKeys:%v Poll:%v APIBase:%s AuthBase:%s}", c.keyIDs(), c.Poll, c.APIBase, c.AuthBase)
}

// MarshalJSON keeps the keys out of JSON.
func (c Calendar) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		TokenKeys         []string
		Poll              string
		APIBase, AuthBase string
	}{c.keyIDs(), c.Poll.String(), c.APIBase, c.AuthBase})
}

// CalendarsOn reports whether external calendars are on: there is a token key to seal their secrets.
func (c Config) CalendarsOn() bool { return len(c.Calendar.TokenKeys) > 0 }

// CalendarProviders are the calendar services this server can connect, in the order they are offered (ADR 0084):
// Google needs its OAuth client, iCloud and a calendar link only the token key.
func (c Config) CalendarProviders() []string {
	if !c.CalendarsOn() {
		return []string{}
	}
	if _, google := c.OAuth["google"]; google {
		return []string{"google", "icloud", "link"}
	}
	return []string{"icloud", "link"}
}

// Microsoft is the Microsoft app registration. Its formatted and JSON forms never show the secret.
type Microsoft struct {
	// ClientID and ClientSecret are the registration's (TP_MICROSOFT_CLIENT_ID, TP_MICROSOFT_CLIENT_SECRET): both or
	// neither; empty = off.
	ClientID, ClientSecret string
	// AuthBase and GraphBase point the client at a fake (TP_MICROSOFT_AUTH_BASE, TP_MICROSOFT_GRAPH_BASE; dev and tests
	// only); "" = Microsoft's own.
	AuthBase, GraphBase string
}

// On reports whether the registration is configured.
func (m Microsoft) On() bool { return m.ClientID != "" }

func (m Microsoft) secretState() string {
	if m.ClientSecret == "" {
		return "unset"
	}
	return "set"
}

// Format implements fmt.Formatter for every verb, so no verb prints the secret.
func (m Microsoft) Format(f fmt.State, _ rune) {
	_, _ = fmt.Fprintf(f, "{ClientID:%s ClientSecret:%s AuthBase:%s GraphBase:%s}", m.ClientID, m.secretState(), m.AuthBase, m.GraphBase)
}

// MarshalJSON keeps the secret out of JSON.
func (m Microsoft) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct{ ClientID, ClientSecret, AuthBase, GraphBase string }{m.ClientID, m.secretState(), m.AuthBase, m.GraphBase})
}

// SMTP is an SMTP relay. Its formatted and JSON forms never show the password.
type SMTP struct {
	Host string
	// Port is TP_SMTP_PORT, or 465 for TLS=implicit and 587 otherwise.
	Port     int
	Username string
	Password string
	TLS      string // starttls (default), implicit or none
}

func (s SMTP) passwordState() string {
	if s.Password == "" {
		return "unset"
	}
	return "set"
}

// Format implements fmt.Formatter for every verb: never the password.
func (s SMTP) Format(f fmt.State, _ rune) {
	_, _ = fmt.Fprintf(f, "{Host:%s Port:%d Username:%s Password:%s TLS:%s}", s.Host, s.Port, s.Username, s.passwordState(), s.TLS)
}

// MarshalJSON keeps the password out of JSON.
func (s SMTP) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Host     string
		Port     int
		Username string
		Password string
		TLS      string
	}{s.Host, s.Port, s.Username, s.passwordState(), s.TLS})
}

// SMTPOn reports whether the SMTP sender is configured (TP_SMTP_HOST set).
func (c Config) SMTPOn() bool { return c.SMTP.Host != "" }

// Sites are the sites this server answers as: TP_PUBLIC_ORIGIN's first, then Chill Planner when it is configured.
func (c Config) Sites() []site.Site {
	sites := []site.Site{site.NewTodopia(c.PublicOrigin)}
	if c.ChillOrigin != "" {
		sites = append(sites, site.NewChill(c.ChillOrigin, c.ChillMailFrom))
	}
	return sites
}

// loadChillSite reads TP_CHILL_ORIGIN and TP_CHILL_MAIL_FROM: an origin of its own host, of TP_PUBLIC_ORIGIN's scheme (one
// rule for the cookies of every site), and a sender, without which its codes would come from todopia.
func loadChillSite(cfg *Config, getenv func(string) string) []error {
	cfg.ChillOrigin, cfg.ChillMailFrom = getenv("TP_CHILL_ORIGIN"), getenv("TP_CHILL_MAIL_FROM")
	cfg.ChillResendAPIKey = getenv("TP_CHILL_RESEND_API_KEY")
	if cfg.ChillOrigin == "" {
		if cfg.ChillMailFrom != "" || cfg.ChillResendAPIKey != "" {
			return []error{errors.New("TP_CHILL_ORIGIN is required when TP_CHILL_MAIL_FROM or TP_CHILL_RESEND_API_KEY is set")}
		}
		return nil
	}
	var errs []error
	sites := cfg.Sites()
	first, second := sites[0], sites[1]
	switch {
	case !validOrigin(cfg.ChillOrigin) || !validOrigin(cfg.PublicOrigin):
		errs = append(errs, errors.New("TP_CHILL_ORIGIN: it and TP_PUBLIC_ORIGIN must be origins (scheme://host[:port], nothing after it)"))
	case strings.HasPrefix(cfg.ChillOrigin, "https://") != strings.HasPrefix(cfg.PublicOrigin, "https://"):
		errs = append(errs, errors.New("TP_CHILL_ORIGIN: must have TP_PUBLIC_ORIGIN's scheme"))
	case first.Host() == second.Host():
		errs = append(errs, errors.New("TP_CHILL_ORIGIN: must be another host than TP_PUBLIC_ORIGIN's"))
	case cfg.Env == "prod" && !strings.HasPrefix(cfg.ChillOrigin, "https://"):
		errs = append(errs, errors.New("TP_CHILL_ORIGIN: must be https when TP_ENV=prod"))
	}
	if cfg.ChillMailFrom == "" {
		if cfg.ChillResendAPIKey != "" {
			errs = append(errs, errors.New("TP_CHILL_MAIL_FROM is required with TP_CHILL_RESEND_API_KEY"))
		}
		if cfg.Env == "prod" {
			errs = append(errs, errors.New("TP_CHILL_MAIL_FROM is required with TP_CHILL_ORIGIN when TP_ENV=prod"))
		}
		cfg.ChillMailFrom = "Chill Planner <noreply@localhost>"
	} else if _, err := mail.ParseAddress(cfg.ChillMailFrom); err != nil {
		errs = append(errs, errors.New("TP_CHILL_MAIL_FROM: must be an e-mail address, optionally with a name (Name <local@domain>)"))
	}
	return errs
}

// SecureCookies reports whether session cookies are marked Secure: when the public origin is https.
// Production is https; a self-host on http://localhost (browsers still store Secure cookies there)
// or a LAN address is not, and a Secure cookie would never come back over plain http.
func (c Config) SecureCookies() bool { return strings.HasPrefix(c.PublicOrigin, "https://") }

// Blob is the S3-compatible bucket of attachments (R2 in production, the stand-in in dev). Its
// formatted and JSON forms never show the secret key.
type Blob struct {
	Endpoint, Region, Bucket, AccessKeyID, SecretAccessKey string
	// PublicEndpoint (TP_BLOB_PUBLIC_ENDPOINT, optional) is the origin the browser reaches the bucket
	// on when it differs from Endpoint (a self-host serves it through its web server, on the app's
	// own origin): presigned URLs are made for it, the server's own calls use Endpoint.
	PublicEndpoint string
	// CORSOrigins are the origins the bucket's CORS rule allows (TP_BLOB_CORS_ORIGINS, a comma list;
	// default TP_PUBLIC_ORIGIN, plus the Vite and e2e origins in dev).
	CORSOrigins []string
}

// secretState is what fmt and encoding/json show in place of the secret key.
func (b Blob) secretState() string {
	if b.SecretAccessKey == "" {
		return "unset"
	}
	return "set"
}

// Format implements fmt.Formatter for every verb, so %v, %+v, %#v and %s never print the secret key
// (as Unsplash does for its key).
func (b Blob) Format(f fmt.State, _ rune) {
	_, _ = fmt.Fprintf(f, "{Endpoint:%s PublicEndpoint:%s Region:%s Bucket:%s AccessKeyID:%s SecretAccessKey:%s CORSOrigins:%v}",
		b.Endpoint, b.PublicEndpoint, b.Region, b.Bucket, b.AccessKeyID, b.secretState(), b.CORSOrigins)
}

// MarshalJSON keeps the secret key out of JSON (a logged config, for example).
func (b Blob) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Endpoint, PublicEndpoint, Region, Bucket, AccessKeyID, SecretAccessKey string
		CORSOrigins                                                            []string
	}{b.Endpoint, b.PublicEndpoint, b.Region, b.Bucket, b.AccessKeyID, b.secretState(), b.CORSOrigins})
}

// defaultStorageQuota is the per-user attachment quota when TP_STORAGE_QUOTA_BYTES is unset (1 GiB);
// defaultStorageQuotaPaid the paid plans' when TP_STORAGE_QUOTA_PAID_BYTES is unset (10 GiB).
const (
	defaultStorageQuota     = 1 << 30
	defaultStorageQuotaPaid = 10 << 30
)

// devCORSOrigins are added to the default CORS origins in dev: Vite (5173), the preview server (4173)
// and the e2e harness (4174).
var devCORSOrigins = []string{"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://localhost:4174", "http://127.0.0.1:4174"}

// SESOn reports whether the Amazon SES sender is configured (all three TP_SES_* values set).
func (c Config) SESOn() bool {
	return c.SESRegion != "" && c.SESAccessKeyID != "" && c.SESSecretAccessKey != ""
}

// PushOn reports whether reminders are delivered: VAPID keys are set or a capture file is.
func (c Config) PushOn() bool { return c.VAPIDPublic != "" || c.PushCaptureFile != "" }

// Unsplash is the Unsplash API application. Its formatted and JSON forms never show the key.
type Unsplash struct {
	// AccessKey is the application's access key (TP_UNSPLASH_ACCESS_KEY); empty = not configured.
	AccessKey string
	// APIBase is the API origin without a trailing slash (TP_UNSPLASH_API_BASE, default
	// https://api.unsplash.com; tests point it at a fake).
	APIBase string
}

// keyState is what fmt and encoding/json show in place of the key.
func (u Unsplash) keyState() string {
	if u.AccessKey == "" {
		return "unset"
	}
	return "set"
}

// Format implements fmt.Formatter for every verb, so %v, %+v, %#v and %s never print the key.
func (u Unsplash) Format(f fmt.State, _ rune) {
	_, _ = fmt.Fprintf(f, "{APIBase:%s AccessKey:%s}", u.APIBase, u.keyState())
}

// MarshalJSON keeps the key out of JSON (a logged config, for example).
func (u Unsplash) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct{ APIBase, AccessKey string }{u.APIBase, u.keyState()})
}

// Metno is MET Norway's Locationforecast API.
type Metno struct {
	// BaseURL is the API origin plus its path prefix without a trailing slash (TP_METNO_BASE_URL,
	// default https://api.met.no/weatherapi; tests point it at a fake).
	BaseURL string
}

// defaultRatesURL is Frankfurter's daily rates of central banks (MIT, no key).
const defaultRatesURL = "https://api.frankfurter.dev/v2/rates"

// defaultMetnoBase is MET's production API.
const defaultMetnoBase = "https://api.met.no/weatherapi"

// defaultUnsplashAPI is Unsplash's production API origin.
const defaultUnsplashAPI = "https://api.unsplash.com"

// OAuthClient is the registered OAuth application of one provider.
type OAuthClient struct {
	ID, Secret string
}

// oauthProviders are the supported providers with their env variable prefixes.
var oauthProviders = []struct{ name, prefix string }{
	{"google", "TP_GOOGLE"},
	{"github", "TP_GITHUB"},
	{"linkedin", "TP_LINKEDIN"},
}

// Load reads configuration through getenv. All invalid variables are reported at once.
func Load(getenv func(string) string) (Config, error) {
	get := func(key, def string) string {
		if v := getenv(key); v != "" {
			return v
		}
		return def
	}

	var errs []error
	cfg := Config{
		Env:          get("TP_ENV", "dev"),
		HTTPAddr:     get("TP_HTTP_ADDR", "127.0.0.1:8180"),
		DatabaseURL:  getenv("DATABASE_URL"),
		PublicOrigin: get("TP_PUBLIC_ORIGIN", "http://localhost:5173"),

		ResendAPIKey:       getenv("TP_RESEND_API_KEY"),
		SESRegion:          getenv("TP_SES_REGION"),
		SESAccessKeyID:     getenv("TP_SES_ACCESS_KEY_ID"),
		SESSecretAccessKey: getenv("TP_SES_SECRET_ACCESS_KEY"),
		MailCaptureFile:    getenv("TP_MAIL_CAPTURE_FILE"),
		OAuth:              map[string]OAuthClient{},

		VAPIDPublic:     getenv("TP_VAPID_PUBLIC_KEY"),
		VAPIDPrivate:    getenv("TP_VAPID_PRIVATE_KEY"),
		VAPIDSubject:    getenv("TP_VAPID_SUBJECT"),
		PushCaptureFile: getenv("TP_PUSH_CAPTURE_FILE"),
	}

	if cfg.Env != "dev" && cfg.Env != "prod" {
		errs = append(errs, errors.New("TP_ENV: must be dev or prod"))
	}
	if cfg.DatabaseURL == "" {
		errs = append(errs, errors.New("DATABASE_URL is required"))
	}

	if n := countSet(cfg.SESRegion, cfg.SESAccessKeyID, cfg.SESSecretAccessKey); n != 0 && n != 3 {
		errs = append(errs, errors.New("TP_SES_REGION, TP_SES_ACCESS_KEY_ID and TP_SES_SECRET_ACCESS_KEY: set all three or none"))
	}
	switch getenv("TP_MAIL_LOG") {
	case "":
	case "true":
		cfg.MailLog = true
	default:
		errs = append(errs, errors.New("TP_MAIL_LOG: must be true or empty"))
	}
	var smtpErrs []error
	cfg.SMTP, smtpErrs = loadSMTP(getenv)
	errs = append(errs, smtpErrs...)
	if cfg.Env == "prod" {
		// The log sender prints codes: production sends real email unless the operator says, with
		// TP_MAIL_LOG=true, that the codes may appear in the log (a first self-host run).
		realSender := cfg.SESOn() || cfg.ResendAPIKey != "" || cfg.SMTPOn()
		if !realSender && !cfg.MailLog {
			errs = append(errs, errors.New("TP_SES_*, TP_RESEND_API_KEY, TP_SMTP_HOST or TP_MAIL_LOG=true is required when TP_ENV=prod"))
		}
		// Nothing is sent by the log sender, so it needs no from address.
		if getenv("TP_MAIL_FROM") == "" && (realSender || !cfg.MailLog) {
			errs = append(errs, errors.New("TP_MAIL_FROM is required when TP_ENV=prod"))
		}
	}
	errs = append(errs, loadChillSite(&cfg, getenv)...)
	cfg.MailFrom = get("TP_MAIL_FROM", "todopia <noreply@localhost>")
	errs = append(errs, pushErrors(cfg)...)
	var blobErrs []error
	cfg.Blob, blobErrs = loadBlob(cfg, getenv)
	errs = append(errs, blobErrs...)
	cfg.StorageQuotaBytes = defaultStorageQuota
	if v := getenv("TP_STORAGE_QUOTA_BYTES"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 {
			errs = append(errs, errors.New("TP_STORAGE_QUOTA_BYTES: must be a positive whole number of bytes"))
		}
		cfg.StorageQuotaBytes = n
	}
	cfg.StorageQuotaPaidBytes = defaultStorageQuotaPaid
	if v := getenv("TP_STORAGE_QUOTA_PAID_BYTES"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 {
			errs = append(errs, errors.New("TP_STORAGE_QUOTA_PAID_BYTES: must be a positive whole number of bytes"))
		}
		cfg.StorageQuotaPaidBytes = n
	}

	for _, p := range oauthProviders {
		idKey, secretKey := p.prefix+"_CLIENT_ID", p.prefix+"_CLIENT_SECRET"
		id, secret := getenv(idKey), getenv(secretKey)
		switch {
		case id != "" && secret != "":
			cfg.OAuth[p.name] = OAuthClient{ID: id, Secret: secret}
		case id != "":
			errs = append(errs, fmt.Errorf("%s is required when %s is set", secretKey, idKey))
		case secret != "":
			errs = append(errs, fmt.Errorf("%s is required when %s is set", idKey, secretKey))
		}
	}

	cfg.Unsplash = Unsplash{AccessKey: getenv("TP_UNSPLASH_ACCESS_KEY")}
	if strings.IndexFunc(cfg.Unsplash.AccessKey, func(r rune) bool { return r <= ' ' || r > '~' }) >= 0 {
		// The message never shows the value: it is a secret.
		errs = append(errs, errors.New("TP_UNSPLASH_ACCESS_KEY: must be printable ASCII without spaces"))
	}
	if base, err := unsplashBase(get("TP_UNSPLASH_API_BASE", defaultUnsplashAPI), cfg.Env == "prod"); err != nil {
		errs = append(errs, err)
	} else {
		cfg.Unsplash.APIBase = base
	}

	if raw := get("TP_RATES_URL", defaultRatesURL); raw != "off" {
		if u, err := apiBase("TP_RATES_URL", raw, cfg.Env == "prod"); err != nil {
			errs = append(errs, err)
		} else {
			cfg.RatesURL = u
		}
	}

	if base, err := metnoBase(get("TP_METNO_BASE_URL", defaultMetnoBase), cfg.Env == "prod"); err != nil {
		errs = append(errs, err)
	} else {
		cfg.Metno.BaseURL = base
	}

	if u, err := umamiConfig(getenv("TP_UMAMI_URL"), getenv("TP_UMAMI_WEBSITE_ID"), cfg.Env == "prod"); err != nil {
		errs = append(errs, err)
	} else {
		cfg.Umami = u
	}

	var calErrs []error
	cfg.Calendar, calErrs = loadCalendar(getenv, cfg.Env == "prod")
	errs = append(errs, calErrs...)

	var msErrs []error
	cfg.Microsoft, msErrs = loadMicrosoft(getenv, cfg.Env == "prod")
	errs = append(errs, msErrs...)

	var billErrs []error
	cfg.Billing, billErrs = loadBilling(getenv, cfg.Env == "prod")
	errs = append(errs, billErrs...)
	dodo, dodoErrs := loadDodo(getenv, cfg.Env == "prod")
	errs = append(errs, dodoErrs...)
	switch {
	case dodo == nil:
	case cfg.Billing != nil:
		cfg.Billing.Dodo = dodo
	case len(billErrs) == 0:
		errs = append(errs, errors.New("TP_DODO_*: billing is off; it needs the TP_PADDLE_* settings (or unset TP_DODO_*)"))
	}
	errs = append(errs, loadLifecycleMail(&cfg, getenv)...)

	var devErrs []error
	cfg.DevAccount, devErrs = loadDevAccount(getenv, cfg.Env == "prod", cfg.Sites())
	errs = append(errs, devErrs...)

	cfg.NativeRedirect = getenv("TP_NATIVE_REDIRECT_URI")
	if err := checkNativeRedirect(cfg.NativeRedirect, cfg.PublicOrigin, cfg.Env == "prod"); err != nil {
		errs = append(errs, err)
	}
	var appErr error
	if cfg.AndroidApps, appErr = parseAndroidApps(getenv("TP_ANDROID_APP_LINKS")); appErr != nil {
		errs = append(errs, appErr)
	}
	if cfg.IOSApps, appErr = parseIOSApps(getenv("TP_IOS_APP_IDS")); appErr != nil {
		errs = append(errs, appErr)
	}

	levelStr := get("TP_LOG_LEVEL", "info")
	switch levelStr {
	case "debug":
		cfg.LogLevel = slog.LevelDebug
	case "info":
		cfg.LogLevel = slog.LevelInfo
	case "warn":
		cfg.LogLevel = slog.LevelWarn
	case "error":
		cfg.LogLevel = slog.LevelError
	default:
		errs = append(errs, fmt.Errorf("TP_LOG_LEVEL: unknown level %q", levelStr))
	}

	if err := errors.Join(errs...); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// unsplashBase validates TP_UNSPLASH_API_BASE: an absolute http(s) URL with a host and nothing
// after it but an optional "/" (no path, query, fragment or userinfo); https when prod. It
// returns the origin without the trailing slash.
func unsplashBase(raw string, prod bool) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil ||
		u.Opaque != "" || (u.Path != "" && u.Path != "/") || u.RawPath != "" || u.RawQuery != "" ||
		u.ForceQuery || strings.Contains(raw, "#") {
		return "", errors.New("TP_UNSPLASH_API_BASE: must be an absolute http(s) URL without a path, query, fragment or userinfo")
	}
	if prod && u.Scheme != "https" {
		return "", errors.New("TP_UNSPLASH_API_BASE: must be https when TP_ENV=prod")
	}
	return u.Scheme + "://" + u.Host, nil
}

// metnoBase validates TP_METNO_BASE_URL: an absolute http(s) URL with a host, an optional path
// prefix, and no query, fragment or userinfo; https when prod. It returns it without a trailing "/".
func metnoBase(raw string, prod bool) (string, error) {
	return apiBase("TP_METNO_BASE_URL", raw, prod)
}

// apiBase validates the address of another service's API in the variable key, as metnoBase says.
func apiBase(key, raw string, prod bool) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil ||
		u.Opaque != "" || u.RawQuery != "" || u.ForceQuery || strings.Contains(raw, "#") {
		return "", errors.New(key + ": must be an absolute http(s) URL without a query, fragment or userinfo")
	}
	if prod && u.Scheme != "https" {
		return "", errors.New(key + ": must be https when TP_ENV=prod")
	}
	return strings.TrimRight(u.Scheme+"://"+u.Host+u.EscapedPath(), "/"), nil
}

// Umami is the self-hosted Umami the server sends funnel events to (TP_UMAMI_URL, TP_UMAMI_WEBSITE_ID).
type Umami struct {
	// URL is Umami's origin, without a trailing slash (http://127.0.0.1:3000 in production).
	URL string
	// WebsiteID is the website's id in Umami (a UUID).
	WebsiteID string
}

// On reports whether funnel events are sent.
func (u Umami) On() bool { return u.URL != "" }

// umamiConfig validates TP_UMAMI_URL and TP_UMAMI_WEBSITE_ID: both or neither; an absolute http(s)
// origin without a path, query or userinfo; in prod https, or http only to a loopback address (Umami
// beside the server); a UUID website id.
func umamiConfig(rawURL, websiteID string, prod bool) (Umami, error) {
	if rawURL == "" && websiteID == "" {
		return Umami{}, nil
	}
	if rawURL == "" || websiteID == "" {
		return Umami{}, errors.New("TP_UMAMI_URL and TP_UMAMI_WEBSITE_ID: set both or neither")
	}
	u, err := url.Parse(rawURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil ||
		u.Opaque != "" || u.RawQuery != "" || u.ForceQuery || strings.Contains(rawURL, "#") || strings.Trim(u.Path, "/") != "" {
		return Umami{}, errors.New("TP_UMAMI_URL: must be an absolute http(s) origin without a path, query, fragment or userinfo")
	}
	if prod && u.Scheme != "https" {
		ip := net.ParseIP(u.Hostname())
		if u.Hostname() != "localhost" && (ip == nil || !ip.IsLoopback()) {
			return Umami{}, errors.New("TP_UMAMI_URL: must be https, or http to a loopback address, when TP_ENV=prod")
		}
	}
	if !uuidRE.MatchString(websiteID) {
		return Umami{}, errors.New("TP_UMAMI_WEBSITE_ID: must be a UUID")
	}
	return Umami{URL: u.Scheme + "://" + u.Host, WebsiteID: strings.ToLower(websiteID)}, nil
}

var uuidRE = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// pushErrors validates the Web Push settings (spec A29): the three TP_VAPID_* values all set or none,
// a key pair that matches, a subject a push service accepts; prod requires the keys and refuses a
// capture file.
func pushErrors(cfg Config) []error {
	var errs []error
	if cfg.Env == "prod" && cfg.PushCaptureFile != "" {
		errs = append(errs, errors.New("TP_PUSH_CAPTURE_FILE is not allowed when TP_ENV=prod"))
	}
	set := 0
	for _, v := range []string{cfg.VAPIDPublic, cfg.VAPIDPrivate, cfg.VAPIDSubject} {
		if v != "" {
			set++
		}
	}
	switch {
	case set == 0 && cfg.Env == "prod":
		return append(errs, errors.New("TP_VAPID_PUBLIC_KEY, TP_VAPID_PRIVATE_KEY and TP_VAPID_SUBJECT are required when TP_ENV=prod"))
	case set == 0:
		return errs
	case set < 3:
		return append(errs, errors.New("TP_VAPID_*: set all three or none"))
	}

	pub, pubErr := base64.RawURLEncoding.DecodeString(cfg.VAPIDPublic)
	if pubErr != nil || len(pub) != 65 {
		errs = append(errs, errors.New("TP_VAPID_PUBLIC_KEY: must be a P-256 public key (65 bytes, base64url without padding)"))
	}
	priv, privErr := base64.RawURLEncoding.DecodeString(cfg.VAPIDPrivate)
	var key *ecdh.PrivateKey
	if privErr == nil && len(priv) == 32 {
		key, privErr = ecdh.P256().NewPrivateKey(priv)
	}
	switch {
	case privErr != nil || len(priv) != 32:
		errs = append(errs, errors.New("TP_VAPID_PRIVATE_KEY: must be a P-256 private key (32 bytes, base64url without padding)"))
	case pubErr == nil && len(pub) == 65 && !bytes.Equal(key.PublicKey().Bytes(), pub):
		// A mismatched pair makes every push service answer 403, which deletes every subscription (A19).
		errs = append(errs, errors.New("TP_VAPID_PRIVATE_KEY: does not match TP_VAPID_PUBLIC_KEY"))
	}
	if !validSubject(cfg.VAPIDSubject) {
		errs = append(errs, errors.New("TP_VAPID_SUBJECT: must be mailto:<address> or an https: URL, not on localhost (push services refuse it)"))
	}
	return errs
}

// loadSMTP reads TP_SMTP_*: the host turns the sender on; the port (default 587, 465 for implicit TLS)
// must be a TCP port, the user name and password come together, the TLS mode is one of three. Errors
// never show the password.
func loadSMTP(getenv func(string) string) (SMTP, []error) {
	s := SMTP{
		Host: getenv("TP_SMTP_HOST"), Username: getenv("TP_SMTP_USERNAME"), Password: getenv("TP_SMTP_PASSWORD"),
		TLS: getenv("TP_SMTP_TLS"),
	}
	port := getenv("TP_SMTP_PORT")
	if s.Host == "" {
		if port != "" || s.Username != "" || s.Password != "" || s.TLS != "" {
			return SMTP{}, []error{errors.New("TP_SMTP_HOST is required when another TP_SMTP_* is set")}
		}
		return SMTP{}, nil
	}
	var errs []error
	if strings.ContainsAny(s.Host, "/:@ []") {
		errs = append(errs, errors.New("TP_SMTP_HOST: must be a host name or an address without a port (the port is TP_SMTP_PORT)"))
	}
	switch s.TLS {
	case "":
		s.TLS = "starttls"
	case "starttls", "implicit", "none":
	default:
		errs = append(errs, errors.New("TP_SMTP_TLS: must be starttls, implicit or none"))
	}
	if (s.Username == "") != (s.Password == "") {
		errs = append(errs, errors.New("TP_SMTP_USERNAME and TP_SMTP_PASSWORD: set both or neither"))
	}
	switch {
	case port == "" && s.TLS == "implicit":
		s.Port = 465
	case port == "":
		s.Port = 587
	default:
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			errs = append(errs, errors.New("TP_SMTP_PORT: must be a port number from 1 to 65535"))
		}
		s.Port = n
	}
	// net/smtp sends a password only over TLS or to this machine: refuse at start what would fail on
	// every send.
	if s.TLS == "none" && s.Password != "" && s.Host != "localhost" && s.Host != "127.0.0.1" && s.Host != "::1" {
		errs = append(errs, errors.New("TP_SMTP_TLS=none cannot carry a password to a host other than localhost: use starttls or implicit"))
	}
	return s, errs
}

// loadBlob reads the attachment store settings (spec A32, A35): the five TP_BLOB_* values all set or
// none (none = attachments off, refused in prod), an http(s) endpoint without a path, and the CORS
// origins.
func loadBlob(cfg Config, getenv func(string) string) (*Blob, []error) {
	b := &Blob{
		Endpoint:        getenv("TP_BLOB_ENDPOINT"),
		Region:          getenv("TP_BLOB_REGION"),
		Bucket:          getenv("TP_BLOB_BUCKET"),
		AccessKeyID:     getenv("TP_BLOB_ACCESS_KEY_ID"),
		SecretAccessKey: getenv("TP_BLOB_SECRET_ACCESS_KEY"),
	}
	set := 0
	for _, v := range []string{b.Endpoint, b.Region, b.Bucket, b.AccessKeyID, b.SecretAccessKey} {
		if v != "" {
			set++
		}
	}
	switch {
	case set == 0 && getenv("TP_BLOB_PUBLIC_ENDPOINT") != "":
		return nil, []error{errors.New("TP_BLOB_PUBLIC_ENDPOINT: requires the five TP_BLOB_* values")}
	case set == 0 && cfg.Env == "prod":
		return nil, []error{errors.New("TP_BLOB_ENDPOINT, TP_BLOB_REGION, TP_BLOB_BUCKET, TP_BLOB_ACCESS_KEY_ID and TP_BLOB_SECRET_ACCESS_KEY are required when TP_ENV=prod")}
	case set == 0:
		return nil, nil
	case set < 5:
		return nil, []error{errors.New("TP_BLOB_*: set all five or none")}
	}

	var errs []error
	if u, err := url.Parse(b.Endpoint); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || strings.Trim(u.Path, "/") != "" {
		errs = append(errs, errors.New("TP_BLOB_ENDPOINT: must be an http(s) URL without a path"))
	}
	if v := getenv("TP_BLOB_PUBLIC_ENDPOINT"); v != "" {
		if u, err := url.Parse(v); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" ||
			strings.Trim(u.Path, "/") != "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || strings.Contains(v, "#") {
			errs = append(errs, errors.New("TP_BLOB_PUBLIC_ENDPOINT: must be an http(s) URL without a path"))
		} else {
			b.PublicEndpoint = u.Scheme + "://" + u.Host
		}
	}
	if v := getenv("TP_BLOB_CORS_ORIGINS"); v != "" {
		for o := range strings.SplitSeq(v, ",") {
			o = strings.TrimSpace(o)
			if !validOrigin(o) {
				errs = append(errs, fmt.Errorf("TP_BLOB_CORS_ORIGINS: %q is not an origin (scheme://host[:port])", o))
				continue
			}
			b.CORSOrigins = append(b.CORSOrigins, o)
		}
	} else {
		for _, s := range cfg.Sites() {
			b.CORSOrigins = append(b.CORSOrigins, s.Origin)
		}
		if cfg.Env == "dev" {
			for _, o := range devCORSOrigins {
				if o != cfg.PublicOrigin {
					b.CORSOrigins = append(b.CORSOrigins, o)
				}
			}
		}
	}
	return b, errs
}

// validOrigin accepts a serialized origin: http(s)://host[:port], nothing after it.
func validOrigin(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.Path == "" &&
		u.User == nil && u.RawQuery == "" && u.Fragment == "" && !strings.HasSuffix(s, "?") && !strings.HasSuffix(s, "#")
}

// validSubject accepts "mailto:local@domain" and "https://host/…" whose host is not localhost.
func validSubject(s string) bool {
	var host string
	if addr, ok := strings.CutPrefix(s, "mailto:"); ok {
		local, domain, found := strings.Cut(addr, "@")
		if !found || local == "" {
			return false
		}
		host = domain
	} else {
		u, err := url.Parse(s)
		if err != nil || u.Scheme != "https" {
			return false
		}
		host = u.Hostname()
	}
	host = strings.ToLower(host)
	return host != "" && !strings.ContainsAny(host, "/@ ") && host != "localhost" && !strings.HasSuffix(host, ".localhost")
}

// customScheme is a URI scheme followed by ":/" (RFC 8252 §7.1: a private-use scheme with a path).
var customScheme = regexp.MustCompile(`^[a-z][a-z0-9+.-]*:/`)

// unsafeSchemes are never a native redirect target, even in dev.
var unsafeSchemes = map[string]bool{"javascript": true, "data": true, "vbscript": true, "file": true, "blob": true, "about": true}

// checkNativeRedirect accepts an empty value (native OAuth off) or an absolute URI without user
// info, fragment or whitespace, to which the server appends ?code= or ?error=: in prod only https on
// the public origin's host (RFC 8252 §8.1: a custom scheme can be claimed by any app); in dev also
// http(s) on that host or a custom scheme such as com.todopia.app:/oauth.
func checkNativeRedirect(v, publicOrigin string, prod bool) error {
	if v == "" {
		return nil
	}
	const msg = "TP_NATIVE_REDIRECT_URI: "
	u, err := url.Parse(v)
	if err != nil || u.Scheme == "" || u.Fragment != "" || u.User != nil || u.Opaque != "" || strings.ContainsAny(v, " #\t\n") {
		return errors.New(msg + "must be an absolute URI with a scheme and no fragment, e.g. https://todopia.app/api/auth/oauth/native")
	}
	pub, err := url.Parse(publicOrigin)
	ours := err == nil && pub.Host != "" && strings.EqualFold(u.Host, pub.Host)
	switch {
	case prod:
		if u.Scheme != "https" || !ours {
			return errors.New(msg + "must be https on the TP_PUBLIC_ORIGIN host when TP_ENV=prod (a verified Android App Link)")
		}
	case u.Scheme == "http" || u.Scheme == "https":
		if !ours {
			return errors.New(msg + "an http(s) target must be on the TP_PUBLIC_ORIGIN host")
		}
	case !customScheme.MatchString(v) || unsafeSchemes[u.Scheme]:
		return errors.New(msg + "must be https on the TP_PUBLIC_ORIGIN host or a custom scheme like com.todopia.app:/oauth")
	}
	return nil
}

// AndroidApp is one app of /.well-known/assetlinks.json: its package and the SHA-256 fingerprints
// of its signing certificates (upper-case hex pairs separated by colons).
type AndroidApp struct {
	Package      string
	Fingerprints []string
}

var (
	androidPackage = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$`)
	certSHA256     = regexp.MustCompile(`^([0-9A-F]{2}:){31}[0-9A-F]{2}$`)
)

// parseAndroidApps reads TP_ANDROID_APP_LINKS: a comma list in which `package=fingerprint` starts an
// app and a bare fingerprint adds another certificate to the app before it, e.g.
// `com.todopia.app=AA:…:FF,11:…:99`. Fingerprints are SHA-256 (32 hex pairs, any case; stored
// upper case). Empty = none.
func parseAndroidApps(v string) ([]AndroidApp, error) {
	if strings.TrimSpace(v) == "" {
		return nil, nil
	}
	const msg = "TP_ANDROID_APP_LINKS: "
	var apps []AndroidApp
	for _, item := range strings.Split(v, ",") {
		item = strings.TrimSpace(item)
		fp := item
		if pkg, rest, ok := strings.Cut(item, "="); ok {
			if !androidPackage.MatchString(pkg) {
				return nil, fmt.Errorf(msg+"%q is not an Android package name", pkg)
			}
			apps = append(apps, AndroidApp{Package: pkg})
			fp = rest
		} else if len(apps) == 0 {
			return nil, errors.New(msg + "must start with package=fingerprint")
		}
		fp = strings.ToUpper(strings.TrimSpace(fp))
		if !certSHA256.MatchString(fp) {
			return nil, errors.New(msg + "each fingerprint must be a SHA-256 certificate fingerprint (32 hex pairs separated by colons)")
		}
		last := &apps[len(apps)-1]
		last.Fingerprints = append(last.Fingerprints, fp)
	}
	return apps, nil
}

// iosAppID is an Apple app id: a 10-character Team ID (upper-case letters and digits), a dot and a
// reverse-DNS bundle id (letters, digits and hyphens per component, at least two components).
var iosAppID = regexp.MustCompile(`^[A-Z0-9]{10}\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$`)

// parseIOSApps reads TP_IOS_APP_IDS: a comma list of app ids `TEAMID.bundle.id`, e.g.
// `ABCDE12345.com.todopia.app`. The Team ID may be typed in any case (stored upper case); the
// bundle id is kept as written. Empty = none.
func parseIOSApps(v string) ([]string, error) {
	if strings.TrimSpace(v) == "" {
		return nil, nil
	}
	var ids []string
	for _, item := range strings.Split(v, ",") {
		item = strings.TrimSpace(item)
		if team, bundle, ok := strings.Cut(item, "."); ok {
			item = strings.ToUpper(team) + "." + bundle
		}
		if !iosAppID.MatchString(item) {
			return nil, fmt.Errorf("TP_IOS_APP_IDS: %q is not an app id TEAMID.bundle.id (a 10-character Team ID and a reverse-DNS bundle id)", item)
		}
		ids = append(ids, item)
	}
	return ids, nil
}

var calendarKeyID = regexp.MustCompile(`^[a-z0-9_-]{1,32}$`)

// loadCalendar reads the TP_CALENDAR_* settings. Errors never show a key.
func loadCalendar(getenv func(string) string, prod bool) (Calendar, []error) {
	var errs []error
	c := Calendar{TokenKeys: map[string][]byte{}}
	if raw := getenv("TP_CALENDAR_TOKEN_KEY"); raw != "" {
		for _, entry := range strings.Split(raw, ",") {
			id, b64, ok := strings.Cut(strings.TrimSpace(entry), ":")
			key, err := base64.StdEncoding.DecodeString(b64)
			switch {
			case !ok || !calendarKeyID.MatchString(id):
				errs = append(errs, errors.New("TP_CALENDAR_TOKEN_KEY: each entry must be id:base64 with an id of 1-32 of a-z, 0-9, _ and -"))
			case err != nil || len(key) != 32:
				errs = append(errs, fmt.Errorf("TP_CALENDAR_TOKEN_KEY: key %q must be 32 bytes in standard base64", id))
			case c.TokenKeys[id] != nil:
				errs = append(errs, fmt.Errorf("TP_CALENDAR_TOKEN_KEY: key id %q is repeated", id))
			default:
				if c.CurrentKey == "" {
					c.CurrentKey = id
				}
				c.TokenKeys[id] = key
			}
		}
	}
	if !prod {
		c.Poll = time.Minute
	}
	if v := getenv("TP_CALENDAR_POLL"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil || d < 0 {
			errs = append(errs, errors.New("TP_CALENDAR_POLL: must be a duration such as 1m (0 = off)"))
		}
		c.Poll = d
	}
	errs = append(errs, fakeBase(getenv, "TP_CALENDAR_GOOGLE_API_BASE", prod, &c.APIBase)...)
	errs = append(errs, fakeBase(getenv, "TP_CALENDAR_GOOGLE_AUTH_BASE", prod, &c.AuthBase)...)
	errs = append(errs, fakeBase(getenv, "TP_CALENDAR_LINK_BASE", prod, &c.LinkBase)...)
	errs = append(errs, fakeBase(getenv, "TP_CALENDAR_ICLOUD_BASE", prod, &c.ICloudBase)...)
	return c, errs
}

// fakeBase reads the URL of a stand-in for another company's server into dst: dev and tests only.
func fakeBase(getenv func(string) string, key string, prod bool, dst *string) []error {
	raw := getenv(key)
	if raw == "" {
		return nil
	}
	if prod {
		return []error{fmt.Errorf("%s is not allowed when TP_ENV=prod", key)}
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return []error{fmt.Errorf("%s: must be an absolute http(s) URL", key)}
	}
	*dst = strings.TrimSuffix(raw, "/")
	return nil
}

// loadMicrosoft reads the TP_MICROSOFT_* settings. Errors never show the secret.
func loadMicrosoft(getenv func(string) string, prod bool) (Microsoft, []error) {
	m := Microsoft{ClientID: getenv("TP_MICROSOFT_CLIENT_ID"), ClientSecret: getenv("TP_MICROSOFT_CLIENT_SECRET")}
	var errs []error
	if (m.ClientID == "") != (m.ClientSecret == "") {
		errs = append(errs, errors.New("TP_MICROSOFT_CLIENT_ID and TP_MICROSOFT_CLIENT_SECRET: set both or neither"))
	}
	errs = append(errs, fakeBase(getenv, "TP_MICROSOFT_AUTH_BASE", prod, &m.AuthBase)...)
	errs = append(errs, fakeBase(getenv, "TP_MICROSOFT_GRAPH_BASE", prod, &m.GraphBase)...)
	return m, errs
}

// countSet counts the non-empty values.
func countSet(vs ...string) int {
	n := 0
	for _, v := range vs {
		if v != "" {
			n++
		}
	}
	return n
}
