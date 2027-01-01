package engine

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

var rejectCodes = map[planner.Code]pb.RejectCode{
	planner.CodeDeleted:         pb.RejectCode_REJECT_CODE_DELETED,
	planner.CodeNotFound:        pb.RejectCode_REJECT_CODE_NOT_FOUND,
	planner.CodeInvalid:         pb.RejectCode_REJECT_CODE_INVALID,
	planner.CodeDepthExceeded:   pb.RejectCode_REJECT_CODE_DEPTH_EXCEEDED,
	planner.CodeCycle:           pb.RejectCode_REJECT_CODE_CYCLE,
	planner.CodeInboxImmutable:  pb.RejectCode_REJECT_CODE_INBOX_IMMUTABLE,
	planner.CodeHasChildren:     pb.RejectCode_REJECT_CODE_HAS_CHILDREN,
	planner.CodeForbidden:       pb.RejectCode_REJECT_CODE_FORBIDDEN,
	planner.CodeQuotaExceeded:   pb.RejectCode_REJECT_CODE_QUOTA_EXCEEDED,
	planner.CodePaymentRequired: pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED,
}

func rejectResult(cmid string, code pb.RejectCode, format string, args ...any) *pb.MutationResult {
	return &pb.MutationResult{ClientMutId: cmid, Result: &pb.MutationResult_Reject{
		Reject: &pb.Reject{Code: code, Message: fmt.Sprintf(format, args...)}}}
}

func ackResult(cmid string, syncID uint64) *pb.MutationResult {
	return &pb.MutationResult{ClientMutId: cmid, Result: &pb.MutationResult_Ack{Ack: &pb.Ack{SyncId: syncID}}}
}

func domainResult(cmid string, pe *planner.Error) *pb.MutationResult {
	code, ok := rejectCodes[pe.Code]
	if !ok {
		code = pb.RejectCode_REJECT_CODE_INVALID
	}
	return rejectResult(cmid, code, "%s", pe.Message)
}

// push is the state of one apply transaction.
type push struct {
	e        *Engine
	tx       pgx.Tx
	qs       *q.Queries
	ws       uuid.UUID
	now      time.Time
	syncID   int64
	syncedID int64 // last value persisted to workspace.last_sync_id
	changes  []Change
	applied  map[uuid.UUID]q.AppliedMutation
	// noAccess: the workspace's entitlement ended (billing spec §5.3, ADR 0064); only user_settings
	// mutations apply, every other one is refused with PAYMENT_REQUIRED. The zero value (access) is
	// what the server's own paths (ApplySystem*) use: the gate is for clients only.
	noAccess bool
}

// HasAccess reports whether a workspace may write data: no entitlement row (an account the billing
// block has not reconciled yet, or billing off), an access_until of NULL (lifetime, unlimited) or one
// after now (billing spec §5.3). It is the one Go definition: the push gate and api/billingapi's HTTP
// write gate call it; the pauses' SQL predicate (`NOT EXISTS … access_until <= @now`) says the same.
func HasAccess(ent q.Entitlement, found bool, now time.Time) bool {
	return !found || !ent.AccessUntil.Valid || ent.AccessUntil.Time.After(now)
}

// HasFull reports whether a workspace has the full version (ADR 0110): access, and no full_until that has passed — an
// account that owns Chill keeps its access after its trial, year or subscription ends, without external calendars, AI
// assistants and imports. It is the one Go definition: api/billingapi's gate calls it, and the calendar jobs' SQL
// predicate (`access_until <= @now OR full_until <= @now`) says the opposite of the same.
func HasFull(ent q.Entitlement, found bool, now time.Time) bool {
	return HasAccess(ent, found, now) && (!ent.FullUntil.Valid || ent.FullUntil.Time.After(now))
}

// Apply applies a push of at most 100 mutations in one transaction, serialized
// per workspace, and returns one result per mutation (spec §4.3). A rejected
// mutation does not abort the push; an infrastructure error rolls everything
// back and is returned. A workspace without access (its entitlement, read once
// after the workspace lock) has only its user_settings mutations applied; every
// other mutation is REJECT_CODE_PAYMENT_REQUIRED, written, logged and recorded
// nowhere, so it is accepted under the same client_mut_id once access returns
// (billing spec §5.3, ADR 0064). A workspace deleted while the push waited for its lock
// is ErrWorkspaceNotFound. Changes are published only after COMMIT.
func (e *Engine) Apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation) ([]*pb.MutationResult, error) {
	if len(muts) == 0 {
		return []*pb.MutationResult{}, nil
	}
	return e.apply(ctx, ws, user, muts, nil)
}

// Build makes a push's mutations inside it: qs reads in its transaction, after the workspace lock, so nothing another
// device writes can come between what is read and what is written.
type Build func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error)

// ApplyFn is Apply for mutations that are made from what is stored (ADR 0101: a life record is one document, and one
// changed from an older copy would drop what a phone wrote meanwhile). build runs once, after the workspace lock; its
// error rolls the push back and is returned as it is. Everything else is Apply's: the gate, validation, the hooks, the
// log, one result per mutation built. build must not wait on anything but the database, for the workspace is locked; its
// mutations carry new client_mut_ids, which are not looked up. None built: nothing is written.
func (e *Engine) ApplyFn(ctx context.Context, ws, user uuid.UUID, build Build) ([]*pb.MutationResult, error) {
	return e.apply(ctx, ws, user, nil, build)
}

