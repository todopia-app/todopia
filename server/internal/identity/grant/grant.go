package grant

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/secret"
	"todopia/server/internal/platform/db/q"
)

// Scope is what a grant lets an assistant do.
type Scope string

// The scopes: every grant reads; tasks:write is the consent page's switch.
const (
	ScopeRead  Scope = "tasks:read"
	ScopeWrite Scope = "tasks:write"
)

// Lifetimes, all on the injected clock.
const (
	// AccessTTL is an access token's life.
	AccessTTL = time.Hour
	// GrantIdle ends a grant unused for this long (a use is a verified access token or a refresh).
	GrantIdle = 90 * 24 * time.Hour
	// CodeTTL is how long an authorization code can be exchanged.
	CodeTTL = 60 * time.Second
	// RequestTTL is how long a pending authorization request waits for Allow or Cancel.
	RequestTTL = 10 * time.Minute
	// RefreshGrace is how long after its rotation a refresh token may be presented again (a client's retry of a
	// lost answer) before its reuse revokes the grant.
	RefreshGrace = 30 * time.Second
)

// touchEvery is the least age of last_used_at before Verify moves it.
const touchEvery = time.Minute

var (
	// ErrNotFound is an unknown (or already answered) request, or a grant that is not the account's.
	ErrNotFound = errors.New("grant: not found")
	// ErrExpired is a request or code past its TTL.
	ErrExpired = errors.New("grant: expired")
	// ErrInvalidGrant is a code or refresh token that is malformed, unknown, used, or bound to another client,
	// redirect or verifier (OAuth's invalid_grant).
	ErrInvalidGrant = errors.New("grant: invalid grant")
	// ErrInvalidToken is an access token that is malformed, unknown, expired, or whose grant ended.
	ErrInvalidToken = errors.New("grant: invalid token")
)

// Request is a checked authorization request waiting for the person's answer. ID and ExpiresAt are set by
// CreateRequest; Challenge is the decoded S256 challenge (32 bytes).
type Request struct {
	ID                                     uuid.UUID
	ClientID, RedirectURI, State, Resource string
	Challenge                              []byte
	Scopes                                 []Scope
	ExpiresAt                              time.Time
}

// Grant is what a person allowed one assistant: a connection.
type Grant struct {
	ID, UserID, WorkspaceID uuid.UUID
	ClientID, ClientName    string
	// Known is the known assistant's key (KnownOf) the consent page showed at approval, "" when none matched.
	Known string
	// Hosted is a redirect that is not native (IsNative): at most one such grant per account and client, replaced on
	// reconnect.
	Hosted bool
	Scopes []Scope
	// Zone is the browser's IANA zone at Allow, "" when unknown.
	Zone                  string
	CreatedAt, LastUsedAt time.Time
}

// Tokens is a token endpoint's answer: the raw secrets (never stored), the access token's life and the scopes.
type Tokens struct {
	Access, Refresh string
	ExpiresIn       time.Duration
	Scopes          []Scope
}

// Approval is the person's Allow on the consent page.
type Approval struct {
	User, Workspace uuid.UUID
	ClientName      string
	// Known is the known assistant's key the consent page showed (viewOf), kept on the grant.
	Known string
	// Hosted and Write: see Grant.Hosted; Write grants tasks:write when the request asked for it.
	Hosted, Write bool
	Zone          string
}

// Store persists clients, requests, codes, grants and tokens.
type Store struct {
	pool  *pgxpool.Pool
	q     *q.Queries
	now   func() time.Time
	fetch Fetcher
}

// NewStore returns a Store that fetches client metadata with NewFetcher; now supplies the clock for every expiry
// decision.
func NewStore(pool *pgxpool.Pool, now func() time.Time) *Store {
	return &Store{pool: pool, q: q.New(pool), now: now, fetch: NewFetcher()}
}

