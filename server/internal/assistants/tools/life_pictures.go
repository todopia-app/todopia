package tools

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/lifephotos"
)

// Pictures keeps the picture behind a link as a photo of the person's (sync/lifephotos' Links): its id and its width
// divided by its height, 0 when unknown.
type Pictures interface {
	Add(ctx context.Context, user, ws uuid.UUID, address string) (id uuid.UUID, ratio float64, err error)
}

// pictureRule limits how many pictures an account has fetched for it.
var pictureRule = ratelimit.Rule{Name: "assistants.picture", Burst: 120, Per: time.Hour}

const (
	picturesAtOnce = 6
	// picturesWait bounds all the pictures of a call: an assistant gives up on a tool that takes longer.
	picturesWait = 25 * time.Second
)

// picture is a link's photo, or why there is none.
type picture struct {
	id    string
	ratio float64
	why   string
}

// fetchPictures keeps the pictures behind links ("" = none asked for), before anything is locked. One that cannot be had
// says why and fails nothing. Without access nothing is fetched: the push would be refused.
func (t *toolset) fetchPictures(ctx context.Context, c Caller, links []string) ([]picture, error) {
	out := make([]picture, len(links))
	wanted := 0
	for _, l := range links {
		if strings.TrimSpace(l) != "" {
			wanted++
		}
	}
	if wanted == 0 {
		return out, nil
	}
	if err := t.needAccess(ctx, c); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, picturesWait)
	defer cancel()
	var wg sync.WaitGroup
	slots := make(chan struct{}, picturesAtOnce)
	for i, l := range links {
		l = strings.TrimSpace(l)
		if l == "" {
			continue
		}
		if t.d.Pictures == nil {
			out[i].why = "pictures cannot be kept here"
			continue
		}
		if t.d.Limits != nil {
			if ok, _ := t.d.Limits.Allow(ratelimit.Check{Rule: pictureRule, Key: c.UserID.String()}); !ok {
				out[i].why = "too many pictures in an hour: try this one later"
				continue
			}
		}
		wg.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			id, ratio, err := t.d.Pictures.Add(ctx, c.UserID, c.WorkspaceID, l)
			if err != nil {
				out[i].why = pictureWords(err)
				if out[i].why == "" {
					out[i].why = "it could not be kept right now"
					t.d.Log.ErrorContext(ctx, "assistants: picture", "user", c.UserID.String(), "error", err)
				}
				return
			}
			out[i].id, out[i].ratio = id.String(), ratio
		})
	}
	wg.Wait()
	return out, nil
}

// needAccess refuses a call of an account without access before it does anything the push could not take back: what it
// fetches and stores, and a change of the settings, which the engine takes without access, beside one it refuses.
func (t *toolset) needAccess(ctx context.Context, c Caller) error {
	ent, err := t.q.GetEntitlementByWorkspace(ctx, pgUUID(c.WorkspaceID))
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("entitlement: %w", err)
	}
	if !engine.HasAccess(ent, err == nil, t.d.Now()) {
		return errPaymentRequired
	}
	return nil
}

// pictureWords says why a link gave no picture; "" for a failure of todopia's own.
func pictureWords(err error) string {
	switch {
	case errors.Is(err, lifephotos.ErrAddress):
		return "its link is no http address"
	case errors.Is(err, lifephotos.ErrNotReached):
		return "its link could not be opened"
	case errors.Is(err, lifephotos.ErrTooLarge):
		return "the picture is over 5 MB"
	case errors.Is(err, lifephotos.ErrNotPicture):
		return "the link leads to no picture"
	case errors.Is(err, lifephotos.ErrQuota):
		return "the person's storage is full"
	}
	return ""
}
