package mcpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// maxAnswer caps the consent POST's body: {"allow","write","sees","zone"}.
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

// seesView is how the page's Money and Journal begin.
type seesView struct {
	Money   bool `json:"money"`
	Journal bool `json:"journal"`
	// Shared is an account with an assistant connected already: the two are the account's, so the page says they hold
	// for every one.
	Shared bool `json:"shared"`
}

// seesOf is how the two begin for user (ADR 0103): ticked for a first assistant; with one connected already as they are
// now, so that an Allow nobody looked at neither opens nor closes a page for it.
func (a *api) seesOf(r *http.Request, user uuid.UUID) (seesView, error) {
	grants, err := a.d.Grants.List(r.Context(), user)
	if err != nil {
		return seesView{}, err
	}
	if len(grants) == 0 {
		return seesView{Money: true, Journal: true}, nil
	}
	id := pgtype.UUID{Bytes: user, Valid: true}
	qs := q.New(a.d.DB)
	ws, err := qs.GetPersonalWorkspaceForUser(r.Context(), id)
	if err != nil {
		return seesView{}, err
	}
	now, err := qs.AssistantDoors(r.Context(), q.AssistantDoorsParams{WorkspaceID: ws.ID, UserID: id})
	return seesView{Money: now.Money, Journal: now.Journal, Shared: true}, err
}

// request answers the pending request the consent page shows: its client, the scopes asked and how Money and Journal
// begin. An unknown, answered or expired request is 404 not_found.
func (a *api) request(w http.ResponseWriter, r *http.Request) {
	req, c, ok := a.pending(w, r, http.StatusNotFound, "not_found")
	if !ok {
		return
	}
	user, _ := session.UserID(r.Context())
	sees, err := a.seesOf(r, user)
	if err != nil {
		a.fail(r, "consent: read what assistants see", err)
		writeError(w, http.StatusInternalServerError, "connect_failed")
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Client clientView    `json:"client"`
		Scopes []grant.Scope `json:"scopes"`
		Sees   seesView      `json:"sees"`
	}{viewOf(c, req.RedirectURI), req.Scopes, sees})
}

// answer is the consent page's Allow or Cancel: {"allow": bool, "write": bool, "sees": {"money": bool, "journal": bool},
// "zone": "Europe/Chisinau"}. An Allow sets what assistants see of Money and Journal to exactly that; without "sees" (a page
// loaded before it had the two) it leaves them as they are. It answers
// {"redirect": url}, where the page sends the browser: the client's redirect URI with a code (Allow) or access_denied
// (Cancel), the state and the issuer. An unknown or answered request is 404 not_found, an expired one 410 expired.
func (a *api) answer(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxAnswer)
	var body struct {
		Allow *bool  `json:"allow"`
		Write bool   `json:"write"`
		Zone  string `json:"zone"`
		Sees  *sees  `json:"sees"`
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
	if !a.fullVersion(w, r, ws.ID.Bytes) {
		return
	}
	// The browser's zone, kept only when it is one the planner loads (as user_settings.timezone); "" = unknown.
	zone := body.Zone
	if _, ok := planner.LoadZone(zone); !ok {
		zone = ""
	}
	view := viewOf(c, req.RedirectURI)
	code, req, err := a.approve(r.Context(), req.ID, grant.Approval{
		User: user, Workspace: ws.ID.Bytes, ClientName: view.Name, Known: view.Known,
		Hosted: !grant.IsNative(req.RedirectURI), Write: body.Write, Zone: zone,
	}, body.Sees)
	if !a.answered(w, r, err) {
		return
	}
	a.sendBack(w, req, url.Values{"code": {code}})
}

// sees is what an Allow lets the account's assistants see.
type sees struct {
	Money   bool `json:"money"`
	Journal bool `json:"journal"`
}

// approve takes the Allow and sets what assistants see in one transaction: the connection is never made with a page open
// that was left unticked, nor a page opened for a connection that was not made. The settings are the person's, so they are
// written as every change of theirs, through the engine, and reach their devices; they can be without access too.
func (a *api) approve(ctx context.Context, id uuid.UUID, ap grant.Approval, want *sees) (code string, req grant.Request, err error) {
	if want == nil {
		return a.d.Grants.Approve(ctx, id, ap)
	}
	results, err := a.d.Engine.ApplyFn(ctx, ap.Workspace, ap.User, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		if code, req, err = a.d.Grants.ApproveIn(ctx, qs, id, ap); err != nil {
			return nil, err
		}
		row, err := qs.AssistantSettings(ctx, q.AssistantSettingsParams{WorkspaceID: pgtype.UUID{Bytes: ap.Workspace, Valid: true}, UserID: pgtype.UUID{Bytes: ap.User, Valid: true}})
		if err != nil {
			return nil, fmt.Errorf("settings: %w", err)
		}
		var paths []string
		if row.AssistantsMoney != want.Money {
			paths = append(paths, "assistants_money")
		}
		if row.AssistantsJournal != want.Journal {
			paths = append(paths, "assistants_journal")
		}
		if len(paths) == 0 {
			return nil, nil
		}
		return []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: uuid.UUID(row.ID.Bytes).String(), Op: pb.Op_OP_UPDATE,
			Mask:  &fieldmaskpb.FieldMask{Paths: paths},
			Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{AssistantsMoney: want.Money, AssistantsJournal: want.Journal}}}}, nil
	})
	if err != nil {
		return "", grant.Request{}, err
	}
	for _, r := range results {
		if r.GetReject() != nil { // nothing refuses these two; were it so, the code is not given out and runs out
			return "", grant.Request{}, fmt.Errorf("consent: what assistants see was refused: %s", r.GetReject().GetCode())
		}
	}
	return code, req, nil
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