// apply is Apply of muts or, with build, ApplyFn.
func (e *Engine) apply(ctx context.Context, ws, user uuid.UUID, muts []*pb.Mutation, build Build) ([]*pb.MutationResult, error) {
	if len(muts) > MaxMutations {
		return nil, ErrTooManyMutations
	}
	results := make([]*pb.MutationResult, len(muts))
	// Membership is checked once, before the transaction. This is a deliberate
	// TOCTOU window: members are never removed in M1a; when sharing arrives, move
	// the check inside the transaction (after LockWorkspace).
	member, err := e.IsMember(ctx, ws, user)
	if err != nil {
		return nil, err
	}
	if !member {
		if build != nil {
			return nil, ErrWorkspaceNotFound
		}
		for i, m := range muts {
			results[i] = rejectResult(m.GetClientMutId(), pb.RejectCode_REJECT_CODE_FORBIDDEN, "not a member of this workspace")
		}
		return results, nil
	}

	// Parse valid client_mut_ids up front so dedupe lookup pipelines with LockWorkspace.
	validCMIDs := make([]pgtype.UUID, 0, len(muts))
	for _, m := range muts {
		if id, err := uuid.Parse(m.GetClientMutId()); err == nil && id != uuid.Nil {
			validCMIDs = append(validCMIDs, pgUUID(id))
		}
	}

	// Pushes of one workspace are serialized in process too, and the publish
	// happens under the same mutex: commit order == publish order. The mutex is
	// taken BEFORE the transaction, so the lock order is always mutex -> row lock.
	mu := e.wsLock(ws)
	mu.Lock()
	defer mu.Unlock()

	var changes []Change
	err = e.inTx(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		qs := q.New(tx)
		wsID := pgUUID(ws)
		var (
			last     int64
			existing []q.AppliedMutation
			ent      q.Entitlement
			entFound bool
		)
		// Without a valid client_mut_id every mutation is refused as INVALID before the
		// gate, so the entitlement is read only alongside the dedupe lookup. The pipeline
		// runs its statements in order: the read follows the workspace lock.
		if len(validCMIDs) > 0 {
			err := db.RunBatch(ctx, tx,
				func(bqs *q.Queries) error {
					var err error
					last, err = bqs.LockWorkspace(ctx, wsID)
					if errors.Is(err, pgx.ErrNoRows) {
						return ErrWorkspaceNotFound
					}
					if err != nil {
						return fmt.Errorf("lock workspace: %w", err)
					}
					return nil
				},
				func(bqs *q.Queries) error {
					var err error
					existing, err = bqs.GetAppliedMutations(ctx, q.GetAppliedMutationsParams{WorkspaceID: wsID, ClientMutIds: validCMIDs})
					if err != nil {
						return fmt.Errorf("get applied mutations: %w", err)
					}
					return nil
				},
				func(bqs *q.Queries) error {
					var err error
					ent, err = bqs.GetEntitlementByWorkspace(ctx, wsID)
					switch {
					case errors.Is(err, pgx.ErrNoRows):
						entFound = false
					case err != nil:
						return fmt.Errorf("get entitlement: %w", err)
					default:
						entFound = true
					}
					return nil
				},
			)
			if err != nil {
				return err
			}
		} else {
			last, err = qs.LockWorkspace(ctx, wsID)
			if errors.Is(err, pgx.ErrNoRows) {
				// Deleted after the membership check: an account deletion held the lock while
				// this push waited for it.
				return ErrWorkspaceNotFound
			}
			if err != nil {
				return fmt.Errorf("lock workspace: %w", err)
			}
			if build != nil {
				ent, err = qs.GetEntitlementByWorkspace(ctx, wsID)
				if err != nil && !errors.Is(err, pgx.ErrNoRows) {
					return fmt.Errorf("get entitlement: %w", err)
				}
				entFound = err == nil
			}
		}
		applied := make(map[uuid.UUID]q.AppliedMutation, len(existing)+len(validCMIDs))
		for _, a := range existing {
			applied[uuid.UUID(a.ClientMutID.Bytes)] = a
		}
		p := &push{e: e, tx: tx, qs: qs, ws: ws, now: e.now().UTC(), syncID: last, syncedID: last, applied: applied}
		p.noAccess = !HasAccess(ent, entFound, p.now)
		// The codecs that need the mutating user (user_settings ownership, the attachment quota) or
		// the push's clock outside Validate (reference flips, the blob deletion outbox) read them
		// from the context.
		actx := entity.WithNow(entity.WithActor(ctx, user), p.now)
		if build != nil {
			if muts, err = build(actx, qs); err != nil {
				return err
			}
			if len(muts) > MaxMutations {
				return ErrTooManyMutations
			}
			results = make([]*pb.MutationResult, len(muts))
		}
		for i, m := range muts {
			if results[i], err = p.mutation(actx, m, i == len(muts)-1); err != nil {
				return err
			}
		}
		if p.syncID != p.syncedID {
			if err := qs.SetWorkspaceSyncID(ctx, q.SetWorkspaceSyncIDParams{ID: wsID, LastSyncID: p.syncID}); err != nil {
				return infraError{fmt.Errorf("set last_sync_id: %w", err)}
			}
			p.syncedID = p.syncID
		}
		if len(p.changes) > 0 {
			for _, h := range e.hooks {
				if err := h(actx, tx, p.changes); err != nil {
					return fmt.Errorf("on-apply hook: %w", err)
				}
			}
		}
		changes = p.changes
		return nil
	})
	if err != nil {
		return nil, err
	}
	if e.pub != nil && len(changes) > 0 {
		msgs := make([]*pb.Change, len(changes))
		for i, c := range changes {
			msgs[i] = c.Msg
		}
		e.pub.Publish(ws, msgs)
	}
	return results, nil
}

