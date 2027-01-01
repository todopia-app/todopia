// Package engine is the generic sync apply engine: one transaction per push,
// serialized per workspace, writing full post-image rows to the change log. It
// knows no entity kinds; it drives the codecs of sync/entity.
package engine

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/settings"
	"todopia/server/internal/planner/workspace"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

// Limits of the protocol.
const (
	MaxMutations   = 100
	MaxPullPage    = 1000
	MaxPullGap     = 10_000
	bootstrapDoneD = 90
	// ArchivePageSize is the number of tasks in one archive page.
	ArchivePageSize = 500
)

var (
	// ErrTooManyMutations is returned by Apply for a push of more than MaxMutations.
	ErrTooManyMutations = errors.New("engine: too many mutations in one push")
	// ErrWorkspaceNotFound is returned by Bootstrap and Pull for an unknown workspace,
	// and by Apply for one deleted while the push waited for its lock.
	ErrWorkspaceNotFound = errors.New("engine: workspace not found")
	// ErrResetRequired is returned by Pull when the client must re-bootstrap.
	ErrResetRequired = errors.New("engine: reset required")
	// ErrUnsupportedKind is returned by Archive for a kind it does not serve.
	ErrUnsupportedKind = errors.New("engine: unsupported archive kind")
	// ErrBadCursor is returned by Archive for a malformed cursor or one of another kind.
	ErrBadCursor = errors.New("engine: malformed archive cursor")
)

// Change is a change-log entry together with its workspace.
type Change struct {
	WorkspaceID uuid.UUID
	Msg         *pb.Change
	// Row is the post-image emitted by the apply engine (nil on PURGE or when
	// constructed outside Apply). Read-only.
	Row entity.Row
	// Prev is the pre-image loaded by the apply engine before this change (nil on
	// CREATE, cascades, or standalone Hook calls). Read-only.
	Prev entity.Row
	// Created is true when this change inserted a brand-new row with no pre-image.
	Created bool
}

// Hook runs inside the apply transaction, before commit, with the changes the
// push emitted; its context carries the push's clock (entity.NowFrom). An error
// rolls the push back.
type Hook func(ctx context.Context, tx pgx.Tx, changes []Change) error

// Publisher fans committed changes out to subscribers. For one workspace, calls
// arrive in sync_id order and never overlap (the engine publishes under a
// per-workspace mutex), so a subscriber may treat a lower sync_id as stale.
// Reset replaces Publish after the server's bulk writes (ApplySystemReset, ADR
// 0037): every current subscriber of ws must re-bootstrap instead of receiving
// the changes.
type Publisher interface {
	Publish(ws uuid.UUID, changes []*pb.Change)
	Reset(ws uuid.UUID)
}

// Engine applies pushes and serves bootstrap and pull reads.
type Engine struct {
	pool  *pgxpool.Pool
	reg   *entity.Registry
	pub   Publisher
	now   func() time.Time
	hooks []Hook
	log   *slog.Logger
	locks sync.Map // uuid.UUID -> *sync.Mutex
}

// WithLogger sets the logger (default slog.Default()). Call it during wiring.
func (e *Engine) WithLogger(l *slog.Logger) *Engine { e.log = l; return e }

func (e *Engine) wsLock(ws uuid.UUID) *sync.Mutex {
	if m, ok := e.locks.Load(ws); ok {
		return m.(*sync.Mutex)
	}
	m, _ := e.locks.LoadOrStore(ws, &sync.Mutex{})
	return m.(*sync.Mutex)
}

// New builds an Engine. pub may be nil. now is the injected clock.
func New(pool *pgxpool.Pool, reg *entity.Registry, pub Publisher, now func() time.Time) *Engine {
	return &Engine{pool: pool, reg: reg, pub: pub, now: now, log: slog.Default()}
}

// OnApply registers a hook. Call it during wiring, before the first Apply.
func (e *Engine) OnApply(h Hook) { e.hooks = append(e.hooks, h) }

// IsMember reports whether user is a member of ws.
func (e *Engine) IsMember(ctx context.Context, ws, user uuid.UUID) (bool, error) {
	ok, err := q.New(e.pool).IsMember(ctx, q.IsMemberParams{WorkspaceID: pgUUID(ws), UserID: pgUUID(user)})
	if err != nil {
		return false, fmt.Errorf("is member: %w", err)
	}
	return ok, nil
}

// WorkspaceExists reports whether ws exists.
func (e *Engine) WorkspaceExists(ctx context.Context, ws uuid.UUID) (bool, error) {
	_, err := q.New(e.pool).GetWorkspace(ctx, pgUUID(ws))
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("get workspace: %w", err)
	}
	return true, nil
}

// CreatePersonalWorkspace inserts a personal workspace for the user, its owner
// membership, the Inbox list and the owner's settings row, with one change each
// (sync_id 1 for the Inbox, 2 for the settings), in its own transaction.
func (e *Engine) CreatePersonalWorkspace(ctx context.Context, userID uuid.UUID) (uuid.UUID, error) {
	var ws uuid.UUID
	err := e.inTx(ctx, pgx.TxOptions{}, func(tx pgx.Tx) error {
		var err error
		ws, err = e.CreatePersonalWorkspaceTx(ctx, tx, userID)
		return err
	})
	if err != nil {
		return uuid.Nil, err
	}
	return ws, nil
}

// CreatePersonalWorkspaceTx is CreatePersonalWorkspace inside the caller's
// transaction (e.g. account creation), which the caller commits. Nothing is
// published: there are no subscribers to a workspace that does not exist yet.
func (e *Engine) CreatePersonalWorkspaceTx(ctx context.Context, tx pgx.Tx, userID uuid.UUID) (uuid.UUID, error) {
	return e.CreatePersonalWorkspaceWithTx(ctx, tx, userID, func(*settings.Settings) {})
}