// CreateRequest stores a checked authorization request for RequestTTL and returns its id (random: it appears in the
// consent page's address).
func (s *Store) CreateRequest(ctx context.Context, r Request) (uuid.UUID, error) {
	if len(r.Challenge) != sha256.Size {
		return uuid.Nil, fmt.Errorf("grant: challenge must be %d bytes", sha256.Size)
	}
	for _, sc := range r.Scopes {
		if sc != ScopeRead && sc != ScopeWrite {
			return uuid.Nil, fmt.Errorf("grant: unknown scope %q", sc)
		}
	}
	id := uuid.New()
	err := s.q.CreateAssistantRequest(ctx, q.CreateAssistantRequestParams{
		ID: pgUUID(id), ClientID: r.ClientID, RedirectUri: r.RedirectURI, State: r.State, Resource: r.Resource,
		Challenge: r.Challenge, Scopes: strs(r.Scopes), ExpiresAt: ts(s.now().Add(RequestTTL)),
	})
	if err != nil {
		return uuid.Nil, fmt.Errorf("grant: create request: %w", err)
	}
	return id, nil
}

// Request returns the pending request id: ErrNotFound when unknown or answered, ErrExpired past its TTL.
func (s *Store) Request(ctx context.Context, id uuid.UUID) (Request, error) {
	row, err := s.q.GetAssistantRequest(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Request{}, ErrNotFound
	}
	if err != nil {
		return Request{}, fmt.Errorf("grant: get request: %w", err)
	}
	if !row.ExpiresAt.Time.After(s.now()) {
		return Request{}, ErrExpired
	}
	return requestOf(row), nil
}

// Approve answers request id with the person's Allow: it deletes the request and returns a single-use code (CodeTTL)
// that carries the approval, with the request for the redirect. The scopes granted are tasks:read, and tasks:write
// when a.Write and the request asked for it. A request answered once is ErrNotFound; an expired one is ErrExpired
// (and deleted).
func (s *Store) Approve(ctx context.Context, id uuid.UUID, a Approval) (code string, r Request, err error) {
	err = s.inTx(ctx, func(qs *q.Queries) error {
		code, r, err = s.ApproveIn(ctx, qs, id, a)
		return err
	})
	if err != nil {
		return "", Request{}, err
	}
	return code, r, nil
}

// ApproveIn is Approve with the queries of the caller's transaction, for an Allow that changes something else with it
// (the consent page's Money and Journal, ADR 0103): both are kept or neither. The caller rolls back on any error, so
// an expired request stays until it is pruned.
func (s *Store) ApproveIn(ctx context.Context, qs *q.Queries, id uuid.UUID, a Approval) (code string, r Request, err error) {
	if code, err = newToken(prefixCode); err != nil {
		return "", Request{}, err
	}
	row, err := qs.TakeAssistantRequest(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return "", Request{}, ErrNotFound
	}
	if err != nil {
		return "", Request{}, fmt.Errorf("grant: take request: %w", err)
	}
	now := s.now()
	if !row.ExpiresAt.Time.After(now) {
		return "", Request{}, ErrExpired
	}
	r = requestOf(row)
	codeID, err := uuid.NewV7()
	if err != nil {
		return "", Request{}, fmt.Errorf("grant: code id: %w", err)
	}
	err = qs.CreateAssistantCode(ctx, q.CreateAssistantCodeParams{
		ID: pgUUID(codeID), Hash: secret.Hash(code), UserID: pgUUID(a.User), WorkspaceID: pgUUID(a.Workspace),
		ClientID: r.ClientID, ClientName: a.ClientName, Hosted: a.Hosted, Known: a.Known, Scopes: strs(granted(r.Scopes, a.Write)),
		Zone: a.Zone, RedirectUri: r.RedirectURI, Challenge: r.Challenge, ExpiresAt: ts(now.Add(CodeTTL)),
	})
	if err != nil {
		return "", Request{}, fmt.Errorf("grant: create code: %w", err)
	}
	return code, r, nil
}

// Deny answers request id with the person's Cancel: it deletes the request and returns it for the redirect. Errors
// as Approve's.
func (s *Store) Deny(ctx context.Context, id uuid.UUID) (Request, error) {
	row, err := s.q.TakeAssistantRequest(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Request{}, ErrNotFound
	}
	if err != nil {
		return Request{}, fmt.Errorf("grant: take request: %w", err)
	}
	if !row.ExpiresAt.Time.After(s.now()) {
		return Request{}, ErrExpired
	}
	return requestOf(row), nil
}