// mutation processes one client mutation: dedupe, envelope checks, guarded apply,
// and applied_mutation recording. When isLast is true, SetWorkspaceSyncID rides
// along in the same batch as the final write.
func (p *push) mutation(ctx context.Context, m *pb.Mutation, isLast bool) (*pb.MutationResult, error) {
	cmid := m.GetClientMutId()
	id, err := uuid.Parse(cmid)
	if err != nil || id == uuid.Nil {
		// Cannot be deduped, so it is not recorded either.
		return rejectResult(cmid, pb.RejectCode_REJECT_CODE_INVALID, "client_mut_id must be a uuid"), nil
	}
	if prev, ok := p.applied[id]; ok {
		return storedResult(cmid, prev), nil
	}
	if p.noAccess && m.Entity != pb.EntityKind_ENTITY_KIND_USER_SETTINGS {
		// Held, not final (ADR 0064): no codec work, nothing written, and no applied_mutation
		// row, so the client's resend after payment is applied rather than deduped to this.
		return rejectResult(cmid, pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED, "payment required"), nil
	}

	syncStart, changesStart := p.syncID, len(p.changes)
	spOpen := false

	failReject := func(pe *planner.Error) (*pb.MutationResult, error) {
		p.syncID, p.changes = syncStart, p.changes[:changesStart]
		res := domainResult(cmid, pe)
		if err := p.recordReject(ctx, id, res, pe.Message, spOpen); err != nil {
			return nil, err
		}
		return res, nil
	}
	failErr := func(err error) (*pb.MutationResult, error) {
		p.syncID, p.changes = syncStart, p.changes[:changesStart]
		if !poison(err) {
			return nil, err
		}
		p.e.log.ErrorContext(ctx, "mutation rejected by database constraint (validation gap)",
			"workspace", p.ws, "client_mut_id", id, "entity", m.Entity.String(), "op", m.Op.String(), "error", err)
		pe := planner.Reject(planner.CodeInvalid, "rejected by database constraint")
		res := domainResult(cmid, pe)
		if err := p.recordReject(ctx, id, res, pe.Message, spOpen); err != nil {
			return nil, err
		}
		return res, nil
	}

	codec, ok := p.e.reg.Get(m.Entity)
	if !ok {
		return failReject(planner.Reject(planner.CodeInvalid, "unknown entity kind %d", int32(m.Entity)))
	}
	entID, err := uuid.Parse(m.Id)
	if err != nil || entID == uuid.Nil {
		return failReject(planner.Reject(planner.CodeInvalid, "id must be a uuid"))
	}
	op, ok := entity.OpFromPB(m.Op)
	if !ok {
		return failReject(planner.Reject(planner.CodeInvalid, "unknown or unspecified op %d", int32(m.Op)))
	}
	var batch *uuid.UUID
	if m.TrashBatchId != "" {
		b, err := uuid.Parse(m.TrashBatchId)
		if err != nil || b == uuid.Nil {
			return failReject(planner.Reject(planner.CodeInvalid, "trash_batch_id must be a uuid"))
		}
		batch = &b
	}
	patch, match := patchOf(m)
	if !match {
		return failReject(planner.Reject(planner.CodeInvalid, "patch does not match entity kind %s", m.Entity))
	}

	switch {
	case op == planner.OpRestore:
		if batch == nil {
			return failReject(planner.Reject(planner.CodeInvalid, "a restore needs a trash batch id"))
		}
		rs, pe, err := codec.Restore(ctx, p.tx, p.ws, entID, *batch, p.now)
		if err != nil {
			return failErr(err)
		}
		if pe != nil {
			return failReject(pe)
		}
		if len(rs) == 0 {
			return failReject(planner.Reject(planner.CodeNotFound, "trash batch %s not found", *batch))
		}
		rows := make([]outRow, len(rs))
		for i, r := range rs {
			rows[i] = outRow{Row: r, op: planner.OpUpdate, existed: true, change: m.Op}
		}
		opened, err := p.emitRows(ctx, rows, id, emitOpts{openSavepoint: true, releaseSavepoint: true, recordApplied: true, updateWorkspace: isLast})
		spOpen = opened
		if err != nil {
			return failErr(err)
		}
		return ackResult(cmid, uint64(p.syncID)), nil

	case op == planner.OpPurge && batch != nil:
		// A batch purge (ADR 0016): PurgeSet may delete attachment_ref rows before
		// returning the write set, so open the savepoint before calling it.
		if _, err := p.tx.Exec(ctx, "SAVEPOINT tp_mut"); err != nil {
			return nil, infraError{fmt.Errorf("savepoint: %w", err)}
		}
		spOpen = true
		outs, pe, err := entity.PurgeSet(ctx, p.tx, p.ws, m.Entity, entID, *batch)
		if err != nil {
			return failErr(err)
		}
		if pe != nil {
			return failReject(pe)
		}
		if _, err := p.emitRows(ctx, cascadeRows(outs), id, emitOpts{releaseSavepoint: true, recordApplied: true, updateWorkspace: isLast}); err != nil {
			return failErr(err)
		}
		return ackResult(cmid, uint64(p.syncID)), nil

	default:
		var prev entity.Row
		existed := false
		if op != planner.OpCreate {
			if prev, existed, err = codec.Load(ctx, p.tx, p.ws, entID); err != nil {
				return failErr(err)
			}
			if !existed {
				return failReject(planner.Reject(planner.CodeNotFound, "%s %s not found", trimKind(m.Entity), entID))
			}
		}
		var next entity.Row
		switch op {
		case planner.OpCreate, planner.OpUpdate:
			next, err = codec.Merge(prev, patch, m.GetMask().GetPaths(), p.ws, entID)
		case planner.OpDelete:
			at := p.now
			next, err = codec.SetTrash(prev, &at, batch, p.now)
		default: // purge
			next = prev
		}
		if err != nil {
			if pe := asPlannerErr(err); pe != nil {
				return failReject(pe)
			}
			return failErr(err)
		}
		if next, err = codec.Validate(ctx, p.tx, p.ws, prev, next, op, p.now); err != nil {
			if pe := asPlannerErr(err); pe != nil {
				return failReject(pe)
			}
			return failErr(err)
		}
		root := outRow{Row: next, op: op, existed: existed, change: m.Op, prev: prev, created: op == planner.OpCreate}
		if op == planner.OpPurge {
			// A purge cascade hard-deletes its rows (ADR 0007) and re-homes what must
			// survive (ADR 0022) BEFORE the row itself, and may delete attachment_ref.
			if _, err := p.tx.Exec(ctx, "SAVEPOINT tp_mut"); err != nil {
				return nil, infraError{fmt.Errorf("savepoint: %w", err)}
			}
			spOpen = true
			extra, err := codec.Cascade(ctx, p.tx, p.ws, prev, next, op)
			if err != nil {
				if pe := asPlannerErr(err); pe != nil {
					return failReject(pe)
				}
				return failErr(err)
			}
			rows := append(cascadeRows(extra), root)
			if _, err := p.emitRows(ctx, rows, id, emitOpts{releaseSavepoint: true, recordApplied: true, updateWorkspace: isLast}); err != nil {
				return failErr(err)
			}
			return ackResult(cmid, uint64(p.syncID)), nil
		}

		mayCascade := true
		if cc, ok := codec.(entity.CascadeChecker); ok {
			mayCascade = cc.MayCascade(prev, next, op)
		}
		if !mayCascade {
			// Fast path: SAVEPOINT + Write + InsertChange + RELEASE + InsertAppliedMutation
			// (+ SetWorkspaceSyncID on the last mutation) in one single round-trip.
			opened, err := p.emitRows(ctx, []outRow{root}, id, emitOpts{openSavepoint: true, releaseSavepoint: true, recordApplied: true, updateWorkspace: isLast})
			spOpen = opened
			if err != nil {
				return failErr(err)
			}
			return ackResult(cmid, uint64(p.syncID)), nil
		}

		// Any other op with a possible cascade writes the row first so Cascade sees it
		// as stored (a new task's attachment_ref rows need it, ADR 0022).
		opened, err := p.emitRows(ctx, []outRow{root}, id, emitOpts{openSavepoint: true})
		spOpen = opened
		if err != nil {
			return failErr(err)
		}
		extra, err := codec.Cascade(ctx, p.tx, p.ws, prev, next, op)
		if err != nil {
			if pe := asPlannerErr(err); pe != nil {
				return failReject(pe)
			}
			return failErr(err)
		}
		if _, err := p.emitRows(ctx, cascadeRows(extra), id, emitOpts{releaseSavepoint: true, recordApplied: true, updateWorkspace: isLast}); err != nil {
			return failErr(err)
		}
		return ackResult(cmid, uint64(p.syncID)), nil
	}
}

