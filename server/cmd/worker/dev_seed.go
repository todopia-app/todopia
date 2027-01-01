package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

type devSessionResult struct {
	UserID      string `json:"user_id"`
	WorkspaceID string `json:"workspace_id"`
	InboxID     string `json:"inbox_id"`
	Session     string `json:"session"`
}

func createDevSession(
	ctx context.Context,
	pool *pgxpool.Pool,
	qs *q.Queries,
	eng *engine.Engine,
	sess *session.Store,
	addr string,
	showCompleted bool,
	onboarding bool,
) (devSessionResult, error) {
	u, err := qs.GetUserByEmail(ctx, addr)
	if errors.Is(err, pgx.ErrNoRows) {
		u, err = qs.CreateUser(ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: uuid.New(), Valid: true}, Email: addr})
	}
	if err != nil {
		return devSessionResult{}, fmt.Errorf("user: %w", err)
	}
	userID := uuid.UUID(u.ID.Bytes)

	wss, err := qs.ListWorkspacesForUser(ctx, u.ID)
	if err != nil {
		return devSessionResult{}, fmt.Errorf("list workspaces: %w", err)
	}
	var wsID uuid.UUID
	if len(wss) > 0 {
		wsID = uuid.UUID(wss[0].ID.Bytes)
	} else if wsID, err = eng.CreatePersonalWorkspace(ctx, userID); err != nil {
		return devSessionResult{}, fmt.Errorf("create workspace: %w", err)
	}
	if showCompleted {
		n, err := qs.DevShowCompleted(ctx, q.DevShowCompletedParams{WorkspaceID: pgtype.UUID{Bytes: wsID, Valid: true}, UserID: u.ID})
		if err == nil && n != 1 {
			err = fmt.Errorf("%d settings rows", n)
		}
		if err != nil {
			return devSessionResult{}, fmt.Errorf("show completed: %w", err)
		}
	}
	if !onboarding {
		// Through the engine as a system mutation, so the change log agrees with the row: a client pulling from 0
		// (the sync e2e) must read what a bootstrap reads.
		var settingsID pgtype.UUID
		if err := pool.QueryRow(ctx, `SELECT id FROM user_settings WHERE workspace_id = $1 AND user_id = $2 AND onboarding_pending`, pgtype.UUID{Bytes: wsID, Valid: true}, u.ID).Scan(&settingsID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return devSessionResult{}, fmt.Errorf("onboarding: %w", err)
		} else if err == nil {
			m := &pb.Mutation{
				Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: uuid.UUID(settingsID.Bytes).String(), Op: pb.Op_OP_UPDATE,
				Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{OnboardingPending: false}},
				Mask:  &fieldmaskpb.FieldMask{Paths: []string{"onboarding_pending"}},
			}
			if err := eng.ApplySystem(entity.WithActor(ctx, userID), wsID, []*pb.Mutation{m}); err != nil {
				return devSessionResult{}, fmt.Errorf("onboarding not pending: %w", err)
			}
		}
	}
	var inbox pgtype.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM list WHERE workspace_id = $1 AND kind = 'inbox' LIMIT 1`, pgtype.UUID{Bytes: wsID, Valid: true}).Scan(&inbox); err != nil {
		return devSessionResult{}, fmt.Errorf("inbox: %w", err)
	}
	token, err := sess.Create(ctx, userID)
	if err != nil {
		return devSessionResult{}, fmt.Errorf("create session: %w", err)
	}
	return devSessionResult{
		UserID:      userID.String(),
		WorkspaceID: wsID.String(),
		InboxID:     uuid.UUID(inbox.Bytes).String(),
		Session:     token,
	}, nil
}

// runDevSessionStdio serves newline-delimited JSON session requests over stdin/stdout using one
// shared connection pool, avoiding hundreds of worker process spawns across Playwright e2e tests.
// Refused when TP_ENV=prod.
func runDevSessionStdio(ctx context.Context, cfg config.Config, stdin io.Reader, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-session is disabled when TP_ENV=prod")
		return 1
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()

	qs := q.New(pool)
	eng := engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: cfg.StorageQuotaBytes, StorageQuotaPaid: cfg.StorageQuotaPaidBytes}), noopPub{}, time.Now)
	sess := session.NewStore(pool, time.Now)

	sc := bufio.NewScanner(stdin)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var req struct {
			Email         string `json:"email"`
			ShowCompleted bool   `json:"show_completed"`
			// Onboarding leaves the welcome tour unseen (onboarding spec §5); by default an account has seen it.
			Onboarding bool `json:"onboarding"`
			// LifePages switches the life pages on (ADR 0111); without it they are as a new account has them, never chosen.
			LifePages bool `json:"life_pages"`
		}
		writeErr := func(msg string) {
			b, _ := json.Marshal(struct {
				Error string `json:"error"`
			}{msg})
			_, _ = fmt.Fprintf(stdout, "%s\n", b)
		}
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			writeErr(fmt.Sprintf("decode request: %v", err))
			continue
		}
		addr := strings.ToLower(strings.TrimSpace(req.Email))
		if addr == "" {
			writeErr("empty email")
			continue
		}
		res, err := createDevSession(ctx, pool, qs, eng, sess, addr, req.ShowCompleted, req.Onboarding)
		if err == nil && req.LifePages {
			err = switchLifePagesOn(ctx, pool, eng, res)
		}
		if err != nil {
			writeErr(err.Error())
			continue
		}
		b, err := json.Marshal(res)
		if err != nil {
			writeErr(err.Error())
			continue
		}
		_, _ = fmt.Fprintf(stdout, "%s\n", b)
	}
	if err := sc.Err(); err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	return 0
}

// runDevSeed reads a serialized pb.Push of OP_CREATE mutations (tags, tasks, task_tags) from stdin
// and bulk-loads them into Postgres with COPY in one transaction, bumping workspace.last_sync_id
// without writing change rows. Intended for e2e budget fixtures before a client bootstraps (like dev-age-done).
// Refused when TP_ENV=prod.
func runDevSeed(ctx context.Context, cfg config.Config, stdin io.Reader, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-seed is disabled when TP_ENV=prod")
		return 1
	}
	raw, err := io.ReadAll(stdin)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, fmt.Errorf("read stdin: %w", err))
		return 1
	}
	var push pb.Push
	if err := proto.Unmarshal(raw, &push); err != nil {
		_, _ = fmt.Fprintln(stderr, fmt.Errorf("unmarshal push: %w", err))
		return 1
	}
	wsID, err := uuid.Parse(push.GetWorkspaceId())
	if err != nil {
		_, _ = fmt.Fprintln(stderr, fmt.Errorf("workspace_id: %w", err))
		return 1
	}
	wsPG := pgtype.UUID{Bytes: wsID, Valid: true}
	now := pgtype.Timestamptz{Time: time.Now().UTC().Truncate(time.Microsecond), Valid: true}

	var tagRows [][]any
	var taskRows [][]any
	var taskTagRows [][]any

	for i, m := range push.GetMutations() {
		if m.GetOp() != pb.Op_OP_CREATE {
			_, _ = fmt.Fprintf(stderr, "mutation %d: only OP_CREATE is supported\n", i)
			return 1
		}
		id, err := uuid.Parse(m.GetId())
		if err != nil {
			_, _ = fmt.Fprintf(stderr, "mutation %d: id: %v\n", i, err)
			return 1
		}
		idPG := pgtype.UUID{Bytes: id, Valid: true}

		switch m.GetEntity() {
		case pb.EntityKind_ENTITY_KIND_TAG:
			g := m.GetTag()
			if g == nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: missing tag patch\n", i)
				return 1
			}
			tagRows = append(tagRows, []any{idPG, wsPG, g.GetName(), g.GetColor(), g.GetSortKey(), now, now})

		case pb.EntityKind_ENTITY_KIND_TASK:
			t := m.GetTask()
			if t == nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: missing task patch\n", i)
				return 1
			}
			listID, err := uuid.Parse(t.GetListId())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: list_id: %v\n", i, err)
				return 1
			}
			var parentPG pgtype.UUID
			if t.GetParentTaskId() != "" {
				pid, err := uuid.Parse(t.GetParentTaskId())
				if err != nil {
					_, _ = fmt.Fprintf(stderr, "mutation %d: parent_task_id: %v\n", i, err)
					return 1
				}
				parentPG = pgtype.UUID{Bytes: pid, Valid: true}
			}
			status, err := seedTaskStatus(t.GetStatus())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: %v\n", i, err)
				return 1
			}
			var completedAt pgtype.Timestamptz
			if status == "done" {
				completedAt = now
			}
			schedKind, err := seedScheduleKind(t.GetScheduleKind())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: %v\n", i, err)
				return 1
			}
			startDate, err := seedDate(t.GetStartDate())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: start_date: %v\n", i, err)
				return 1
			}
			endDate, err := seedDate(t.GetEndDate())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: end_date: %v\n", i, err)
				return 1
			}
			var startAt, endAt pgtype.Timestamptz
			if t.GetStartAt() != nil {
				startAt = pgtype.Timestamptz{Time: t.GetStartAt().AsTime(), Valid: true}
			}
			if t.GetEndAt() != nil {
				endAt = pgtype.Timestamptz{Time: t.GetEndAt().AsTime(), Valid: true}
			}
			var tz pgtype.Text
			if t.GetTz() != "" {
				tz = pgtype.Text{String: t.GetTz(), Valid: true}
			}
			repeatMode, err := seedRepeatMode(t.GetRepeatMode())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: %v\n", i, err)
				return 1
			}
			prio := t.GetPriority()
			if prio > 3 {
				_, _ = fmt.Fprintf(stderr, "mutation %d: invalid priority %d\n", i, prio)
				return 1
			}
			exdates := make([]pgtype.Date, 0, len(t.GetExdates()))
			for _, d := range t.GetExdates() {
				pd, err := seedDate(d)
				if err != nil {
					_, _ = fmt.Fprintf(stderr, "mutation %d: exdate %q: %v\n", i, d, err)
					return 1
				}
				exdates = append(exdates, pd)
			}
			if len(t.GetReminders()) > 0 {
				_, _ = fmt.Fprintf(stderr, "mutation %d: reminders are not supported by dev-seed\n", i)
				return 1
			}
			var cover []byte
			if t.GetCover() != nil {
				cover, err = protojson.MarshalOptions{UseProtoNames: true}.Marshal(t.GetCover())
				if err != nil {
					_, _ = fmt.Fprintf(stderr, "mutation %d: cover: %v\n", i, err)
					return 1
				}
			}
			taskRows = append(taskRows, []any{
				idPG, wsPG, pgtype.UUID{Bytes: listID, Valid: true}, parentPG,
				t.GetTitle(), t.GetDescriptionMd(), status, int16(t.GetPriority()), t.GetSortKey(),
				completedAt, schedKind, startDate, endDate, startAt, endAt, tz,
				now, now, t.GetRrule(), repeatMode, exdates, t.GetHeaderSortKey(), []byte("[]"), cover,
			})

		case pb.EntityKind_ENTITY_KIND_TASK_TAG:
			tt := m.GetTaskTag()
			if tt == nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: missing task_tag patch\n", i)
				return 1
			}
			taskID, err := uuid.Parse(tt.GetTaskId())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: task_id: %v\n", i, err)
				return 1
			}
			tagID, err := uuid.Parse(tt.GetTagId())
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "mutation %d: tag_id: %v\n", i, err)
				return 1
			}
			taskTagRows = append(taskTagRows, []any{
				idPG, wsPG, pgtype.UUID{Bytes: taskID, Valid: true}, pgtype.UUID{Bytes: tagID, Valid: true}, now, now,
			})

		default:
			_, _ = fmt.Fprintf(stderr, "mutation %d: unsupported entity %v\n", i, m.GetEntity())
			return 1
		}
	}

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()

	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		var syncID int64
		if err := tx.QueryRow(ctx, `SELECT last_sync_id FROM workspace WHERE id = $1 FOR UPDATE`, wsPG).Scan(&syncID); err != nil {
			return fmt.Errorf("lock workspace: %w", err)
		}
		if len(tagRows) > 0 {
			if _, err := tx.CopyFrom(ctx, pgx.Identifier{"tag"},
				[]string{"id", "workspace_id", "name", "color", "sort_key", "created_at", "updated_at"},
				pgx.CopyFromRows(tagRows)); err != nil {
				return fmt.Errorf("copy tag: %w", err)
			}
		}
		if len(taskRows) > 0 {
			if _, err := tx.CopyFrom(ctx, pgx.Identifier{"task"},
				[]string{
					"id", "workspace_id", "list_id", "parent_task_id",
					"title", "description_md", "status", "priority", "sort_key",
					"completed_at", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz",
					"created_at", "updated_at", "rrule", "repeat_mode", "exdates", "header_sort_key", "reminders", "cover",
				},
				pgx.CopyFromRows(taskRows)); err != nil {
				return fmt.Errorf("copy task: %w", err)
			}
		}
		if len(taskTagRows) > 0 {
			if _, err := tx.CopyFrom(ctx, pgx.Identifier{"task_tag"},
				[]string{"id", "workspace_id", "task_id", "tag_id", "created_at", "updated_at"},
				pgx.CopyFromRows(taskTagRows)); err != nil {
				return fmt.Errorf("copy task_tag: %w", err)
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE workspace SET last_sync_id = last_sync_id + 1 WHERE id = $1`, wsPG); err != nil {
			return fmt.Errorf("bump last_sync_id: %w", err)
		}
		return nil
	})
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "seeded tags=%d tasks=%d task_tags=%d\n", len(tagRows), len(taskRows), len(taskTagRows))
	return 0
}

