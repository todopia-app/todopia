//go:build integration

package grant_test

import (
	"context"
	"crypto/sha256"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/grant"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const (
	verifier       = "dBjftJeZ4CVP-mJ92K9ehRrj2yHqJR3w1vB6kQ4Q2iY.~_"
	hostedClient   = "https://claude.ai/oauth/mcp-oauth-client-metadata"
	hostedRedirect = "https://claude.ai/api/mcp/auth_callback"
	localClient    = "tpcl_local-agent"
	localRedirect  = "http://127.0.0.1:33418/callback"
	resource       = "https://todopia.app/mcp"
)

var both = []grant.Scope{grant.ScopeRead, grant.ScopeWrite}

type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }

type env struct {
	ctx      context.Context
	pool     *pgxpool.Pool
	store    *grant.Store
	clk      *clock
	user, ws uuid.UUID
}

func setup(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	clk := &clock{t: time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)}
	e := &env{ctx: context.Background(), pool: pool, store: grant.NewStore(pool, clk.now), clk: clk}
	e.user, e.ws = e.account(t)
	return e
}

// account creates a user with a personal workspace.
func (e *env) account(t *testing.T) (user, ws uuid.UUID) {
	t.Helper()
	user, ws = uuid.New(), uuid.New()
	qs := q.New(e.pool)
	if _, err := qs.CreateUser(e.ctx, q.CreateUserParams{ID: pgUUID(user), Email: user.String() + "@example.com"}); err != nil {
		t.Fatal(err)
	}
	if _, err := qs.CreateWorkspace(e.ctx, q.CreateWorkspaceParams{ID: pgUUID(ws), Name: "ws", Kind: "personal", OwnerID: pgUUID(user)}); err != nil {
		t.Fatal(err)
	}
	return user, ws
}

func pgUUID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func sum(s string) []byte { h := sha256.Sum256([]byte(s)); return h[:] }

// request is a checked authorization request of client asking for both scopes.
func request(client, redirect string) grant.Request {
	return grant.Request{ClientID: client, RedirectURI: redirect, State: "state-1", Resource: resource, Challenge: sum(verifier), Scopes: both}
}

// allow is the person's Allow for e's account.
func (e *env) allow(hosted, write bool) grant.Approval {
	return grant.Approval{User: e.user, Workspace: e.ws, ClientName: "Claude", Hosted: hosted, Write: write, Zone: "Europe/Chisinau"}
}