func (p *push) recordReject(ctx context.Context, cmid uuid.UUID, res *pb.MutationResult, msg string, spOpen bool) error {
	rec := q.InsertAppliedMutationParams{
		WorkspaceID:   pgUUID(p.ws),
		ClientMutID:   pgUUID(cmid),
		RejectCode:    pgtype.Int2{Int16: int16(res.GetReject().Code), Valid: true},
		RejectMessage: pgtype.Text{String: msg, Valid: true},
	}
	if spOpen {
		// Roll back and release the savepoint BEFORE preparing InsertAppliedMutation:
		// pgx prepares parameterized batch statements up front, which Postgres rejects
		// with 25P02 while the transaction is still in an aborted state.
		if _, err := p.tx.Exec(ctx, "ROLLBACK TO SAVEPOINT tp_mut; RELEASE SAVEPOINT tp_mut"); err != nil {
			return infraError{fmt.Errorf("rollback savepoint: %w", err)}
		}
	}
	if err := p.qs.InsertAppliedMutation(ctx, rec); err != nil {
		return infraError{fmt.Errorf("record applied mutation: %w", err)}
	}
	p.applied[cmid] = q.AppliedMutation{
		WorkspaceID:   rec.WorkspaceID,
		ClientMutID:   rec.ClientMutID,
		RejectCode:    rec.RejectCode,
		RejectMessage: rec.RejectMessage,
	}
	return nil
}

