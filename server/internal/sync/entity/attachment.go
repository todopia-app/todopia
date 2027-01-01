package entity

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/attachment"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// freshWindow is how long a never-referenced attachment counts against the quota (spec A6).
const freshWindow = 24 * time.Hour

// latePutWindow is when the second deletion pass of a purged attachment's objects runs: a presigned
// PUT stays valid 1 h, so a late upload is caught (spec A10).
const latePutWindow = 2 * time.Hour

// AttachmentRow is the row type of the attachment entity: the domain row plus its timestamps and
// the server-only columns (never on the wire).
type AttachmentRow struct {
	attachment.Attachment
	CreatedAt, UpdatedAt time.Time
	// UnreferencedSince is when the row lost its last reference (= CreatedAt when it never had
	// one); nil while referenced (A3).
	UnreferencedSince *time.Time
	// ReadyAt is when the upload completed; nil while pending.
	ReadyAt *time.Time
}

// ID implements Row.
func (r AttachmentRow) ID() uuid.UUID { return r.Attachment.ID }

// Kind implements Row.
func (AttachmentRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_ATTACHMENT }

// AttachmentCodec is the Entity of kind attachment (M5d, ADR 0022). A client only CREATEs a row;
// the server writes the rest (Validate allows it only under WithSystem). Never trashed: SetTrash
// and Restore are CodeInvalid. A CREATE is checked against the actor's quota (Quota.Of):
// app_user.storage_quota_bytes, else PaidQuota (bytes) with a paid plan, else DefaultQuota.
type AttachmentCodec struct {
	DefaultQuota int64
	PaidQuota    int64
}

// Quota is the attachment quota rule (M5d A6, billing spec §5.3, ruling R4), in bytes: a user's
// override (app_user.storage_quota_bytes, worker storage-quota) wins; else Paid
// (TP_STORAGE_QUOTA_PAID_BYTES) when their entitlement's plan is Pro (monthly or yearly), the year
// pass (ADR 0088), Lifetime or Unlimited; else Default (TP_STORAGE_QUOTA_BYTES): the trial, or no entitlement row yet. The
// plan decides, not access: an expired Pro keeps its paid quota (it cannot upload anyway).
type Quota struct{ Default, Paid int64 }

// Of is the quota of a user with this override (0 = none; the schema keeps a set value positive)
// and this entitlement plan ("" = no row). Chill and the trial have the default quota.
func (qt Quota) Of(override int64, plan string) int64 {
	if override > 0 {
		return override
	}
	switch entitlementPlans.pb(plan) {
	case pb.Plan_PLAN_PRO_MONTHLY, pb.Plan_PLAN_PRO_YEARLY, pb.Plan_PLAN_YEAR_PASS, pb.Plan_PLAN_LIFETIME, pb.Plan_PLAN_UNLIMITED:
		return qt.Paid
	default:
		return qt.Default
	}
}

// The client's CREATE fields are create-only; the server fields merge on any op so a system
// mutation can set them, and the planner refuses them from clients.
var attachmentMask = maskRules{
	createOnly: set("task_id", "kind", "name", "mime", "size_bytes", "duration_ms", "waveform"),
	allowed:    set("preview_mime", "preview_bytes", "width", "height", "upload_state", "referenced"),
	owned:      set("id", "workspace_id", "created_at", "updated_at"),
}

var (
	attachmentKinds  = map[attachment.Kind]string{attachment.KindImage: "image", attachment.KindAudio: "audio", attachment.KindFile: "file"}
	attachmentKindOf = map[string]attachment.Kind{"image": attachment.KindImage, "audio": attachment.KindAudio, "file": attachment.KindFile}
)

// Kind implements Entity.
func (AttachmentCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_ATTACHMENT }

func asAttachment(r Row) (*AttachmentRow, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case AttachmentRow:
		return &v, nil
	default:
		return nil, wrongRow("attachment", r)
	}
}