// Exchange consumes code and, when it is unexpired, bound to clientID and redirectURI, and sha256(verifier) is its
// challenge, creates the grant and mints its first token pair, all in one transaction. A hosted client's grant
// replaces the account's earlier hosted grant of the same client, or of the same known assistant (its non-empty
// Known: a hosted vendor may register a client per connection, ruling R51), and its tokens. The code is deleted on every outcome that
// reaches the database, so it is tried once: a refused code is ErrInvalidGrant, an expired one ErrExpired.
func (s *Store) Exchange(ctx context.Context, code, verifier, clientID, redirectURI string) (Tokens, Grant, error) {
	if !wellFormed(code, prefixCode) {
		return Tokens{}, Grant{}, ErrInvalidGrant
	}
	var tok Tokens
	var g Grant
	err := s.inTx(ctx, func(qs *q.Queries) error {
		row, err := qs.TakeAssistantCode(ctx, secret.Hash(code))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInvalidGrant
		}
		if err != nil {
			return fmt.Errorf("grant: take code: %w", err)
		}
		now := s.now()
		if !row.ExpiresAt.Time.After(now) {
			return ErrExpired
		}
		if row.ClientID != clientID || row.RedirectUri != redirectURI {
			return ErrInvalidGrant
		}
		if !secret.VerifierMatches(verifier, row.Challenge) {
			return ErrInvalidGrant
		}
		if row.Hosted {
			err := qs.DeleteHostedAssistantGrant(ctx, q.DeleteHostedAssistantGrantParams{UserID: row.UserID, ClientID: row.ClientID, Known: row.Known})
			if err != nil {
				return fmt.Errorf("grant: replace hosted grant: %w", err)
			}
		}
		id, err := uuid.NewV7()
		if err != nil {
			return fmt.Errorf("grant: grant id: %w", err)
		}
		created, err := qs.CreateAssistantGrant(ctx, q.CreateAssistantGrantParams{
			ID: pgUUID(id), UserID: row.UserID, WorkspaceID: row.WorkspaceID, ClientID: row.ClientID,
			ClientName: row.ClientName, Hosted: row.Hosted, Known: row.Known, Scopes: row.Scopes, Zone: row.Zone,
			ExpiresAt: ts(now.Add(GrantIdle)), Now: ts(now),
		})
		if err != nil {
			return fmt.Errorf("grant: create grant: %w", err)
		}
		g = grantOf(created)
		tok, err = mint(ctx, qs, g, uuid.Nil, now)
		return err
	})
	if err != nil {
		return Tokens{}, Grant{}, err
	}
	return tok, g, nil
}

// Refresh rotates refresh, presented by clientID: it is marked rotated and a new pair is minted; the old access
// token lives out its TTL. Presenting a rotated refresh token again within RefreshGrace of its rotation (a client's
// retry of a lost answer) mints another pair and supersedes the one that rotation minted: its access token is
// deleted and its refresh token kept as a revoked marker. Presenting a rotated refresh token after the grace, a
// superseded one, or retrying once the superseded pair's refresh token was itself used means two holders: the whole
// grant is revoked. Every refusal is ErrInvalidGrant.
func (s *Store) Refresh(ctx context.Context, refresh, clientID string) (Tokens, error) {
	if !wellFormed(refresh, prefixRefresh) {
		return Tokens{}, ErrInvalidGrant
	}
	var tok Tokens
	err := s.inTx(ctx, func(qs *q.Queries) error {
		hash := secret.Hash(refresh)
		g, err := qs.LockAssistantGrantOfRefresh(ctx, hash)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInvalidGrant
		}
		if err != nil {
			return fmt.Errorf("grant: lock grant: %w", err)
		}
		// Read under the grant's lock, so a concurrent refresh's rotation is seen.
		row, err := qs.GetAssistantRefresh(ctx, hash)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInvalidGrant
		}
		if err != nil {
			return fmt.Errorf("grant: get refresh token: %w", err)
		}
		now := s.now()
		if g.ClientID != clientID || !g.ExpiresAt.Time.After(now) || !row.ExpiresAt.Time.After(now) {
			return ErrInvalidGrant
		}
		if row.SupersededAt.Valid {
			// Its pair was replaced by a retry of its parent: whoever presents it is the other holder.
			return revokeReused(ctx, qs, g.ID)
		}
		if row.RotatedAt.Valid {
			if now.Sub(row.RotatedAt.Time) > RefreshGrace {
				return revokeReused(ctx, qs, g.ID)
			}
			superseded, err := qs.SupersedeAssistantRefreshChildren(ctx, q.SupersedeAssistantRefreshChildrenParams{ParentID: row.ID, SupersededAt: ts(now)})
			if err != nil {
				return fmt.Errorf("grant: supersede the rotation's refresh token: %w", err)
			}
			for _, rotated := range superseded {
				if rotated.Valid {
					return revokeReused(ctx, qs, g.ID)
				}
			}
			if err := qs.DeleteAssistantAccessChildren(ctx, row.ID); err != nil {
				return fmt.Errorf("grant: revoke the rotation's access token: %w", err)
			}
		} else if err := qs.RotateAssistantToken(ctx, q.RotateAssistantTokenParams{ID: row.ID, RotatedAt: ts(now)}); err != nil {
			return fmt.Errorf("grant: rotate refresh token: %w", err)
		}
		if err := qs.TouchAssistantGrant(ctx, q.TouchAssistantGrantParams{ID: g.ID, LastUsedAt: ts(now), ExpiresAt: ts(now.Add(GrantIdle))}); err != nil {
			return fmt.Errorf("grant: touch grant: %w", err)
		}
		tok, err = mint(ctx, qs, grantOf(g), row.ID.Bytes, now)
		return err
	})
	if err != nil {
		return Tokens{}, err
	}
	return tok, nil
}