// infraError marks failures of the engine's own bookkeeping queries; they never
// count as a mutation's fault, whatever their SQLSTATE.
type infraError struct{ err error }

func (e infraError) Error() string { return e.err.Error() }
func (e infraError) Unwrap() error { return e.err }

// poison reports whether err is a database data/constraint failure caused by the
// mutation's content (integrity class 23 and a few class 22 codes), as opposed
// to an infrastructure failure.
func poison(err error) bool {
	var ie infraError
	if errors.As(err, &ie) {
		return false
	}
	var pg *pgconn.PgError
	if !errors.As(err, &pg) {
		return false
	}
	if strings.HasPrefix(pg.Code, "23") {
		return true
	}
	switch pg.Code {
	case "22001", "22003", "22007", "22008", "22021", "22P02":
		return true
	}
	return false
}

func storedResult(cmid string, a q.AppliedMutation) *pb.MutationResult {
	if a.RejectCode.Valid {
		return rejectResult(cmid, pb.RejectCode(a.RejectCode.Int16), "%s", a.RejectMessage.String)
	}
	return ackResult(cmid, uint64(a.SyncID.Int64))
}

// execute applies a server mutation (ApplySystem: no savepoint, no applied_mutation).
// It returns the sync_id of the last emitted change, or a domain rejection.
func (p *push) execute(ctx context.Context, m *pb.Mutation, cmid uuid.UUID) (int64, *planner.Error, error) {
	invalid := func(format string, a ...any) (int64, *planner.Error, error) {
		return 0, planner.Reject(planner.CodeInvalid, format, a...), nil
	}
	codec, ok := p.e.reg.Get(m.Entity)
	if !ok {
		return invalid("unknown entity kind %d", int32(m.Entity))
	}
	id, err := uuid.Parse(m.Id)
	if err != nil || id == uuid.Nil {
		return invalid("id must be a uuid")
	}
	op, ok := entity.OpFromPB(m.Op)
	if !ok {
		return invalid("unknown or unspecified op %d", int32(m.Op))
	}
	var batch *uuid.UUID
	if m.TrashBatchId != "" {
		b, err := uuid.Parse(m.TrashBatchId)
		if err != nil || b == uuid.Nil {
			return invalid("trash_batch_id must be a uuid")
		}
		batch = &b
	}
	patch, match := patchOf(m)
	if !match {
		return invalid("patch does not match entity kind %s", m.Entity)
	}

	var rows []outRow
	switch {
	case op == planner.OpRestore:
		if batch == nil {
			return invalid("a restore needs a trash batch id")
		}
		var pe *planner.Error
		var rs []entity.Row
		if rs, pe, err = codec.Restore(ctx, p.tx, p.ws, id, *batch, p.now); err != nil || pe != nil {
			return 0, pe, err
		}
		if len(rs) == 0 {
			return 0, planner.Reject(planner.CodeNotFound, "trash batch %s not found", *batch), nil
		}
		for _, r := range rs {
			rows = append(rows, outRow{Row: r, op: planner.OpUpdate, existed: true, change: m.Op})
		}
	case op == planner.OpPurge && batch != nil:
		outs, pe, err := entity.PurgeSet(ctx, p.tx, p.ws, m.Entity, id, *batch)
		if err != nil || pe != nil {
			return 0, pe, err
		}
		rows = cascadeRows(outs)
	default:
		var prev entity.Row
		existed := false
		if op != planner.OpCreate {
			if prev, existed, err = codec.Load(ctx, p.tx, p.ws, id); err != nil {
				return 0, nil, err
			}
			if !existed {
				return 0, planner.Reject(planner.CodeNotFound, "%s %s not found", trimKind(m.Entity), id), nil
			}
		}
		var next entity.Row
		switch op {
		case planner.OpCreate, planner.OpUpdate:
			next, err = codec.Merge(prev, patch, m.GetMask().GetPaths(), p.ws, id)
		case planner.OpDelete:
			at := p.now
			next, err = codec.SetTrash(prev, &at, batch, p.now)
		default: // purge
			next = prev
		}
		if err != nil {
			return domainOrInfra(err)
		}
		if next, err = codec.Validate(ctx, p.tx, p.ws, prev, next, op, p.now); err != nil {
			return domainOrInfra(err)
		}
		root := outRow{Row: next, op: op, existed: existed, change: m.Op, prev: prev, created: op == planner.OpCreate}
		if op == planner.OpPurge {
			extra, err := codec.Cascade(ctx, p.tx, p.ws, prev, next, op)
			if err != nil {
				return domainOrInfra(err)
			}
			rows = append(cascadeRows(extra), root)
			break
		}
		if _, err := p.emitRows(ctx, []outRow{root}, cmid, emitOpts{}); err != nil {
			return 0, nil, err
		}
		mayCascade := true
		if cc, ok := codec.(entity.CascadeChecker); ok {
			mayCascade = cc.MayCascade(prev, next, op)
		}
		if mayCascade {
			extra, err := codec.Cascade(ctx, p.tx, p.ws, prev, next, op)
			if err != nil {
				return domainOrInfra(err)
			}
			rows = cascadeRows(extra)
		}
	}
	if len(rows) > 0 {
		if _, err := p.emitRows(ctx, rows, cmid, emitOpts{}); err != nil {
			return 0, nil, err
		}
	}
	return p.syncID, nil, nil
}