// AttachmentFromDB converts a stored row (also for api/attachmentapi's lookups); a kind or upload
// state the schema's CHECKs should have refused is an infrastructure error.
func AttachmentFromDB(r q.Attachment) (AttachmentRow, error) {
	k, ok := attachmentKindOf[r.Kind]
	if !ok || (r.UploadState != "pending" && r.UploadState != "ready") || r.DurationMs < 0 || r.Width < 0 || r.Height < 0 {
		return AttachmentRow{}, fmt.Errorf("attachment %s: corrupt row (kind %q, upload_state %q)", goUUID(r.ID), r.Kind, r.UploadState)
	}
	var wave []byte
	if len(r.Waveform) > 0 {
		wave = r.Waveform
	}
	return AttachmentRow{
		Attachment: attachment.Attachment{
			ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), TaskID: goUUID(r.TaskID), Kind: k, Name: r.Name, Mime: r.Mime,
			SizeBytes: r.SizeBytes, DurationMs: uint32(r.DurationMs), Waveform: wave, PreviewMime: r.PreviewMime,
			PreviewBytes: r.PreviewBytes, Width: uint32(r.Width), Height: uint32(r.Height), Ready: r.UploadState == "ready",
			Referenced: r.Referenced,
		},
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
		UnreferencedSince: goTSp(r.UnreferencedSince), ReadyAt: goTSp(r.ReadyAt),
	}, nil
}

// Load implements Entity.
func (AttachmentCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetAttachment(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load attachment: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	a, err := AttachmentFromDB(r)
	if err != nil {
		return nil, false, err
	}
	return a, true, nil
}

// wireInt64 narrows a wire uint64 to the domain's int64 without wrapping.
func wireInt64(field string, v uint64) (int64, *planner.Error) {
	if v > math.MaxInt64 {
		return 0, planner.Reject(planner.CodeInvalid, "attachment %s %d is out of range", field, v)
	}
	return int64(v), nil
}

// Merge implements Entity.
func (AttachmentCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	a := AttachmentRow{Attachment: attachment.Attachment{ID: id, WorkspaceID: ws}}
	if !create {
		c, err := asAttachment(cur)
		if err != nil {
			return nil, err
		}
		a = *c
	}
	if e := attachmentMask.check("attachment", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.Attachment]("attachment", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "task_id":
			u, err := parseUUID(path, p.GetTaskId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "attachment field %q: %v", path, err)
			}
			a.TaskID = u
		case "kind":
			v := p.GetKind()
			if v < 0 || v > math.MaxUint8 || attachmentKinds[attachment.Kind(v)] == "" {
				return nil, planner.Reject(planner.CodeInvalid, "attachment kind %v is not image, audio or file", v)
			}
			a.Attachment.Kind = attachment.Kind(v)
		case "name":
			a.Name = p.GetName()
		case "mime":
			a.Mime = p.GetMime()
		case "size_bytes":
			if a.SizeBytes, e = wireInt64(path, p.GetSizeBytes()); e != nil {
				return nil, e
			}
		case "duration_ms":
			a.DurationMs = p.GetDurationMs()
		case "waveform":
			a.Waveform = nil
			if w := p.GetWaveform(); len(w) > 0 {
				a.Waveform = append([]byte(nil), w...)
			}
		case "preview_mime":
			a.PreviewMime = p.GetPreviewMime()
		case "preview_bytes":
			if a.PreviewBytes, e = wireInt64(path, p.GetPreviewBytes()); e != nil {
				return nil, e
			}
		case "width":
			a.Width = p.GetWidth()
		case "height":
			a.Height = p.GetHeight()
		case "upload_state":
			switch p.GetUploadState() {
			case pb.UploadState_UPLOAD_STATE_PENDING:
				a.Ready = false
			case pb.UploadState_UPLOAD_STATE_READY:
				a.Ready = true
			default:
				return nil, planner.Reject(planner.CodeInvalid, "attachment upload_state %v is not pending or ready", p.GetUploadState())
			}
		case "referenced":
			a.Referenced = p.GetReferenced()
		}
	}
	return a, nil
}

// SetTrash implements Entity: an attachment is never trashed (A2).
func (AttachmentCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, planner.Reject(planner.CodeInvalid, "an attachment is never trashed; remove it from the description")
}

// Validate implements Entity. A CREATE loads the owner task (a row of this workspace, live or
// trashed) and, for a client, the actor's quota left (spec A6, on the push's clock); it refuses an
// id in use anywhere. The new row is pending and starts referenced when a task of the workspace
// already refers to it (A3: the description may save before the CREATE), else unreferenced
// (unreferenced_since = created_at). Server fields and UPDATE / PURGE need WithSystem (planner/attachment decides). A system
// UPDATE that makes the row ready stamps ready_at. Under WithCollectBefore (the GC) a PURGE of a row
// no longer collectable is CodeNotFound.
func (c AttachmentCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asAttachment(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs an attachment row"))
	}
	p, err := asAttachment(prev)
	if err != nil {
		return nil, err
	}
	qs := q.New(tx)
	now = micro(now)
	f := attachment.Facts{System: IsSystem(ctx)}
	var refExists bool
	switch op {
	case planner.OpCreate:
		if p != nil {
			return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.Attachment.ID)
		}
		n.UpdatedAt = now
		var user uuid.UUID
		if !f.System {
			var ok bool
			if user, ok = ActorFrom(ctx); !ok {
				return nil, errors.New("entity: an attachment create needs the actor in the context (WithActor)")
			}
		}
		var (
			tr       q.Task
			taskErr  error
			attErr   error
			quotaOf  q.StorageQuotaOfRow
			quotaErr error
			used     int64
			usedErr  error
			refErr   error
		)
		fns := []func(*q.Queries) error{
			func(bqs *q.Queries) error {
				tr, taskErr = bqs.GetTask(ctx, pgUUID(n.TaskID))
				return nil
			},
			func(bqs *q.Queries) error {
				_, attErr = bqs.GetAttachment(ctx, pgUUID(n.Attachment.ID))
				return nil
			},
			func(bqs *q.Queries) error {
				refExists, refErr = bqs.AttachmentRefExists(ctx, q.AttachmentRefExistsParams{WorkspaceID: pgUUID(ws), AttachmentID: pgUUID(n.Attachment.ID)})
				return nil
			},
		}
		if !f.System {
			fns = append(fns,
				func(bqs *q.Queries) error {
					quotaOf, quotaErr = bqs.StorageQuotaOf(ctx, q.StorageQuotaOfParams{UserID: pgUUID(user), Now: pgTS(now)})
					return nil
				},
				func(bqs *q.Queries) error {
					used, usedErr = bqs.StorageUsage(ctx, q.StorageUsageParams{UserID: pgUUID(user), FreshSince: pgTS(now.Add(-freshWindow))})
					return nil
				},
			)
		}
		if err := db.RunBatch(ctx, tx, fns...); err != nil {
			return nil, fmt.Errorf("validate attachment create: %w", err)
		}
		switch {
		case taskErr == nil:
			f.TaskExists = goUUID(tr.WorkspaceID) == ws
		case !errors.Is(taskErr, pgx.ErrNoRows):
			return nil, fmt.Errorf("load attachment task: %w", taskErr)
		}
		if attErr == nil {
			return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.Attachment.ID)
		}
		if !errors.Is(attErr, pgx.ErrNoRows) {
			return nil, fmt.Errorf("check attachment id: %w", attErr)
		}
		if f.System {
			f.QuotaLeft = math.MaxInt64
		} else {
			if quotaErr != nil {
				return nil, fmt.Errorf("storage quota: %w", quotaErr)
			}
			if usedErr != nil {
				return nil, fmt.Errorf("storage usage: %w", usedErr)
			}
			quota := Quota{Default: c.DefaultQuota, Paid: c.PaidQuota}.Of(quotaOf.StorageQuotaBytes.Int64, quotaOf.Plan)
			f.QuotaLeft = quota - used
		}
		if refErr != nil {
			return nil, fmt.Errorf("attachment referenced: %w", refErr)
		}
	case planner.OpUpdate:
		switch tr, err := qs.GetTask(ctx, pgUUID(n.TaskID)); {
		case err == nil:
			f.TaskExists = goUUID(tr.WorkspaceID) == ws
		case !errors.Is(err, pgx.ErrNoRows):
			return nil, fmt.Errorf("load attachment task: %w", err)
		}
		n.UpdatedAt = now
	}
	if e := attachment.Validate(n.Attachment, op, f); e != nil {
		return nil, e
	}
	if cutoff, gc := collectBefore(ctx); gc && op == planner.OpPurge && !collectable(*p, cutoff) {
		return nil, planner.Reject(planner.CodeNotFound, "attachment %s is no longer collectable", n.Attachment.ID)
	}
	switch op {
	case planner.OpCreate:
		n.Referenced = refExists
		n.CreatedAt = now
		n.ReadyAt = nil
		n.UnreferencedSince = &now
		if n.Referenced {
			n.UnreferencedSince = nil
		}
		if n.Ready {
			n.ReadyAt = &now
		}
	case planner.OpUpdate:
		switch {
		case n.Ready && !p.Ready:
			n.ReadyAt = &now
		case !n.Ready:
			n.ReadyAt = nil
		}
		switch {
		case n.Referenced:
			n.UnreferencedSince = nil
		case p.Referenced:
			n.UnreferencedSince = &now
		}
	}
	return *n, nil
}

// collectable reports whether the GC may purge r at cutoff (A7): unreferenced since before cutoff,
// or still pending and created before it.
func collectable(r AttachmentRow, cutoff time.Time) bool {
	return r.UnreferencedSince != nil && r.UnreferencedSince.Before(cutoff) || !r.Ready && r.CreatedAt.Before(cutoff)
}

// Storage is user's attachment usage at now (spec A6: the referenced attachments of the workspaces
// they own, plus those never referenced and created within the last day) and their quota
// (quota.Of their override and entitlement plan). The quota check of a CREATE and
// GET /api/attachments/usage both read it.
func Storage(ctx context.Context, qs *q.Queries, user uuid.UUID, quota Quota, now time.Time) (used, limit int64, err error) {
	of, err := qs.StorageQuotaOf(ctx, q.StorageQuotaOfParams{UserID: pgUUID(user), Now: pgTS(now)})
	if err != nil {
		return 0, 0, fmt.Errorf("storage quota: %w", err)
	}
	used, err = qs.StorageUsage(ctx, q.StorageUsageParams{UserID: pgUUID(user), FreshSince: pgTS(micro(now).Add(-freshWindow))})
	if err != nil {
		return 0, 0, fmt.Errorf("storage usage: %w", err)
	}
	return used, quota.Of(of.StorageQuotaBytes.Int64, of.Plan), nil
}

// MayCascade implements CascadeChecker.
func (AttachmentCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: an attachment has no dependents.
func (AttachmentCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity.
func (c AttachmentCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (AttachmentCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	a, err := asAttachment(r)
	if err != nil || a == nil {
		return errors.Join(err, errors.New("entity: Write needs an attachment row"))
	}
	if op == planner.OpPurge {
		// Every hard delete (the owner's purge, the GC) enqueues the objects' prefix in the same
		// transaction (A10), twice, on the push's clock; the notification wakes the deletion loop
		// on commit and is dropped on rollback.
		now, err := pushNow(ctx)
		if err != nil {
			return err
		}
		if err := qs.DeleteAttachment(ctx, pgUUID(a.Attachment.ID)); err != nil {
			return fmt.Errorf("purge attachment: %w", err)
		}
		_, _, prefix := attachment.Keys(a.WorkspaceID, a.Attachment.ID)
		if err := qs.EnqueueBlobDeletion(ctx, q.EnqueueBlobDeletionParams{
			Prefixes: []string{prefix}, Now: pgTS(now), Later: pgTS(now.Add(latePutWindow)),
		}); err != nil {
			return fmt.Errorf("enqueue blob deletion: %w", err)
		}
		if err := qs.NotifyBlobDeletion(ctx); err != nil {
			return fmt.Errorf("notify blob deletion: %w", err)
		}
		return nil
	}
	if a.CreatedAt.IsZero() || a.UpdatedAt.IsZero() {
		return errors.New("entity: attachment row has no created_at/updated_at")
	}
	state := "pending"
	if a.Ready {
		state = "ready"
	}
	if !existed {
		wave := a.Waveform
		if wave == nil {
			wave = []byte{} // NOT NULL: an empty waveform, never NULL
		}
		err = qs.InsertAttachment(ctx, q.InsertAttachmentParams{
			ID: pgUUID(a.Attachment.ID), WorkspaceID: pgUUID(a.WorkspaceID), TaskID: pgUUID(a.TaskID), Kind: attachmentKinds[a.Attachment.Kind],
			Name: a.Name, Mime: a.Mime, SizeBytes: a.SizeBytes, DurationMs: int32(a.DurationMs), Waveform: wave,
			PreviewMime: a.PreviewMime, PreviewBytes: a.PreviewBytes, Width: int32(a.Width), Height: int32(a.Height),
			UploadState: state, Referenced: a.Referenced, UnreferencedSince: pgTSp(a.UnreferencedSince), ReadyAt: pgTSp(a.ReadyAt),
			CreatedAt: pgTS(a.CreatedAt), UpdatedAt: pgTS(a.UpdatedAt),
		})
	} else {
		err = qs.UpdateAttachment(ctx, q.UpdateAttachmentParams{
			ID: pgUUID(a.Attachment.ID), TaskID: pgUUID(a.TaskID), PreviewMime: a.PreviewMime, PreviewBytes: a.PreviewBytes,
			Width: int32(a.Width), Height: int32(a.Height), UploadState: state, Referenced: a.Referenced,
			UnreferencedSince: pgTSp(a.UnreferencedSince), ReadyAt: pgTSp(a.ReadyAt), UpdatedAt: pgTS(a.UpdatedAt),
		})
	}
	if err != nil {
		return fmt.Errorf("write attachment: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (AttachmentCodec) Encode(r Row) ([]byte, error) {
	a, err := asAttachment(r)
	if err != nil || a == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an attachment row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBAttachment(*a))
}

// EncodeChange implements ChangeEncoder.
func (AttachmentCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	a, err := asAttachment(r)
	if err != nil || a == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an attachment row"))
	}
	m := ToPBAttachment(*a)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_Attachment{Attachment: m}
	return b, nil
}

// Restore implements Entity: an attachment is never trashed, so it has no batch.
func (AttachmentCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, planner.Reject(planner.CodeInvalid, "an attachment is never trashed"), nil
}

// ToPBAttachment converts an attachment row to its protocol message (the server-only columns stay
// on the server).
func ToPBAttachment(a AttachmentRow) *pb.Attachment {
	state := pb.UploadState_UPLOAD_STATE_PENDING
	if a.Ready {
		state = pb.UploadState_UPLOAD_STATE_READY
	}
	return &pb.Attachment{
		Id: a.Attachment.ID.String(), WorkspaceId: a.WorkspaceID.String(), TaskId: a.TaskID.String(),
		Kind: pb.AttachmentKind(a.Attachment.Kind), Name: a.Name, Mime: a.Mime, SizeBytes: uint64(a.SizeBytes),
		DurationMs: a.DurationMs, Waveform: a.Waveform, PreviewMime: a.PreviewMime, PreviewBytes: uint64(a.PreviewBytes),
		Width: a.Width, Height: a.Height, UploadState: state, Referenced: a.Referenced,
		CreatedAt: pbTSv(a.CreatedAt), UpdatedAt: pbTSv(a.UpdatedAt),
	}
}

// referenceDiff keeps attachment_ref equal to the references of a task's description (A3) on a
// CREATE (prev nil) or UPDATE, and returns an UPDATE for every attachment of the workspace whose
// referenced state flips. Nothing is sent when neither description holds "att:" or the description
// did not change; otherwise one statement (SyncAttachmentRefs) diffs the stored rows against the
// references, writes the difference and returns the flips. A reference to an id that is no
// attachment of the workspace is stored (its CREATE may follow) but flips nothing.
func referenceDiff(ctx context.Context, qs *q.Queries, ws uuid.UUID, prev, next *task.Task) ([]Out, error) {
	before := ""
	if prev != nil {
		if prev.DescriptionMD == next.DescriptionMD {
			return nil, nil
		}
		before = prev.DescriptionMD
	}
	mayBefore, mayNext := attachment.MayRefer(before), attachment.MayRefer(next.DescriptionMD)
	if !mayBefore && !mayNext {
		return nil, nil
	}
	var beforeRefs, nextRefs []uuid.UUID
	if mayBefore {
		beforeRefs = attachment.Refs(before)
	}
	if mayNext {
		nextRefs = attachment.Refs(next.DescriptionMD)
	}
	if sameUUIDSet(beforeRefs, nextRefs) {
		return nil, nil
	}
	now, err := pushNow(ctx)
	if err != nil {
		return nil, err
	}
	var rows []q.Attachment
	switch {
	case len(beforeRefs) == 0:
		rows, err = qs.AddAttachmentRefs(ctx, q.AddAttachmentRefsParams{WorkspaceID: pgUUID(ws), TaskID: pgUUID(next.ID), Ids: pgUUIDs(nextRefs)})
	case len(nextRefs) == 0:
		rows, err = qs.ClearAttachmentRefs(ctx, q.ClearAttachmentRefsParams{WorkspaceID: pgUUID(ws), TaskID: pgUUID(next.ID)})
	default:
		ids := make([]pgtype.UUID, 0, len(nextRefs)) // never nil: NULL would match nothing in the statement
		ids = append(ids, pgUUIDs(nextRefs)...)
		rows, err = qs.SyncAttachmentRefs(ctx, q.SyncAttachmentRefsParams{WorkspaceID: pgUUID(ws), TaskID: pgUUID(next.ID), Ids: ids})
	}
	if err != nil {
		return nil, fmt.Errorf("sync attachment refs: %w", err)
	}
	return flipRows(rows, now)
}

// sameUUIDSet reports whether two deduplicated UUID slices contain the same set.
func sameUUIDSet(a, b []uuid.UUID) bool {
	if len(a) != len(b) {
		return false
	}
	switch len(a) {
	case 0:
		return true
	case 1:
		return a[0] == b[0]
	}
	if len(a) <= 8 {
		for _, x := range a {
			found := false
			for _, y := range b {
				if x == y {
					found = true
					break
				}
			}
			if !found {
				return false
			}
		}
		return true
	}
	set := make(map[uuid.UUID]struct{}, len(a))
	for _, x := range a {
		set[x] = struct{}{}
	}
	for _, y := range b {
		if _, ok := set[y]; !ok {
			return false
		}
	}
	return true
}

// referenceFlips returns an UPDATE for every attachment of the workspace among ids whose
// referenced column disagrees with attachment_ref: referenced, or unreferenced since now (A3).
func referenceFlips(ctx context.Context, qs *q.Queries, ws uuid.UUID, ids []uuid.UUID, now time.Time) ([]Out, error) {
	rows, err := qs.AttachmentsToFlip(ctx, q.AttachmentsToFlipParams{WorkspaceID: pgUUID(ws), Ids: pgUUIDs(ids)})
	if err != nil {
		return nil, fmt.Errorf("attachments to flip: %w", err)
	}
	return flipRows(rows, now)
}

// flipRows turns stored attachments into their flipped UPDATE rows: referenced, or unreferenced
// since now.
func flipRows(rows []q.Attachment, now time.Time) ([]Out, error) {
	out := make([]Out, 0, len(rows))
	for _, r := range rows {
		a, err := AttachmentFromDB(r)
		if err != nil {
			return nil, err
		}
		a.Referenced = !a.Referenced
		a.UnreferencedSince = nil
		if !a.Referenced {
			since := now
			a.UnreferencedSince = &since
		}
		a.UpdatedAt = now
		out = append(out, Out{Row: a, Op: planner.OpUpdate})
	}
	return out, nil
}

// attachmentPurge is what a purge of tasks does to attachments (A8): byOwner holds, per purged
// task, its attachments re-homed (OpUpdate, task_id = the oldest task outside the purge that
// refers to it) or purged (OpPurge; AttachmentCodec.Write enqueues the objects), to be written
// before the task; flips are the attachments of surviving tasks that lost their last reference
// with the purged tasks (OpUpdate).
type attachmentPurge struct {
	byOwner map[uuid.UUID][]Out
	flips   []Out
}

// purgeAttachments computes attachmentPurge for the tasks of one purge (every task the purge
// deletes, nested ones included). It deletes their attachment_ref rows first (ON DELETE CASCADE
// would anyway), so every reference left is from a task outside the purge, live or trashed in
// another batch. One query when no purged task owns an attachment or refers to one.
func purgeAttachments(ctx context.Context, qs *q.Queries, ws uuid.UUID, tasks []task.Task) (attachmentPurge, error) {
	var res attachmentPurge
	ids := make([]uuid.UUID, len(tasks))
	refer := false
	for i, t := range tasks {
		ids[i] = t.ID
		refer = refer || attachment.MayRefer(t.DescriptionMD)
	}
	if len(ids) == 0 {
		return res, nil
	}
	var referred []uuid.UUID
	if refer {
		rows, err := qs.DeleteAttachmentRefsOfTasks(ctx, pgUUIDs(ids))
		if err != nil {
			return res, fmt.Errorf("delete attachment refs of tasks: %w", err)
		}
		seen := map[uuid.UUID]bool{}
		for _, r := range rows {
			if id := goUUID(r); !seen[id] {
				seen[id] = true
				referred = append(referred, id)
			}
		}
	}
	owned, err := qs.AttachmentsOfTasks(ctx, pgUUIDs(ids))
	if err != nil {
		return res, fmt.Errorf("attachments of tasks: %w", err)
	}
	if len(owned) == 0 && len(referred) == 0 {
		return res, nil
	}
	now, err := pushNow(ctx)
	if err != nil {
		return res, err
	}
	ownedIDs := map[uuid.UUID]bool{}
	if len(owned) > 0 {
		aids := make([]uuid.UUID, len(owned))
		for i, r := range owned {
			if goUUID(r.WorkspaceID) != ws {
				return res, fmt.Errorf("attachment %s of another workspace is owned by a purged task", goUUID(r.ID))
			}
			aids[i] = goUUID(r.ID)
			ownedIDs[aids[i]] = true
		}
		targets, err := qs.AttachmentOldestReferrers(ctx, q.AttachmentOldestReferrersParams{WorkspaceID: pgUUID(ws), AttachmentIds: pgUUIDs(aids)})
		if err != nil {
			return res, fmt.Errorf("attachment referrers: %w", err)
		}
		home := make(map[uuid.UUID]uuid.UUID, len(targets))
		for _, t := range targets {
			home[goUUID(t.AttachmentID)] = goUUID(t.TaskID)
		}
		res.byOwner = map[uuid.UUID][]Out{}
		for _, r := range owned {
			a, err := AttachmentFromDB(r)
			if err != nil {
				return res, err
			}
			owner := a.TaskID
			o := Out{Row: a, Op: planner.OpPurge}
			if to, ok := home[a.Attachment.ID]; ok {
				a.TaskID, a.UpdatedAt = to, now
				o = Out{Row: a, Op: planner.OpUpdate}
			}
			res.byOwner[owner] = append(res.byOwner[owner], o)
		}
	}
	var lost []uuid.UUID
	for _, id := range referred {
		if !ownedIDs[id] {
			lost = append(lost, id)
		}
	}
	if len(lost) > 0 {
		if res.flips, err = referenceFlips(ctx, qs, ws, lost, now); err != nil {
			return res, err
		}
	}
	return res, nil
}
