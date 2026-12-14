package mcpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
)

// maxAnswer caps the consent POST's body: {"allow","write","zone"}.
const maxAnswer = 4 << 10

// clientView is how the consent page names a client (spec §1.2).
type clientView struct {
	// Name is the known assistant's name when one matched, else the client's own — or, when that own name claims a
	// known assistant's (grant.ClaimsKnownName), "an app calling itself “<its name>”" (ruling R52).
	Name string `json:"name"`
	// Host is the host the redirect sends the code to; "" for an app on the person's device.
	Host string `json:"host"`
	// Known is the known assistant's key (grant.KnownOf), absent when none matched.
	Known string `json:"known,omitempty"`
	// Native is a redirect to an app on the device (grant.IsNative): "an app on this computer".
	Native bool `json:"native"`
	// SelfDeclared is a name the client registered itself (dynamic registration) and no known assistant matched.
	SelfDeclared bool `json:"selfDeclared"`
}

// viewOf names client c redirecting to redirect, a redirect grant.MatchRedirect accepted. Its Name is also the name
// Allow stores on the grant, so Settings lists the connection as the consent page named it.
func viewOf(c grant.Client, redirect string) clientView {
	v := clientView{Name: c.Name, Native: grant.IsNative(redirect)}
	if !v.Native {
		if u, err := url.Parse(redirect); err == nil {
			v.Host = strings.ToLower(u.Host)
		}
	}
	if k, ok := grant.KnownOf(c, redirect); ok {
		v.Name, v.Known = k.Name, k.Key
	} else if grant.ClaimsKnownName(c.Name) {
		// A fork may carry an assistant's name; it never passes for the assistant (the page adds its caution line).
		v.Name = "an app calling itself “" + c.Name + "”"
	}
	v.SelfDeclared = v.Known == "" && c.Kind == grant.KindDCR
	return v
}

// request answers the pending request the consent page shows: its client and the scopes asked. An unknown, answered
// or expired request is 404 not_found.
func (a *api) request(w http.ResponseWriter, r *http.Request) {
	req, c, ok := a.pending(w, r, http.StatusNotFound, "not_found")
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Client clientView    `json:"client"`
		Scopes []grant.Scope `json:"scopes"`
	}{viewOf(c, req.RedirectURI), req.Scopes})
}

// answer is the consent page's Allow or Cancel: {"allow": bool, "write": bool, "zone": "Europe/Chisinau"}. It answers
// {"redirect": url}, where the page sends the browser: the client's redirect URI with a code (Allow) or access_denied
// (Cancel), the state and the issuer. An unknown or answered request is 404 not_found, an expired one 410 expired.
func (a *api) answer(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxAnswer)
	var body struct {
		Allow *bool  `json:"allow"`
		Write bool   `json:"write"`
		Zone  string `json:"zone"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Allow == nil {
		writeError(w, http.StatusBadRequest, "bad_request")
		return
	}
	if !*body.Allow {
		a.deny(w, r)
		return
	}
	req, c, ok := a.pending(w, r, http.StatusGone, "expired")
	if !ok {
		return
	}
	user, _ := session.UserID(r.Context())
	ws, err := q.New(a.d.DB).GetPersonalWorkspaceForUser(r.Context(), pgtype.UUID{Bytes: user, Valid: true})
	if err != nil {
		a.fail(r, "consent: read workspace", err)
		writeError(w, http.StatusInternalServerError, "connect_failed")
		return
	}
	// The browser's zone, kept only when it is one the planner loads (as user_settings.timezone); "" = unknown.
	zone := body.Zone
	if _, ok := planner.LoadZone(zone); !ok {
		zone = ""
	}
	view := viewOf(c, req.RedirectURI)
	code, req, err := a.d.Grants.Approve(r.Context(), req.ID, grant.Approval{
		User: user, Workspace: ws.ID.Bytes, ClientName: view.Name, Known: view.Known,
		Hosted: !grant.IsNative(req.RedirectURI), Write: body.Write, Zone: zone,
	})
	if !a.answered(w, r, err) {
		return
	}
	a.sendBack(w, req, url.Values{"code": {code}})
}

// deny answers the request with Cancel.
func (a *api) deny(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	req, err := a.d.Grants.Deny(r.Context(), id)
	if !a.answered(w, r, err) {
		return
	}
	a.sendBack(w, req, url.Values{"error": {"access_denied"}})
}

// answered maps Approve's and Deny's error: true when there was none.
func (a *api) answered(w http.ResponseWriter, r *http.Request, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, grant.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
	case errors.Is(err, grant.ErrExpired):
		writeError(w, http.StatusGone, "expired")
	default:
		a.fail(r, "consent: answer", err)
		writeError(w, http.StatusInternalServerError, "connect_failed")
	}
	return false
}

// sendBack answers {"redirect"}: req's redirect URI with v, the state and the issuer (RFC 9207).
func (a *api) sendBack(w http.ResponseWriter, req grant.Request, v url.Values) {
	v.Set("iss", a.d.Origin)
	if req.State != "" {
		v.Set("state", req.State)
	}
	writeJSON(w, http.StatusOK, map[string]string{"redirect": withQuery(req.RedirectURI, v)})
}

// pending reads the request of the path and its client. An unknown or answered request (an id that is not a UUID
// included) is 404 not_found; an expired one is answered status and code; a client no longer known (a document that
// cannot be fetched again) is logged and 404 not_found.
func (a *api) pending(w http.ResponseWriter, r *http.Request, status int, code string) (grant.Request, grant.Client, bool) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return grant.Request{}, grant.Client{}, false
	}
	req, err := a.d.Grants.Request(r.Context(), id)
	switch {
	case errors.Is(err, grant.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
		return grant.Request{}, grant.Client{}, false
	case errors.Is(err, grant.ErrExpired):
		writeError(w, status, code)
		return grant.Request{}, grant.Client{}, false
	case err != nil:
		a.fail(r, "consent: read request", err)
		writeError(w, http.StatusInternalServerError, "connect_failed")
		return grant.Request{}, grant.Client{}, false
	}
	c, err := a.d.Grants.Client(r.Context(), req.ClientID)
	switch {
	case errors.Is(err, grant.ErrNotFound):
		a.d.Log.WarnContext(r.Context(), "mcpapi: consent: client refused", "error", err)
		writeError(w, http.StatusNotFound, "not_found")
		return grant.Request{}, grant.Client{}, false
	case err != nil:
		a.fail(r, "consent: read client", err)
		writeError(w, http.StatusInternalServerError, "connect_failed")
		return grant.Request{}, grant.Client{}, false
	}
	return req, c, true
}
