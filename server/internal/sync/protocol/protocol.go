// Package protocol holds the WebSocket frame protocol constants and the
// protobuf-over-binary-frame codec shared by server and Go clients.
package protocol

import (
	"context"
	"errors"
	"fmt"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

const (
	// Version is the protocol version this server speaks. 2: repeating tasks
	// (Task.rrule, repeat_mode, exdates; ADR 0017). 3: reminders (Task.reminders,
	// UserSettings.timezone and the default reminders; ADR 0018). 4: attachments
	// (the attachment entity and `att:` references; ADR 0022). 5: notes (the
	// `note` task status; ADR 0030). 6: won't do (the `wont_do` task status; ADR 0035). 7: list covers (the `NONE` cover source and
	// List.cover). 8: external calendars (the calendar_account, external_calendar and
	// external_event kinds; ADR 0045). 9: billing (the entitlement kind and
	// PAYMENT_REQUIRED; ADR 0064). 10: goals (the goal and goal_checkin kinds,
	// Task.goal_id, UserSettings.pinned_goal_id; goals spec 2026-12-13). 11: the life pages
	// (the life_record kind, UserSettings.nav_hidden and language; ADR 0096).
	Version uint32 = 11
	// MinVersion is the oldest client protocol version the server accepts, on the
	// WebSocket and on the HTTP fallback (header HeaderName): a version-3 editor
	// drops `att:` targets when it saves a description and would erase pictures
	// (M5d A23); a version-4 client does not know the note status; a version-5
	// client reads won't do as an unknown status and could write todo over it; a version-6 client would read a `NONE` task cover as a cover
	// with an unknown source. A version-7 client stays accepted: it skips the external calendar
	// kinds as unknown and shows no events (ADR 0045).
	MinVersion uint32 = 7
	// HeaderName carries the client's protocol version on HTTP sync requests.
	HeaderName = "X-TP-Protocol"
	// MaxFrame is the largest frame either side accepts (16 MiB).
	MaxFrame = 16 << 20
)

// Supported reports whether a client speaking version v may connect.
func Supported(v uint32) bool { return v >= MinVersion }

// DecodeError is returned by the Read functions for a frame that is not a
// binary protobuf message (as opposed to a transport error).
type DecodeError struct{ Err error }

func (e *DecodeError) Error() string { return "protocol: decode: " + e.Err.Error() }
func (e *DecodeError) Unwrap() error { return e.Err }

var errNotBinary = errors.New("frame is not binary")

func read(ctx context.Context, c *websocket.Conn, m proto.Message) error {
	typ, b, err := c.Read(ctx)
	if err != nil {
		return err
	}
	if typ != websocket.MessageBinary {
		return &DecodeError{errNotBinary}
	}
	if err := proto.Unmarshal(b, m); err != nil {
		return &DecodeError{err}
	}
	return nil
}

// ReadClient reads one ClientMessage.
func ReadClient(ctx context.Context, c *websocket.Conn) (*pb.ClientMessage, error) {
	m := &pb.ClientMessage{}
	if err := read(ctx, c, m); err != nil {
		return nil, err
	}
	return m, nil
}

// WriteServer writes one ServerMessage as a binary frame.
func WriteServer(ctx context.Context, c *websocket.Conn, m *pb.ServerMessage) error {
	b, err := proto.Marshal(m)
	if err != nil {
		return fmt.Errorf("protocol: encode: %w", err)
	}
	return c.Write(ctx, websocket.MessageBinary, b)
}

// ReadServer reads one ServerMessage (client side).
func ReadServer(ctx context.Context, c *websocket.Conn) (*pb.ServerMessage, error) {
	m := &pb.ServerMessage{}
	if err := read(ctx, c, m); err != nil {
		return nil, err
	}
	return m, nil
}

// WriteClient writes one ClientMessage as a binary frame (client side).
func WriteClient(ctx context.Context, c *websocket.Conn, m *pb.ClientMessage) error {
	b, err := proto.Marshal(m)
	if err != nil {
		return fmt.Errorf("protocol: encode: %w", err)
	}
	return c.Write(ctx, websocket.MessageBinary, b)
}
