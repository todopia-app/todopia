package billingapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"todopia/server/internal/billing"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/site"
)

// Pay first (spec 2027-01-01-two-levels-two-sites §3, ADR 0111): the routes of a site that sells Chill before there is an
// account. The cookie ties a browser to its purchase and is no session: it opens nothing.

// purchaseCookie holds the secret of the browser's purchase; only its hash is stored. Its path is the billing routes.
const (
	purchaseCookie     = "tp_purchase"
	purchaseCookieLife = 30 * 24 * time.Hour
)

var (
	buyRule      = ratelimit.Rule{Name: "billingapi.ip.buy", Burst: 20, Per: time.Hour}
	purchaseRule = ratelimit.Rule{Name: "billingapi.ip.purchase", Burst: 60, Per: time.Minute}
	claimRule    = ratelimit.Rule{Name: "billingapi.user.claim", Burst: 30, Per: time.Hour}
)

func (a *api) registerPayFirst(mux *http.ServeMux) {
	mux.Handle("POST /api/billing/buy", noStore(a.origin(a.limitedIP(a.buy, buyRule))))
	mux.Handle("GET /api/billing/purchase", noStore(a.limitedIP(a.purchase, purchaseRule)))
	mux.Handle("POST /api/billing/purchase/claim", noStore(session.Require(a.origin(a.limitedUser(a.claim, claimRule)))))
}

// buy opens the checkout of Chill: the signed-in account's own (409 has_chill, has_lifetime), or one without an account,
// whose browser gets the cookie.
func (a *api) buy(w http.ResponseWriter, r *http.Request) {
	user, signedIn := session.UserID(r.Context())
	var b productBody // {"language"}; an empty body is a page that says none
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequest)).Decode(&b); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "bad_request")
		return
	}
	var s billing.CheckoutSession
	var err error
	if signedIn {
		s, err = a.open(r.Context(), user, billing.ProductChill, b.Language)
	} else {
		var claim string
		if a.d.Till == site.Dodo {
			s, claim, err = a.d.Billing.BuyFirstDodo(r.Context(), claimOf(r), billing.Page{Origin: a.d.PublicOrigin, Language: b.Language})
		} else {
			s, claim, err = a.d.Billing.BuyFirst(r.Context(), claimOf(r))
		}
		if err == nil {
			http.SetCookie(w, &http.Cookie{Name: purchaseCookie, Value: claim, Path: "/api/billing", MaxAge: int(purchaseCookieLife / time.Second),
				HttpOnly: true, Secure: a.d.Secure, SameSite: http.SameSiteLaxMode})
		}
	}
	if err != nil {
		a.refusal(w, r, user, "checkout_failed", err)
		return
	}
	writeJSON(w, http.StatusOK, sessionJSON(s))
}

// purchase answers the browser with the cookie how far its purchase is: {"state","email"}, the address masked.
func (a *api) purchase(w http.ResponseWriter, r *http.Request) {
	g, err := a.d.Billing.GuestStateOf(r.Context(), claimOf(r))
	if err != nil {
		user, _ := session.UserID(r.Context())
		a.fail(w, r, user, "purchase_failed", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"state": g.State, "email": g.Email})
}

// claim gives the signed-in account the purchase of this browser; 204 whether or not there was one.
func (a *api) claim(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	if err := a.d.Billing.Claim(r.Context(), user, claimOf(r)); err != nil {
		a.fail(w, r, user, "claim_failed", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func claimOf(r *http.Request) string {
	c, err := r.Cookie(purchaseCookie)
	if err != nil {
		return ""
	}
	return c.Value
}
