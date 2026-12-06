package device

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/platform/push"
)

// sendTimeout bounds one send when Deliverer.Timeout is zero.
const sendTimeout = 10 * time.Second

// Transport sends one message to one browser of its kind.
type Transport interface {
	Send(ctx context.Context, s Subscription, payload []byte, o push.Options) error
}

type webPush struct{ s push.Sender }

func (w webPush) Send(ctx context.Context, s Subscription, payload []byte, o push.Options) error {
	return w.s.Send(ctx, push.Target{Endpoint: s.Endpoint, P256dh: s.P256dh, Auth: s.Auth}, payload, o)
}

// WebPush adapts a push.Sender (WebPush, or Capture in dev) to the "webpush" Transport.
func WebPush(s push.Sender) Transport { return webPush{s} }

// Message is what a reminder sends: the payload and its headers.
type Message struct {
	Payload []byte
	Options push.Options
}

// Deliverer sends a Message to every browser that notifies a workspace's members.
type Deliverer struct {
	Store      *Store
	Transports map[string]Transport // by kind
	Log        *slog.Logger
	Timeout    time.Duration // per send; zero means 10 s
}

// ToWorkspace sends m to every subscription of the workspace's members, concurrently (a row with
// 20 slow browsers would otherwise outlast its lease), each bounded by Timeout. A subscription
// whose send answers push.ErrGone is deleted (A19); any other failure is logged and not retried
// (A14); a kind with no transport is skipped. The error is only from reading the subscriptions.
func (d *Deliverer) ToWorkspace(ctx context.Context, ws uuid.UUID, m Message) error {
	subs, err := d.Store.ForWorkspace(ctx, ws)
	if err != nil {
		return err
	}
	timeout := d.Timeout
	if timeout <= 0 {
		timeout = sendTimeout
	}
	var wg sync.WaitGroup
	for _, s := range subs {
		t, ok := d.Transports[s.Kind]
		if !ok {
			d.Log.WarnContext(ctx, "push: no transport for the kind", "kind", s.Kind)
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			sctx, cancel := context.WithTimeout(ctx, timeout)
			defer cancel()
			err := t.Send(sctx, s, m.Payload, m.Options)
			switch {
			case err == nil:
			case errors.Is(err, push.ErrGone):
				if derr := d.Store.Delete(ctx, s.ID); derr != nil {
					d.Log.ErrorContext(ctx, "push: delete a gone subscription", "id", s.ID, "err", derr)
				}
			default:
				// An error never carries the endpoint (a capability URL); the id names the row.
				d.Log.WarnContext(ctx, "push: send failed", "id", s.ID, "kind", s.Kind, "err", err)
			}
		}()
	}
	wg.Wait()
	return nil
}