// revokeReused deletes the grant id (its tokens cascade) after a refresh token's reuse and refuses the refresh; the
// caller commits the deletion.
func revokeReused(ctx context.Context, qs *q.Queries, id pgtype.UUID) error {
	if err := qs.DeleteAssistantGrant(ctx, id); err != nil {
		return fmt.Errorf("grant: revoke reused grant: %w", err)
	}
	return ErrInvalidGrant
}

// Verify returns the grant of access, an unexpired access token of an unexpired grant, or ErrInvalidToken. A use
// moves the grant's last_used_at (and its idle expiry) at most once a minute.
func (s *Store) Verify(ctx context.Context, access string) (Grant, error) {
	if !wellFormed(access, prefixAccess) {
		return Grant{}, ErrInvalidToken
	}
	row, err := s.q.GetAssistantAccess(ctx, secret.Hash(access))
	if errors.Is(err, pgx.ErrNoRows) {
		return Grant{}, ErrInvalidToken
	}
	if err != nil {
		return Grant{}, fmt.Errorf("grant: get access token: %w", err)
	}
	now := s.now()
	if !row.TokenExpiresAt.Time.After(now) || !row.AssistantGrant.ExpiresAt.Time.After(now) {
		return Grant{}, ErrInvalidToken
	}
	g := grantOf(row.AssistantGrant)
	if now.Sub(g.LastUsedAt) >= touchEvery {
		err := s.q.TouchAssistantGrant(ctx, q.TouchAssistantGrantParams{ID: pgUUID(g.ID), LastUsedAt: ts(now), ExpiresAt: ts(now.Add(GrantIdle))})
		if err != nil {
			return Grant{}, fmt.Errorf("grant: touch grant: %w", err)
		}
		g.LastUsedAt = now
	}
	return g, nil
}

// List returns the account's live grants, newest first.
func (s *Store) List(ctx context.Context, user uuid.UUID) ([]Grant, error) {
	rows, err := s.q.ListAssistantGrants(ctx, q.ListAssistantGrantsParams{UserID: pgUUID(user), ExpiresAt: ts(s.now())})
	if err != nil {
		return nil, fmt.Errorf("grant: list grants: %w", err)
	}
	out := make([]Grant, 0, len(rows))
	for _, r := range rows {
		out = append(out, grantOf(r))
	}
	return out, nil
}