// cascadeRows turns a cascade's or a purge set's rows into rows to write, each written and logged
// with its own op.
func cascadeRows(outs []entity.Out) []outRow {
	if len(outs) == 0 {
		return nil
	}
	rows := make([]outRow, len(outs))
	for i, o := range outs {
		rows[i] = outRow{Row: o.Row, op: o.Op, existed: true, change: entity.OpToPB(o.Op)}
	}
	return rows
}

// outRow is a row to write together with the storage operation to write it with and the
// operation its change carries (the mutation's for its own row and a restore's rows, the cascade
// row's own op otherwise).
type outRow struct {
	entity.Row
	op      planner.Op
	existed bool
	change  pb.Op
	prev    entity.Row
	created bool
}

func asPlannerErr(err error) *planner.Error {
	var pe *planner.Error
	if errors.As(err, &pe) {
		return pe
	}
	return nil
}

func domainOrInfra(err error) (int64, *planner.Error, error) {
	if pe := asPlannerErr(err); pe != nil {
		return 0, pe, nil
	}
	return 0, nil, err
}

// emitOpts controls optional transaction bookkeeping piggybacked onto emitRows's batch.
type emitOpts struct {
	openSavepoint    bool
	releaseSavepoint bool
	recordApplied    bool
	updateWorkspace  bool
}

// emitRows writes rows, assigns consecutive sync_ids, inserts their change-log
// entries and optionally piggybacks savepoint, applied_mutation and last_sync_id
// updates into one pgx.Batch round-trip. It reports whether tp_mut is open if it
// returns (so the caller knows whether a poison error needs ROLLBACK TO SAVEPOINT).
func (p *push) emitRows(ctx context.Context, rows []outRow, cmid uuid.UUID, opts emitOpts) (spOpen bool, err error) {
	// Resolve codecs and encode all post-images in memory before issuing SQL.
	codecs := make([]entity.Entity, len(rows))
	allBatchable := true
	newChanges := make([]Change, len(rows))
	encRows := make([][]byte, len(rows))
	hasRows := make([]bool, len(rows))
	nextSyncID := p.syncID
	cmidStr := cmid.String()
	wsID := pgUUID(p.ws)
	cmidPG := pgUUID(cmid)

	for i, r := range rows {
		codec, ok := p.e.reg.Get(r.Kind())
		if !ok {
			return false, fmt.Errorf("engine: no codec for entity kind %d", int32(r.Kind()))
		}
		codecs[i] = codec
		if _, ok := codec.(entity.QueryWriter); !ok {
			allBatchable = false
		}
		nextSyncID++
		msg := &pb.Change{
			SyncId:      uint64(nextSyncID),
			Entity:      r.Kind(),
			EntityId:    r.ID().String(),
			Op:          r.change,
			ClientMutId: cmidStr,
		}
		var changeRow entity.Row
		if r.op != planner.OpPurge {
			changeRow = r.Row
			hasRows[i] = true
			if ce, ok := codec.(entity.ChangeEncoder); ok {
				if encRows[i], err = ce.EncodeChange(r.Row, msg); err != nil {
					return false, err
				}
			} else {
				if encRows[i], err = codec.Encode(r.Row); err != nil {
					return false, err
				}
				msg, err = changeFromRecord(q.Change{
					WorkspaceID: wsID, SyncID: nextSyncID, Entity: int16(r.Kind()), EntityID: pgUUID(r.ID()),
					Op: int16(r.change), Row: encRows[i], ClientMutID: cmidPG,
				})
				if err != nil {
					return false, err
				}
			}
		} else {
			encRows[i] = []byte{} // InsertChanges converts !has_row to SQL NULL
		}
		newChanges[i] = Change{
			WorkspaceID: p.ws,
			Msg:         msg,
			Row:         changeRow,
			Prev:        r.prev,
			Created:     r.created,
		}
	}

	if !allBatchable {
		return p.emitRowsFallback(ctx, rows, codecs, newChanges, encRows, hasRows, nextSyncID, cmid, opts)
	}

	var b db.ExecBatch
	bqs := b.Queries()
	if opts.openSavepoint {
		b.Queue("SAVEPOINT tp_mut")
	}
	writeStart := b.Len()
	if len(rows) > 1 {
		outs := make([]entity.Out, len(rows))
		for i, r := range rows {
			outs[i] = entity.Out{Row: r.Row, Op: r.op}
		}
		usedBulk, err := entity.WritePurgeBatch(ctx, bqs, outs)
		if err != nil {
			return false, err
		}
		if !usedBulk {
			for i, r := range rows {
				if err := codecs[i].(entity.QueryWriter).WriteTo(ctx, bqs, r.Row, r.op, r.existed); err != nil {
					return false, err
				}
			}
		}
	} else if len(rows) == 1 {
		if err := codecs[0].(entity.QueryWriter).WriteTo(ctx, bqs, rows[0].Row, rows[0].op, rows[0].existed); err != nil {
			return false, err
		}
	}
	writeEnd := b.Len()

	if len(rows) == 1 {
		r := rows[0]
		var raw []byte
		if hasRows[0] {
			raw = encRows[0]
		}
		if err := bqs.InsertChange(ctx, q.InsertChangeParams{
			WorkspaceID: wsID, SyncID: nextSyncID, Entity: int16(r.Kind()), EntityID: pgUUID(r.ID()),
			Op: int16(r.change), Row: raw, ClientMutID: cmidPG,
		}); err != nil {
			return false, infraError{fmt.Errorf("insert change: %w", err)}
		}
	} else if len(rows) > 1 {
		syncIDs := make([]int64, len(rows))
		entities := make([]int16, len(rows))
		entityIDs := make([]pgtype.UUID, len(rows))
		ops := make([]int16, len(rows))
		for i, r := range rows {
			syncIDs[i] = int64(newChanges[i].Msg.SyncId)
			entities[i] = int16(r.Kind())
			entityIDs[i] = pgUUID(r.ID())
			ops[i] = int16(r.change)
		}
		if err := bqs.InsertChanges(ctx, q.InsertChangesParams{
			WorkspaceID: wsID,
			ClientMutID: cmidPG,
			SyncIds:     syncIDs,
			Entities:    entities,
			EntityIds:   entityIDs,
			Ops:         ops,
			HasRows:     hasRows,
			Rows:        encRows,
		}); err != nil {
			return false, infraError{fmt.Errorf("insert changes: %w", err)}
		}
	}

	if opts.releaseSavepoint {
		b.Queue("RELEASE SAVEPOINT tp_mut")
	}
	var ackRec q.InsertAppliedMutationParams
	if opts.recordApplied {
		ackRec = q.InsertAppliedMutationParams{
			WorkspaceID: wsID,
			ClientMutID: cmidPG,
			SyncID:      pgtype.Int8{Int64: nextSyncID, Valid: true},
		}
		if err := bqs.InsertAppliedMutation(ctx, ackRec); err != nil {
			return false, infraError{fmt.Errorf("record applied mutation: %w", err)}
		}
	}
	didUpdateWS := false
	if opts.updateWorkspace && nextSyncID != p.syncedID {
		if err := bqs.SetWorkspaceSyncID(ctx, q.SetWorkspaceSyncIDParams{ID: wsID, LastSyncID: nextSyncID}); err != nil {
			return false, infraError{fmt.Errorf("set last_sync_id: %w", err)}
		}
		didUpdateWS = true
	}

	if failedAt, err := b.Send(ctx, p.tx); err != nil {
		opened := opts.openSavepoint && failedAt > 0
		if failedAt >= writeStart && failedAt < writeEnd {
			return opened, err
		}
		return opened, infraError{fmt.Errorf("apply batch statement %d: %w", failedAt, err)}
	}

	p.syncID = nextSyncID
	p.changes = append(p.changes, newChanges...)
	if opts.recordApplied {
		p.applied[cmid] = q.AppliedMutation{
			WorkspaceID: ackRec.WorkspaceID,
			ClientMutID: ackRec.ClientMutID,
			SyncID:      ackRec.SyncID,
		}
	}
	if didUpdateWS {
		p.syncedID = nextSyncID
	}
	return opts.openSavepoint && !opts.releaseSavepoint, nil
}

// emitRowsFallback handles any custom Entity codec that does not implement QueryWriter.
func (p *push) emitRowsFallback(
	ctx context.Context,
	rows []outRow,
	codecs []entity.Entity,
	newChanges []Change,
	encRows [][]byte,
	hasRows []bool,
	nextSyncID int64,
	cmid uuid.UUID,
	opts emitOpts,
) (bool, error) {
	opened := false
	if opts.openSavepoint {
		if _, err := p.tx.Exec(ctx, "SAVEPOINT tp_mut"); err != nil {
			return false, infraError{fmt.Errorf("savepoint: %w", err)}
		}
		opened = true
	}
	for i, r := range rows {
		if err := codecs[i].Write(ctx, p.tx, r.Row, r.op, r.existed); err != nil {
			return opened, err
		}
	}
	wsID, cmidPG := pgUUID(p.ws), pgUUID(cmid)
	var b db.ExecBatch
	bqs := b.Queries()
	if len(rows) == 1 {
		var raw []byte
		if hasRows[0] {
			raw = encRows[0]
		}
		if err := bqs.InsertChange(ctx, q.InsertChangeParams{
			WorkspaceID: wsID, SyncID: nextSyncID, Entity: int16(rows[0].Kind()), EntityID: pgUUID(rows[0].ID()),
			Op: int16(rows[0].change), Row: raw, ClientMutID: cmidPG,
		}); err != nil {
			return opened, infraError{fmt.Errorf("insert change: %w", err)}
		}
	} else if len(rows) > 1 {
		syncIDs := make([]int64, len(rows))
		entities := make([]int16, len(rows))
		entityIDs := make([]pgtype.UUID, len(rows))
		ops := make([]int16, len(rows))
		for i, r := range rows {
			syncIDs[i] = int64(newChanges[i].Msg.SyncId)
			entities[i] = int16(r.Kind())
			entityIDs[i] = pgUUID(r.ID())
			ops[i] = int16(r.change)
		}
		if err := bqs.InsertChanges(ctx, q.InsertChangesParams{
			WorkspaceID: wsID, ClientMutID: cmidPG, SyncIds: syncIDs, Entities: entities,
			EntityIds: entityIDs, Ops: ops, HasRows: hasRows, Rows: encRows,
		}); err != nil {
			return opened, infraError{fmt.Errorf("insert changes: %w", err)}
		}
	}
	if opts.releaseSavepoint {
		b.Queue("RELEASE SAVEPOINT tp_mut")
	}
	var ackRec q.InsertAppliedMutationParams
	if opts.recordApplied {
		ackRec = q.InsertAppliedMutationParams{
			WorkspaceID: wsID, ClientMutID: cmidPG, SyncID: pgtype.Int8{Int64: nextSyncID, Valid: true},
		}
		if err := bqs.InsertAppliedMutation(ctx, ackRec); err != nil {
			return opened, infraError{fmt.Errorf("record applied mutation: %w", err)}
		}
	}
	didUpdateWS := false
	if opts.updateWorkspace && nextSyncID != p.syncedID {
		if err := bqs.SetWorkspaceSyncID(ctx, q.SetWorkspaceSyncIDParams{ID: wsID, LastSyncID: nextSyncID}); err != nil {
			return opened, infraError{fmt.Errorf("set last_sync_id: %w", err)}
		}
		didUpdateWS = true
	}
	if _, err := b.Send(ctx, p.tx); err != nil {
		return opened, infraError{fmt.Errorf("finalize mutation: %w", err)}
	}
	p.syncID = nextSyncID
	p.changes = append(p.changes, newChanges...)
	if opts.recordApplied {
		p.applied[cmid] = q.AppliedMutation{WorkspaceID: ackRec.WorkspaceID, ClientMutID: ackRec.ClientMutID, SyncID: ackRec.SyncID}
	}
	if didUpdateWS {
		p.syncedID = nextSyncID
	}
	return opened && !opts.releaseSavepoint, nil
}

func trimKind(k pb.EntityKind) string {
	return strings.ToLower(strings.TrimPrefix(k.String(), "ENTITY_KIND_"))
}

// armMatches reports whether a oneof arm's message type belongs to the kind
// (ENTITY_KIND_LIST <-> message List).
func armMatches(fd protoreflect.FieldDescriptor, kind pb.EntityKind) bool {
	if fd.Message() == nil {
		return false
	}
	want := strings.ReplaceAll(strings.TrimPrefix(kind.String(), "ENTITY_KIND_"), "_", "")
	return strings.EqualFold(string(fd.Message().Name()), want)
}

// oneofArm finds the arm of the named oneof whose message belongs to kind.
func oneofArm(d protoreflect.MessageDescriptor, oneof string, kind pb.EntityKind) protoreflect.FieldDescriptor {
	od := d.Oneofs().ByName(protoreflect.Name(oneof))
	if od == nil {
		return nil
	}
	for i := 0; i < od.Fields().Len(); i++ {
		if fd := od.Fields().Get(i); armMatches(fd, kind) {
			return fd
		}
	}
	return nil
}

// patchOf returns the mutation's patch message (nil when unset) and whether it
// belongs to the mutation's entity kind.
func patchOf(m *pb.Mutation) (proto.Message, bool) {
	if m.Patch == nil {
		return nil, true
	}
	switch p := m.Patch.(type) {
	case *pb.Mutation_Task:
		return p.Task, m.Entity == pb.EntityKind_ENTITY_KIND_TASK
	case *pb.Mutation_List:
		return p.List, m.Entity == pb.EntityKind_ENTITY_KIND_LIST
	case *pb.Mutation_Tag:
		return p.Tag, m.Entity == pb.EntityKind_ENTITY_KIND_TAG
	case *pb.Mutation_TaskTag:
		return p.TaskTag, m.Entity == pb.EntityKind_ENTITY_KIND_TASK_TAG
	case *pb.Mutation_UserSettings:
		return p.UserSettings, m.Entity == pb.EntityKind_ENTITY_KIND_USER_SETTINGS
	case *pb.Mutation_Attachment:
		return p.Attachment, m.Entity == pb.EntityKind_ENTITY_KIND_ATTACHMENT
	case *pb.Mutation_Goal:
		return p.Goal, m.Entity == pb.EntityKind_ENTITY_KIND_GOAL
	case *pb.Mutation_GoalCheckin:
		return p.GoalCheckin, m.Entity == pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN
	case *pb.Mutation_LifeRecord:
		return p.LifeRecord, m.Entity == pb.EntityKind_ENTITY_KIND_LIFE_RECORD
	}
	r := m.ProtoReflect()
	od := r.Descriptor().Oneofs().ByName("patch")
	if od == nil {
		return nil, true
	}
	fd := r.WhichOneof(od)
	if fd == nil {
		return nil, true
	}
	if !armMatches(fd, m.Entity) {
		return nil, false
	}
	return r.Get(fd).Message().Interface(), true
}