// CreatePersonalWorkspaceWithTx is CreatePersonalWorkspaceTx with defaults of the caller's for the new account's
// settings (the site it is made on, ADR 0111), in the row's own creation: the first snapshot has them.
func (e *Engine) CreatePersonalWorkspaceWithTx(ctx context.Context, tx pgx.Tx, userID uuid.UUID, defaults func(*settings.Settings)) (uuid.UUID, error) {
	w, inbox, prefs := workspace.NewPersonal(userID, uuid.New)
	defaults(&prefs)
	now := e.now().UTC().Truncate(time.Microsecond)
	inbox.CreatedAt, inbox.UpdatedAt = now, now
	prefs.CreatedAt, prefs.UpdatedAt = now, now
	qs := q.New(tx)
	if _, err := qs.CreateWorkspace(ctx, q.CreateWorkspaceParams{ID: pgUUID(w.ID), Name: w.Name, Kind: w.Kind, OwnerID: pgUUID(w.OwnerID)}); err != nil {
		return uuid.Nil, fmt.Errorf("create workspace: %w", err)
	}
	if err := qs.CreateMember(ctx, q.CreateMemberParams{WorkspaceID: pgUUID(w.ID), UserID: pgUUID(userID), Role: "owner"}); err != nil {
		return uuid.Nil, fmt.Errorf("create member: %w", err)
	}
	var syncID int64
	for _, row := range []entity.Row{entity.ListRow{List: inbox}, entity.UserSettingsRow{Settings: prefs}} {
		syncID++
		if err := e.provision(ctx, tx, w.ID, syncID, row); err != nil {
			return uuid.Nil, err
		}
	}
	if err := qs.SetWorkspaceSyncID(ctx, q.SetWorkspaceSyncIDParams{ID: pgUUID(w.ID), LastSyncID: syncID}); err != nil {
		return uuid.Nil, fmt.Errorf("set workspace sync id: %w", err)
	}
	return w.ID, nil
}

// provision inserts a row the server creates with a workspace and logs its
// CREATE change at syncID.
func (e *Engine) provision(ctx context.Context, tx pgx.Tx, ws uuid.UUID, syncID int64, row entity.Row) error {
	codec, ok := e.reg.Get(row.Kind())
	if !ok {
		return fmt.Errorf("engine: no codec for entity kind %d", int32(row.Kind()))
	}
	if err := codec.Write(ctx, tx, row, planner.OpCreate, false); err != nil {
		return err
	}
	enc, err := codec.Encode(row)
	if err != nil {
		return err
	}
	if err := q.New(tx).InsertChange(ctx, q.InsertChangeParams{
		WorkspaceID: pgUUID(ws), SyncID: syncID, Entity: int16(row.Kind()), EntityID: pgUUID(row.ID()),
		Op: int16(pb.Op_OP_CREATE), Row: enc,
	}); err != nil {
		return fmt.Errorf("insert change: %w", err)
	}
	return nil
}

// inTx runs fn in a transaction and commits when it returns nil.
func (e *Engine) inTx(ctx context.Context, opts pgx.TxOptions, fn func(tx pgx.Tx) error) error {
	tx, err := e.pool.BeginTx(ctx, opts)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	return nil
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// changeFromRecord rebuilds the wire Change of a stored log entry. Known entity
// kinds unmarshal directly into their typed message (avoiding reflection on hot
// pulls); unknown future kinds fall back to matching the row oneof arm by name.
func changeFromRecord(c q.Change) (*pb.Change, error) {
	out := &pb.Change{
		SyncId: uint64(c.SyncID), Entity: pb.EntityKind(c.Entity), EntityId: uuid.UUID(c.EntityID.Bytes).String(), Op: pb.Op(c.Op),
	}
	if c.ClientMutID.Valid {
		out.ClientMutId = uuid.UUID(c.ClientMutID.Bytes).String()
	}
	if c.Row == nil {
		return out, nil
	}
	switch out.Entity {
	case pb.EntityKind_ENTITY_KIND_TASK:
		m := new(pb.Task)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_Task{Task: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_LIST:
		m := new(pb.List)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_List{List: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_TAG:
		m := new(pb.Tag)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_Tag{Tag: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_TASK_TAG:
		m := new(pb.TaskTag)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_TaskTag{TaskTag: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_USER_SETTINGS:
		m := new(pb.UserSettings)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_UserSettings{UserSettings: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_ATTACHMENT:
		m := new(pb.Attachment)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_Attachment{Attachment: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_GOAL:
		m := new(pb.Goal)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_Goal{Goal: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN:
		m := new(pb.GoalCheckin)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_GoalCheckin{GoalCheckin: m}
		return out, nil
	case pb.EntityKind_ENTITY_KIND_LIFE_RECORD:
		m := new(pb.LifeRecord)
		if err := proto.Unmarshal(c.Row, m); err != nil {
			return nil, fmt.Errorf("decode change row: %w", err)
		}
		out.Row = &pb.Change_LifeRecord{LifeRecord: m}
		return out, nil
	}
	fd := oneofArm(out.ProtoReflect().Descriptor(), "row", out.Entity)
	if fd == nil {
		return nil, fmt.Errorf("engine: no row arm for entity %d", c.Entity)
	}
	msg := out.ProtoReflect().NewField(fd).Message()
	if err := proto.Unmarshal(c.Row, msg.Interface()); err != nil {
		return nil, fmt.Errorf("decode change row: %w", err)
	}
	out.ProtoReflect().Set(fd, protoreflect.ValueOfMessage(msg))
	return out, nil
}