func seedTaskStatus(s pb.TaskStatus) (string, error) {
	switch s {
	case pb.TaskStatus_TASK_STATUS_TODO:
		return "todo", nil
	case pb.TaskStatus_TASK_STATUS_DONE:
		return "done", nil
	case pb.TaskStatus_TASK_STATUS_BACKLOG:
		return "backlog", nil
	case pb.TaskStatus_TASK_STATUS_NOTE:
		return "note", nil
	default:
		return "", fmt.Errorf("invalid task status %v", s)
	}
}

func seedScheduleKind(k pb.ScheduleKind) (string, error) {
	switch k {
	case pb.ScheduleKind_SCHEDULE_KIND_NONE, pb.ScheduleKind_SCHEDULE_KIND_UNSPECIFIED:
		return "none", nil
	case pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY:
		return "all_day", nil
	case pb.ScheduleKind_SCHEDULE_KIND_TIMED:
		return "timed", nil
	default:
		return "", fmt.Errorf("invalid schedule_kind %v", k)
	}
}

func seedRepeatMode(m pb.RepeatMode) (string, error) {
	switch m {
	case pb.RepeatMode_REPEAT_MODE_UNSPECIFIED, pb.RepeatMode_REPEAT_MODE_DUE:
		return "due", nil
	case pb.RepeatMode_REPEAT_MODE_COMPLETION:
		return "completion", nil
	default:
		return "", fmt.Errorf("invalid repeat_mode %v", m)
	}
}