// Revoke deletes the account's grant and its tokens on db (the pool or the caller's transaction); a grant that is
// not the account's is ErrNotFound.
func (s *Store) Revoke(ctx context.Context, db q.DBTX, user, grant uuid.UUID) error {
	n, err := q.New(db).DeleteUserAssistantGrant(ctx, q.DeleteUserAssistantGrantParams{ID: pgUUID(grant), UserID: pgUUID(user)})
	if err != nil {
		return fmt.Errorf("grant: revoke: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// RevokeAll deletes every grant of the account, with its tokens, and its codes not yet exchanged, on db (the caller's
// transaction, so they go with the sessions it revokes).
func (s *Store) RevokeAll(ctx context.Context, db q.DBTX, user uuid.UUID) error {
	qs := q.New(db)
	if err := qs.DeleteUserAssistantCodes(ctx, pgUUID(user)); err != nil {
		return fmt.Errorf("grant: revoke codes: %w", err)
	}
	if err := qs.DeleteUserAssistantGrants(ctx, pgUUID(user)); err != nil {
		return fmt.Errorf("grant: revoke grants: %w", err)
	}
	return nil
}

// mint stores a new access and refresh token of g, minted by rotating the refresh token parent (uuid.Nil for the
// exchange's pair).
func mint(ctx context.Context, qs *q.Queries, g Grant, parent uuid.UUID, now time.Time) (Tokens, error) {
	tok := Tokens{ExpiresIn: AccessTTL, Scopes: g.Scopes}
	for _, t := range []struct {
		out     *string
		prefix  string
		kind    int16
		expires time.Time
	}{
		{&tok.Access, prefixAccess, kindAccess, now.Add(AccessTTL)},
		{&tok.Refresh, prefixRefresh, kindRefresh, now.Add(GrantIdle)},
	} {
		raw, err := newToken(t.prefix)
		if err != nil {
			return Tokens{}, err
		}
		id, err := uuid.NewV7()
		if err != nil {
			return Tokens{}, fmt.Errorf("grant: token id: %w", err)
		}
		err = qs.CreateAssistantToken(ctx, q.CreateAssistantTokenParams{
			ID: pgUUID(id), Hash: secret.Hash(raw), GrantID: pgUUID(g.ID), Kind: t.kind,
			ParentID: pgtype.UUID{Bytes: parent, Valid: parent != uuid.Nil}, ExpiresAt: ts(t.expires),
		})
		if err != nil {
			return Tokens{}, fmt.Errorf("grant: create token: %w", err)
		}
		*t.out = raw
	}
	return tok, nil
}

// inTx runs fn in a transaction on the pool. It commits when fn returns nil or a refusal (ErrNotFound, ErrExpired,
// ErrInvalidGrant), so a consumed request or code and a revoked grant stay consumed and revoked, and rolls back on
// any other error.
func (s *Store) inTx(ctx context.Context, fn func(qs *q.Queries) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("grant: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	ferr := fn(q.New(tx))
	if ferr != nil && !errors.Is(ferr, ErrNotFound) && !errors.Is(ferr, ErrExpired) && !errors.Is(ferr, ErrInvalidGrant) {
		return ferr
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("grant: commit: %w", err)
	}
	return ferr
}

// granted is what an Allow grants of the scopes asked: always tasks:read (the consent page says the assistant will
// see the plan), tasks:write when asked and switched on.
func granted(asked []Scope, write bool) []Scope {
	out := []Scope{ScopeRead}
	if write && slices.Contains(asked, ScopeWrite) {
		out = append(out, ScopeWrite)
	}
	return out
}

func requestOf(r q.AssistantRequest) Request {
	return Request{
		ID: r.ID.Bytes, ClientID: r.ClientID, RedirectURI: r.RedirectUri, State: r.State, Resource: r.Resource,
		Challenge: r.Challenge, Scopes: scopes(r.Scopes), ExpiresAt: r.ExpiresAt.Time,
	}
}

func grantOf(r q.AssistantGrant) Grant {
	return Grant{
		ID: r.ID.Bytes, UserID: r.UserID.Bytes, WorkspaceID: r.WorkspaceID.Bytes, ClientID: r.ClientID,
		ClientName: r.ClientName, Known: r.Known, Hosted: r.Hosted, Scopes: scopes(r.Scopes), Zone: r.Zone,
		CreatedAt: r.CreatedAt.Time, LastUsedAt: r.LastUsedAt.Time,
	}
}

func scopes(ss []string) []Scope {
	out := make([]Scope, len(ss))
	for i, s := range ss {
		out[i] = Scope(s)
	}
	return out
}

func strs(sc []Scope) []string {
	out := make([]string, len(sc))
	for i, s := range sc {
		out[i] = string(s)
	}
	return out
}

func pgUUID(id uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }

func ts(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }
