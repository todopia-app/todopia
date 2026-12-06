package attachments

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/q"
)

const (
	// sweepBatch is how many outbox rows one read takes.
	sweepBatch = 100
	// tickInterval is the longest the loop waits between passes (the NOTIFY normally comes first).
	tickInterval = 10 * time.Minute
	// maxLastError bounds blob_deletion.last_error.
	maxLastError = 1000
	// listenBackoff bounds the waits between LISTEN reconnections.
	listenBackoffMin = time.Second
	listenBackoffMax = 30 * time.Second
)

// Deleter removes every object under a key prefix and returns how many it removed (platform/blob's
// Store). Removing a prefix that holds nothing is not an error.
type Deleter interface {
	DeletePrefix(ctx context.Context, prefix string) (int, error)
}

// Loop drains the blob_deletion outbox (A10): it deletes the objects of every due prefix, then the row.
type Loop struct {
	pool     *pgxpool.Pool
	d        Deleter
	log      *slog.Logger
	now      func() time.Time
	interval time.Duration
}

// NewLoop is a Loop that deletes through d on the clock now.
func NewLoop(pool *pgxpool.Pool, d Deleter, log *slog.Logger, now func() time.Time) *Loop {
	return &Loop{pool: pool, d: d, log: log, now: now, interval: tickInterval}
}

// Run sweeps at once, then again on every NOTIFY on tp_blobs and every ten minutes, until ctx ends; it
// then returns nil. A failed sweep is logged and left to the next one.
func (l *Loop) Run(ctx context.Context) error {
	wake := make(chan struct{}, 1)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { defer wg.Done(); l.listen(ctx, wake) }()
	defer wg.Wait()
	tick := time.NewTicker(l.interval)
	defer tick.Stop()
	for {
		l.pass(ctx)
		select {
		case <-ctx.Done():
			return nil
		case <-wake:
		case <-tick.C:
		}
	}
}

func (l *Loop) pass(ctx context.Context) {
	n, err := Sweep(ctx, l.pool, l.d, l.now())
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		l.log.WarnContext(ctx, "attachments: blob deletion failed", "deleted", n, "err", err)
	} else if n > 0 {
		l.log.InfoContext(ctx, "attachments: blob prefixes deleted", "n", n)
	}
}

// listen holds a connection of its own on LISTEN tp_blobs and pokes wake on every notification; a lost
// connection is reopened with backoff (the ticker keeps the loop going meanwhile), and each
// (re)connection pokes once for the notifications it may have missed.
func (l *Loop) listen(ctx context.Context, wake chan<- struct{}) {
	backoff := listenBackoffMin
	for {
		err := l.listenOnce(ctx, wake, &backoff)
		if ctx.Err() != nil {
			return
		}
		l.log.WarnContext(ctx, "attachments: listen connection lost", "err", err, "retry_in", backoff)
		t := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
		}
		backoff = min(backoff*2, listenBackoffMax)
	}
}

func (l *Loop) listenOnce(ctx context.Context, wake chan<- struct{}, backoff *time.Duration) error {
	pc, err := l.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	// Out of the pool: the connection is the loop's for its life, and the pool may open another.
	conn := pc.Hijack()
	defer func() {
		cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		_ = conn.Close(cctx)
	}()
	if err := q.New(conn).ListenBlobs(ctx); err != nil {
		return err
	}
	*backoff = listenBackoffMin
	poke(wake)
	for {
		if _, err := conn.WaitForNotification(ctx); err != nil {
			return err
		}
		poke(wake)
	}
}

func poke(wake chan<- struct{}) {
	select {
	case wake <- struct{}{}:
	default:
	}
}

// Sweep deletes, oldest first, the objects of every outbox row due at now and then the row, and returns
// how many rows it completed. A prefix that fails keeps its row and its not_before, counts an attempt,
// stores the (truncated) error and is not tried again in this sweep; the other rows go on, and the
// errors are joined.
func Sweep(ctx context.Context, pool *pgxpool.Pool, d Deleter, now time.Time) (deleted int, err error) {
	return sweep(ctx, pool, d, now, sweepBatch)
}

func sweep(ctx context.Context, pool *pgxpool.Pool, d Deleter, now time.Time, batch int) (int, error) {
	qs := q.New(pool)
	var (
		deleted int
		errs    []error
		// Rows that failed in this sweep: still due, so excluded from the next read. A non-nil
		// slice: a NULL array would match nothing.
		skip = make([]int64, 0)
	)
	for ctx.Err() == nil {
		rows, err := qs.DueBlobDeletions(ctx, q.DueBlobDeletionsParams{Now: pgtype.Timestamptz{Time: now, Valid: true}, Skip: skip, Batch: int32(batch)})
		if err != nil {
			errs = append(errs, fmt.Errorf("read due blob deletions: %w", err))
			break
		}
		for _, r := range rows {
			if ctx.Err() != nil {
				break
			}
			_, err := d.DeletePrefix(ctx, r.Prefix)
			if err == nil {
				if err = qs.DeleteBlobDeletion(ctx, r.ID); err != nil {
					err = fmt.Errorf("remove the outbox row: %w", err)
				}
			}
			if err == nil {
				deleted++
				continue
			}
			if ctx.Err() != nil {
				break // an interrupted delete is not a failed attempt
			}
			errs = append(errs, fmt.Errorf("delete %s: %w", r.Prefix, err))
			skip = append(skip, r.ID)
			if ferr := qs.FailBlobDeletion(ctx, q.FailBlobDeletionParams{ID: r.ID, LastError: clip(err.Error())}); ferr != nil {
				errs = append(errs, fmt.Errorf("record the failure of %s: %w", r.Prefix, ferr))
			}
		}
		if len(rows) < batch {
			break
		}
	}
	if ctx.Err() != nil {
		errs = append(errs, ctx.Err())
	}
	return deleted, errors.Join(errs...)
}

// clip makes s fit last_error: valid UTF-8 without NUL, at most maxLastError characters.
func clip(s string) string {
	s = strings.ReplaceAll(strings.ToValidUTF8(s, "?"), "\x00", "")
	if utf8.RuneCountInString(s) <= maxLastError {
		return s
	}
	return string([]rune(s)[:maxLastError])
}