func seedDate(s string) (pgtype.Date, error) {
	if s == "" {
		return pgtype.Date{}, nil
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return pgtype.Date{}, err
	}
	return pgtype.Date{Time: t, Valid: true}, nil
}

// switchLifePagesOn sets the account's life pages on, as its Settings do: a system mutation, so the change log agrees.
func switchLifePagesOn(ctx context.Context, pool *pgxpool.Pool, eng *engine.Engine, d devSessionResult) error {
	user, ws, err := parseIDs(d.UserID, d.WorkspaceID)
	if err != nil {
		return fmt.Errorf("life pages: %w", err)
	}
	var id pgtype.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM user_settings WHERE workspace_id = $1 AND user_id = $2`, pgtype.UUID{Bytes: ws, Valid: true},
		pgtype.UUID{Bytes: user, Valid: true}).Scan(&id); err != nil {
		return fmt.Errorf("life pages: %w", err)
	}
	m := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: uuid.UUID(id.Bytes).String(), Op: pb.Op_OP_UPDATE,
		Patch: &pb.Mutation_UserSettings{UserSettings: &pb.UserSettings{LifePages: pb.LifePages_LIFE_PAGES_ON}},
		Mask:  &fieldmaskpb.FieldMask{Paths: []string{"life_pages"}}}
	if err := eng.ApplySystem(entity.WithActor(ctx, user), ws, []*pb.Mutation{m}); err != nil {
		return fmt.Errorf("life pages: %w", err)
	}
	return nil
}

func parseIDs(user, ws string) (uuid.UUID, uuid.UUID, error) {
	u, err := uuid.Parse(user)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	w, err := uuid.Parse(ws)
	return u, w, err
}