func (e *env) create(t *testing.T, r grant.Request) uuid.UUID {
	t.Helper()
	id, err := e.store.CreateRequest(e.ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

// code stores r and approves it with a, returning the code.
func (e *env) code(t *testing.T, r grant.Request, a grant.Approval) string {
	t.Helper()
	code, _, err := e.store.Approve(e.ctx, e.create(t, r), a)
	if err != nil {
		t.Fatal(err)
	}
	return code
}

// connect runs the whole flow for client (both scopes asked, write allowed).
func (e *env) connect(t *testing.T, client, redirect string, hosted bool) (grant.Tokens, grant.Grant) {
	t.Helper()
	code := e.code(t, request(client, redirect), e.allow(hosted, true))
	tok, g, err := e.store.Exchange(e.ctx, code, verifier, client, redirect)
	if err != nil {
		t.Fatal(err)
	}
	return tok, g
}

func (e *env) refresh(t *testing.T, refresh, client string) grant.Tokens {
	t.Helper()
	tok, err := e.store.Refresh(e.ctx, refresh, client)
	if err != nil {
		t.Fatal(err)
	}
	return tok
}

func (e *env) verifies(t *testing.T, access string) grant.Grant {
	t.Helper()
	g, err := e.store.Verify(e.ctx, access)
	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	return g
}

func (e *env) refused(t *testing.T, access string) {
	t.Helper()
	if _, err := e.store.Verify(e.ctx, access); !errors.Is(err, grant.ErrInvalidToken) {
		t.Fatalf("Verify = %v, want ErrInvalidToken", err)
	}
}

func (e *env) list(t *testing.T, user uuid.UUID) []grant.Grant {
	t.Helper()
	gs, err := e.store.List(e.ctx, user)
	if err != nil {
		t.Fatal(err)
	}
	return gs
}

func (e *env) count(t *testing.T, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func wantErr(t *testing.T, got, want error) {
	t.Helper()
	if !errors.Is(got, want) {
		t.Fatalf("err = %v, want %v", got, want)
	}
}

func TestExchangeMintsTokensOnce(t *testing.T) {
	e := setup(t)
	r := request(hostedClient, hostedRedirect)
	id := e.create(t, r)
	code, got, err := e.store.Approve(e.ctx, id, e.allow(true, true))
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != id || got.State != "state-1" || got.RedirectURI != hostedRedirect || got.ClientID != hostedClient || got.Resource != resource {
		t.Fatalf("approved request = %+v", got)
	}
	if !strings.HasPrefix(code, "tpc_") {
		t.Fatalf("code %q lacks tpc_", code)
	}

	tok, g, err := e.store.Exchange(e.ctx, code, verifier, hostedClient, hostedRedirect)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(tok.Access, "tpa_") || !strings.HasPrefix(tok.Refresh, "tpr_") {
		t.Fatalf("tokens %q %q lack their prefixes", tok.Access, tok.Refresh)
	}
	if tok.ExpiresIn != grant.AccessTTL || !slices.Equal(tok.Scopes, both) {
		t.Fatalf("tokens expire in %v with scopes %v", tok.ExpiresIn, tok.Scopes)
	}
	want := grant.Grant{ID: g.ID, UserID: e.user, WorkspaceID: e.ws, ClientID: hostedClient, ClientName: "Claude", Hosted: true,
		Scopes: both, Zone: "Europe/Chisinau", CreatedAt: e.clk.t, LastUsedAt: e.clk.t}
	same := func(a, b grant.Grant) bool {
		return a.ID == b.ID && a.UserID == b.UserID && a.WorkspaceID == b.WorkspaceID && a.ClientID == b.ClientID &&
			a.ClientName == b.ClientName && a.Hosted == b.Hosted && slices.Equal(a.Scopes, b.Scopes) && a.Zone == b.Zone &&
			a.CreatedAt.Equal(b.CreatedAt) && a.LastUsedAt.Equal(b.LastUsedAt)
	}
	if g.ID == uuid.Nil || !same(g, want) {
		t.Fatalf("grant = %+v, want %+v", g, want)
	}
	if v := e.verifies(t, tok.Access); !same(v, want) {
		t.Fatalf("Verify = %+v, want %+v", v, want)
	}
	if gs := e.list(t, e.user); len(gs) != 1 || !same(gs[0], want) {
		t.Fatalf("List = %+v", gs)
	}

	_, _, err = e.store.Exchange(e.ctx, code, verifier, hostedClient, hostedRedirect)
	wantErr(t, err, grant.ErrInvalidGrant)
	if gs := e.list(t, e.user); len(gs) != 1 {
		t.Fatalf("a second exchange changed the grants: %+v", gs)
	}
}

// Only the sha256 of the whole prefixed string is stored, for codes and both tokens.
func TestHashIsOfWholeString(t *testing.T) {
	e := setup(t)
	stored := func(table, s, prefix string) {
		t.Helper()
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE hash = $1`, sum(s)); n != 1 {
			t.Fatalf("%s rows by sha256 of the whole %q = %d, want 1", table, s, n)
		}
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE hash = $1 OR hash = $2`, sum(strings.TrimPrefix(s, prefix)), []byte(s)); n != 0 {
			t.Fatalf("%s holds the bare body's hash or the raw string of %q", table, s)
		}
	}
	code := e.code(t, request(hostedClient, hostedRedirect), e.allow(true, true))
	stored("assistant_code", code, "tpc_")
	tok, _, err := e.store.Exchange(e.ctx, code, verifier, hostedClient, hostedRedirect)
	if err != nil {
		t.Fatal(err)
	}
	stored("assistant_token", tok.Access, "tpa_")
	stored("assistant_token", tok.Refresh, "tpr_")
}

func TestExchangeChecksVerifier(t *testing.T) {
	e := setup(t)
	r := request(hostedClient, hostedRedirect)
	other := strings.Repeat("x", 43)
	code := e.code(t, r, e.allow(true, true))
	_, _, err := e.store.Exchange(e.ctx, code, other, hostedClient, hostedRedirect)
	wantErr(t, err, grant.ErrInvalidGrant)
	_, _, err = e.store.Exchange(e.ctx, code, verifier, hostedClient, hostedRedirect)
	wantErr(t, err, grant.ErrInvalidGrant) // burned by the wrong verifier

	// A verifier outside RFC 7636's form is refused even when its sha256 is the challenge.
	for _, bad := range []string{"short", strings.Repeat("a", 129), strings.Repeat("a", 42) + "+"} {
		r := request(hostedClient, hostedRedirect)
		r.Challenge = sum(bad)
		_, _, err := e.store.Exchange(e.ctx, e.code(t, r, e.allow(true, true)), bad, hostedClient, hostedRedirect)
		wantErr(t, err, grant.ErrInvalidGrant)
	}
	if gs := e.list(t, e.user); len(gs) != 0 {
		t.Fatalf("refused exchanges made grants: %+v", gs)
	}
}

func TestExchangeChecksClientAndRedirect(t *testing.T) {
	e := setup(t)
	for _, c := range []struct{ name, client, redirect string }{
		{"client", "https://chatgpt.com/oauth/client", hostedRedirect},
		{"redirect", hostedClient, "https://claude.ai/api/mcp/other"},
	} {
		code := e.code(t, request(hostedClient, hostedRedirect), e.allow(true, true))
		_, _, err := e.store.Exchange(e.ctx, code, verifier, c.client, c.redirect)
		wantErr(t, err, grant.ErrInvalidGrant)
		_, _, err = e.store.Exchange(e.ctx, code, verifier, hostedClient, hostedRedirect)
		wantErr(t, err, grant.ErrInvalidGrant) // burned by the refused exchange
	}
	// The token request repeats the authorization's redirect exactly: a loopback port differs, it is refused.
	code := e.code(t, request(localClient, localRedirect), e.allow(false, true))
	_, _, err := e.store.Exchange(e.ctx, code, verifier, localClient, "http://127.0.0.1:33419/callback")
	wantErr(t, err, grant.ErrInvalidGrant)

	tok, _ := e.connect(t, hostedClient, hostedRedirect, true)
	for _, bad := range []string{"", "tpc_", "nope", tok.Access, strings.Replace(tok.Access, "tpa_", "tpc_", 1)} {
		_, _, err := e.store.Exchange(e.ctx, bad, verifier, hostedClient, hostedRedirect)
		wantErr(t, err, grant.ErrInvalidGrant)
	}
	if gs := e.list(t, e.user); len(gs) != 1 {
		t.Fatalf("grants = %+v, want only the connected one", gs)
	}
}

func TestExpiredCodeAndRequest(t *testing.T) {
	e := setup(t)
	r := request(hostedClient, hostedRedirect)

	live := e.create(t, r)
	stale := e.create(t, r)
	denied := e.create(t, r)
	e.clk.advance(grant.RequestTTL - time.Second)
	if _, err := e.store.Request(e.ctx, live); err != nil {
		t.Fatalf("a request before its TTL: %v", err)
	}
	if _, _, err := e.store.Approve(e.ctx, live, e.allow(true, true)); err != nil {
		t.Fatalf("approving before the TTL: %v", err)
	}
	e.clk.advance(time.Second)
	_, err := e.store.Request(e.ctx, stale)
	wantErr(t, err, grant.ErrExpired)
	_, _, err = e.store.Approve(e.ctx, stale, e.allow(true, true))
	wantErr(t, err, grant.ErrExpired)
	_, err = e.store.Deny(e.ctx, denied)
	wantErr(t, err, grant.ErrExpired)

	code := e.code(t, r, e.allow(true, true))
	late := e.code(t, r, e.allow(true, true))
	e.clk.advance(grant.CodeTTL - time.Second)
	if _, _, err := e.store.Exchange(e.ctx, code, verifier, hostedClient, hostedRedirect); err != nil {
		t.Fatalf("exchanging before the code's TTL: %v", err)
	}
	e.clk.advance(time.Second)
	_, _, err = e.store.Exchange(e.ctx, late, verifier, hostedClient, hostedRedirect)
	wantErr(t, err, grant.ErrExpired)
	_, _, err = e.store.Exchange(e.ctx, late, verifier, hostedClient, hostedRedirect)
	wantErr(t, err, grant.ErrInvalidGrant) // an expired code is burned too
}

func TestApproveAndDenyConsumeRequest(t *testing.T) {
	e := setup(t)
	r := request(localClient, localRedirect)
	r.Scopes = []grant.Scope{grant.ScopeRead}
	id := e.create(t, r)
	got, err := e.store.Request(e.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != id || got.ClientID != localClient || got.RedirectURI != localRedirect || got.State != "state-1" ||
		got.Resource != resource || string(got.Challenge) != string(sum(verifier)) || !slices.Equal(got.Scopes, r.Scopes) ||
		!got.ExpiresAt.Equal(e.clk.t.Add(grant.RequestTTL)) {
		t.Fatalf("Request = %+v", got)
	}
	if _, _, err := e.store.Approve(e.ctx, id, e.allow(false, false)); err != nil {
		t.Fatal(err)
	}
	_, _, err = e.store.Approve(e.ctx, id, e.allow(false, false))
	wantErr(t, err, grant.ErrNotFound)
	_, err = e.store.Request(e.ctx, id)
	wantErr(t, err, grant.ErrNotFound)

	id = e.create(t, r)
	denied, err := e.store.Deny(e.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if denied.ID != id || denied.State != "state-1" || denied.RedirectURI != localRedirect {
		t.Fatalf("Deny = %+v", denied)
	}
	_, _, err = e.store.Approve(e.ctx, id, e.allow(false, true))
	wantErr(t, err, grant.ErrNotFound)
	_, err = e.store.Deny(e.ctx, uuid.New())
	wantErr(t, err, grant.ErrNotFound)

	bad := request(localClient, localRedirect)
	bad.Challenge = bad.Challenge[:31]
	if _, err := e.store.CreateRequest(e.ctx, bad); err == nil {
		t.Fatal("a 31-byte challenge was stored")
	}
	bad = request(localClient, localRedirect)
	bad.Scopes = []grant.Scope{"tasks:admin"}
	if _, err := e.store.CreateRequest(e.ctx, bad); err == nil {
		t.Fatal("an unknown scope was stored")
	}
}

func TestHostedGrantReplacedOnReconnect(t *testing.T) {
	e := setup(t)
	first, g1 := e.connect(t, hostedClient, hostedRedirect, true)
	other, ows := e.account(t)
	theirs := e.code(t, request(hostedClient, hostedRedirect), grant.Approval{User: other, Workspace: ows, ClientName: "Claude", Hosted: true, Write: true})
	their, _, err := e.store.Exchange(e.ctx, theirs, verifier, hostedClient, hostedRedirect)
	if err != nil {
		t.Fatal(err)
	}

	second, g2 := e.connect(t, hostedClient, hostedRedirect, true)
	if g2.ID == g1.ID {
		t.Fatal("reconnecting kept the grant id")
	}
	e.refused(t, first.Access)
	_, err = e.store.Refresh(e.ctx, first.Refresh, hostedClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	if g := e.verifies(t, second.Access); g.ID != g2.ID {
		t.Fatalf("Verify = %v, want the new grant %v", g.ID, g2.ID)
	}
	if gs := e.list(t, e.user); len(gs) != 1 || gs[0].ID != g2.ID {
		t.Fatalf("List = %+v, want only the new grant", gs)
	}
	// Another account's connection of the same assistant is its own.
	e.verifies(t, their.Access)
	if gs := e.list(t, other); len(gs) != 1 {
		t.Fatalf("the other account's grants = %+v", gs)
	}
}

// A hosted assistant that registers a new client per connection (dynamic registration) still has one connection per
// account: a hosted grant replaces the account's earlier hosted grant of the same known assistant, whatever its client
// id (ruling R51). Unknown hosted clients, assistants on a computer and another account's grants are untouched.
func TestHostedGrantReplacedByKnownAssistant(t *testing.T) {
	e := setup(t)
	connect := func(user, ws uuid.UUID, client, redirect, known string, hosted bool) (grant.Tokens, grant.Grant) {
		t.Helper()
		code := e.code(t, request(client, redirect), grant.Approval{User: user, Workspace: ws, ClientName: "ChatGPT", Known: known, Hosted: hosted, Write: true})
		tok, g, err := e.store.Exchange(e.ctx, code, verifier, client, redirect)
		if err != nil {
			t.Fatal(err)
		}
		return tok, g
	}
	const chatgpt = "https://chatgpt.com/connector_platform_oauth_redirect"
	first, _ := connect(e.user, e.ws, "tpcl_first", chatgpt, "chatgpt", true)
	other, ows := e.account(t)
	theirs, _ := connect(other, ows, "tpcl_theirs", chatgpt, "chatgpt", true)
	stranger, _ := connect(e.user, e.ws, "tpcl_stranger", "https://app.example/cb", "", true)
	strange2, _ := connect(e.user, e.ws, "tpcl_stranger2", "https://app.example/cb", "", true)
	laptop, _ := connect(e.user, e.ws, "tpcl_cli1", localRedirect, "claude-code", false)
	laptop2, _ := connect(e.user, e.ws, "tpcl_cli2", localRedirect, "claude-code", false)

	second, g2 := connect(e.user, e.ws, "tpcl_second", chatgpt, "chatgpt", true)
	e.refused(t, first.Access)
	if g := e.verifies(t, second.Access); g.ID != g2.ID {
		t.Fatalf("Verify = %v, want the new grant %v", g.ID, g2.ID)
	}
	for _, tok := range []grant.Tokens{theirs, stranger, strange2, laptop, laptop2} {
		e.verifies(t, tok.Access)
	}
	if gs := e.list(t, e.user); len(gs) != 5 {
		t.Fatalf("List = %+v, want ChatGPT's new grant, the two unknown apps and the two computers", gs)
	}
}

func TestLoopbackGrantsCoexist(t *testing.T) {
	e := setup(t)
	a, ga := e.connect(t, localClient, localRedirect, false)
	b, gb := e.connect(t, localClient, "http://127.0.0.1:51004/callback", false)
	if ga.ID == gb.ID || ga.Hosted || gb.Hosted {
		t.Fatalf("grants %+v and %+v", ga, gb)
	}
	if e.verifies(t, a.Access).ID != ga.ID || e.verifies(t, b.Access).ID != gb.ID {
		t.Fatal("each access token verifies as its own grant")
	}
	if gs := e.list(t, e.user); len(gs) != 2 {
		t.Fatalf("List = %+v, want both computers", gs)
	}
}

func TestRefreshRotates(t *testing.T) {
	e := setup(t)
	tok, g := e.connect(t, hostedClient, hostedRedirect, true)
	start := e.clk.t
	e.clk.advance(5 * time.Minute)

	_, err := e.store.Refresh(e.ctx, tok.Refresh, "https://chatgpt.com/oauth/client")
	wantErr(t, err, grant.ErrInvalidGrant)
	for _, bad := range []string{"", "tpr_", tok.Access, strings.Replace(tok.Access, "tpa_", "tpr_", 1)} {
		_, err := e.store.Refresh(e.ctx, bad, hostedClient)
		wantErr(t, err, grant.ErrInvalidGrant)
	}
	if n := e.count(t, `SELECT count(*) FROM assistant_token WHERE rotated_at IS NOT NULL`); n != 0 {
		t.Fatalf("refused refreshes rotated %d tokens", n)
	}

	next := e.refresh(t, tok.Refresh, hostedClient)
	if next.Access == tok.Access || next.Refresh == tok.Refresh || !strings.HasPrefix(next.Access, "tpa_") || !strings.HasPrefix(next.Refresh, "tpr_") {
		t.Fatalf("refresh returned %+v after %+v", next, tok)
	}
	if next.ExpiresIn != grant.AccessTTL || !slices.Equal(next.Scopes, g.Scopes) {
		t.Fatalf("refreshed tokens expire in %v with scopes %v", next.ExpiresIn, next.Scopes)
	}
	if n := e.count(t, `SELECT count(*) FROM assistant_token WHERE hash = $1 AND rotated_at = $2`, sum(tok.Refresh), e.clk.t); n != 1 {
		t.Fatal("the used refresh token is not marked rotated")
	}
	if gs := e.list(t, e.user); len(gs) != 1 || !gs[0].LastUsedAt.Equal(e.clk.t) {
		t.Fatalf("a refresh is a use: List = %+v", gs)
	}
	e.verifies(t, tok.Access) // the old access token lives out its hour
	e.verifies(t, next.Access)

	e.clk.t = start.Add(grant.AccessTTL)
	e.refused(t, tok.Access)
	e.verifies(t, next.Access)
	e.refresh(t, next.Refresh, hostedClient)
}

// A client's retry of a lost answer within the grace gets a new pair, again and again; the pair each retry supersedes
// stops working, and the grant lives on.
func TestRefreshReuseWithinGrace(t *testing.T) {
	e := setup(t)
	tok, _ := e.connect(t, hostedClient, hostedRedirect, true)
	first := e.refresh(t, tok.Refresh, hostedClient)
	e.clk.advance(10 * time.Second)
	again := e.refresh(t, tok.Refresh, hostedClient)
	e.clk.advance(10 * time.Second)
	last := e.refresh(t, tok.Refresh, hostedClient)

	if again.Access == first.Access || again.Refresh == first.Refresh || last.Access == again.Access || last.Refresh == again.Refresh {
		t.Fatal("a retry returned a pair already minted")
	}
	e.refused(t, first.Access)
	e.refused(t, again.Access)
	e.verifies(t, tok.Access)
	e.verifies(t, last.Access)
	e.refresh(t, last.Refresh, hostedClient)
	if gs := e.list(t, e.user); len(gs) != 1 {
		t.Fatalf("a retry within the grace revoked the grant: %+v", gs)
	}
}

// A stolen refresh token replayed within the grace of the real client's rotation supersedes the real client's pair;
// when the real client presents its superseded refresh token, both holders are known and the grant goes.
func TestRefreshSupersededRevokesGrant(t *testing.T) {
	e := setup(t)
	tok, _ := e.connect(t, hostedClient, hostedRedirect, true)
	owner := e.refresh(t, tok.Refresh, hostedClient)
	e.clk.advance(10 * time.Second)
	stolen := e.refresh(t, tok.Refresh, hostedClient)
	e.clk.advance(30 * time.Minute) // within the thief's access token's hour: only a revocation refuses it

	_, err := e.store.Refresh(e.ctx, owner.Refresh, hostedClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	e.refused(t, stolen.Access)
	_, err = e.store.Refresh(e.ctx, stolen.Refresh, hostedClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	if gs := e.list(t, e.user); len(gs) != 0 {
		t.Fatalf("grants after a superseded refresh token came back = %+v", gs)
	}
}

func TestRefreshReuseRevokesGrant(t *testing.T) {
	e := setup(t)
	tok, _ := e.connect(t, hostedClient, hostedRedirect, true)
	next := e.refresh(t, tok.Refresh, hostedClient)
	e.clk.advance(grant.RefreshGrace + time.Second)

	_, err := e.store.Refresh(e.ctx, tok.Refresh, hostedClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	e.refused(t, tok.Access)
	e.refused(t, next.Access)
	_, err = e.store.Refresh(e.ctx, next.Refresh, hostedClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	if gs := e.list(t, e.user); len(gs) != 0 {
		t.Fatalf("grants after a detected reuse = %+v", gs)
	}
}

// A retry within the grace whose first rotation's refresh token was already used means two holders: the grant goes.
func TestRefreshReuseAfterChildRotatedRevokesGrant(t *testing.T) {
	e := setup(t)
	tok, _ := e.connect(t, hostedClient, hostedRedirect, true)
	first := e.refresh(t, tok.Refresh, hostedClient)
	e.clk.advance(5 * time.Second)
	second := e.refresh(t, first.Refresh, hostedClient)
	e.clk.advance(5 * time.Second)

	_, err := e.store.Refresh(e.ctx, tok.Refresh, hostedClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	e.refused(t, second.Access)
	if gs := e.list(t, e.user); len(gs) != 0 {
		t.Fatalf("grants = %+v, want none", gs)
	}
}

// A refresh racing a revocation must not deadlock: both lock the grant before its tokens. The transaction holds the
// grant's row as a revocation's DELETE does, the refresh starts and waits, then the revocation reaches the tokens.
func TestRefreshWaitsForRevocation(t *testing.T) {
	e := setup(t)
	tok, g := e.connect(t, hostedClient, hostedRedirect, true)
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	if _, err := tx.Exec(e.ctx, `SELECT 1 FROM assistant_grant WHERE id = $1 FOR UPDATE`, g.ID); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := e.store.Refresh(e.ctx, tok.Refresh, hostedClient)
		done <- err
	}()
	deadline := time.Now().Add(10 * time.Second)
	for e.count(t, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("the refresh never waited for the grant")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := e.store.Revoke(e.ctx, tx, e.user, g.ID); err != nil {
		t.Fatalf("Revoke: %v", err)
	}
	if err := tx.Commit(e.ctx); err != nil {
		t.Fatal(err)
	}
	wantErr(t, <-done, grant.ErrInvalidGrant)
}

func TestVerifyRejectsRevokedExpiredAndIdle(t *testing.T) {
	e := setup(t)
	for _, bad := range []string{"", "tpa_", "nope", strings.Repeat("a", 47)} {
		e.refused(t, bad)
	}

	revoked, g := e.connect(t, localClient, localRedirect, false)
	e.refused(t, revoked.Refresh) // a refresh token is not an access token
	other, _ := e.account(t)
	wantErr(t, e.store.Revoke(e.ctx, e.pool, other, g.ID), grant.ErrNotFound)
	e.verifies(t, revoked.Access)
	if err := e.store.Revoke(e.ctx, e.pool, e.user, g.ID); err != nil {
		t.Fatal(err)
	}
	e.refused(t, revoked.Access)
	_, err := e.store.Refresh(e.ctx, revoked.Refresh, localClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	wantErr(t, e.store.Revoke(e.ctx, e.pool, e.user, g.ID), grant.ErrNotFound)

	expiring, _ := e.connect(t, localClient, localRedirect, false)
	idle, _ := e.connect(t, localClient, localRedirect, false)
	// Push the idle grant's access token past its hour so only the grant's idleness can refuse it.
	if _, err := e.pool.Exec(e.ctx, `UPDATE assistant_token SET expires_at = expires_at + interval '1000 days' WHERE hash = $1`, sum(idle.Access)); err != nil {
		t.Fatal(err)
	}
	e.clk.advance(grant.AccessTTL - time.Second)
	e.verifies(t, expiring.Access)
	e.clk.advance(time.Second)
	e.refused(t, expiring.Access)

	e.clk.advance(grant.GrantIdle - grant.AccessTTL - time.Second)
	e.verifies(t, idle.Access) // a use slides the grant's expiry
	e.clk.advance(grant.GrantIdle - time.Second)
	e.verifies(t, idle.Access)
	e.clk.advance(grant.GrantIdle)
	e.refused(t, idle.Access)
	if gs := e.list(t, e.user); len(gs) != 0 {
		t.Fatalf("List shows idle grants: %+v", gs)
	}
}

func TestScopesFollowWriteSwitch(t *testing.T) {
	e := setup(t)
	for _, c := range []struct {
		asked []grant.Scope
		write bool
		want  []grant.Scope
	}{
		{both, true, both},
		{both, false, []grant.Scope{grant.ScopeRead}},
		{[]grant.Scope{grant.ScopeRead}, true, []grant.Scope{grant.ScopeRead}},
	} {
		r := request(localClient, localRedirect)
		r.Scopes = c.asked
		tok, g, err := e.store.Exchange(e.ctx, e.code(t, r, e.allow(false, c.write)), verifier, localClient, localRedirect)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(tok.Scopes, c.want) || !slices.Equal(g.Scopes, c.want) || !slices.Equal(e.verifies(t, tok.Access).Scopes, c.want) {
			t.Fatalf("asked %v, write %v: tokens %v, grant %v, want %v", c.asked, c.write, tok.Scopes, g.Scopes, c.want)
		}
	}
}

func TestVerifyTouchesLastUsedOncePerMinute(t *testing.T) {
	e := setup(t)
	tok, g := e.connect(t, hostedClient, hostedRedirect, true)
	start := e.clk.t
	lastUsed := func() time.Time {
		t.Helper()
		gs := e.list(t, e.user)
		if len(gs) != 1 {
			t.Fatalf("List = %+v", gs)
		}
		return gs[0].LastUsedAt
	}
	expires := func() time.Time {
		t.Helper()
		var at time.Time
		if err := e.pool.QueryRow(e.ctx, `SELECT expires_at FROM assistant_grant WHERE id = $1`, g.ID).Scan(&at); err != nil {
			t.Fatal(err)
		}
		return at
	}

	e.clk.advance(30 * time.Second)
	if v := e.verifies(t, tok.Access); !v.LastUsedAt.Equal(start) || !lastUsed().Equal(start) {
		t.Fatalf("touched after 30 s: %v", v.LastUsedAt)
	}
	e.clk.advance(31 * time.Second)
	touched := e.clk.t
	if v := e.verifies(t, tok.Access); !v.LastUsedAt.Equal(touched) || !lastUsed().Equal(touched) {
		t.Fatalf("not touched after 61 s: %v", v.LastUsedAt)
	}
	if !expires().Equal(touched.Add(grant.GrantIdle)) {
		t.Fatalf("expires_at = %v, want the touch + GrantIdle", expires())
	}
	e.clk.advance(30 * time.Second)
	e.verifies(t, tok.Access)
	if !lastUsed().Equal(touched) {
		t.Fatal("touched twice within a minute")
	}
}

func TestRevokeAllEndsGrantsAndCodes(t *testing.T) {
	e := setup(t)
	hosted, _ := e.connect(t, hostedClient, hostedRedirect, true)
	local, _ := e.connect(t, localClient, localRedirect, false)
	pending := e.code(t, request(localClient, localRedirect), e.allow(false, true))
	other, ows := e.account(t)
	theirs := e.code(t, request(localClient, localRedirect), grant.Approval{User: other, Workspace: ows, ClientName: "Codex"})
	their, _, err := e.store.Exchange(e.ctx, theirs, verifier, localClient, localRedirect)
	if err != nil {
		t.Fatal(err)
	}

	// RevokeAll writes through the caller's db: a rolled-back transaction revokes nothing.
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.store.RevokeAll(e.ctx, tx, e.user); err != nil {
		t.Fatal(err)
	}
	if err := tx.Rollback(e.ctx); err != nil {
		t.Fatal(err)
	}
	e.verifies(t, hosted.Access)

	if err := e.store.RevokeAll(e.ctx, e.pool, e.user); err != nil {
		t.Fatal(err)
	}
	e.refused(t, hosted.Access)
	e.refused(t, local.Access)
	_, err = e.store.Refresh(e.ctx, local.Refresh, localClient)
	wantErr(t, err, grant.ErrInvalidGrant)
	_, _, err = e.store.Exchange(e.ctx, pending, verifier, localClient, localRedirect)
	wantErr(t, err, grant.ErrInvalidGrant)
	if gs := e.list(t, e.user); len(gs) != 0 {
		t.Fatalf("grants after RevokeAll = %+v", gs)
	}
	e.verifies(t, their.Access)
}
