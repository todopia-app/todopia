package syncapi

import (
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/identity/session"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/protocol"
)

const protoType = "application/x-protobuf"

// archiveRule limits GET /sync/archive per user: the one sync read a client calls in a loop (M4b A5).
var archiveRule = ratelimit.Rule{Name: "sync.archive", Burst: 120, Per: time.Minute}

// authorize checks the Origin and the protocol version, parses ?ws= and checks the caller's
// membership, answering 400, 403, 404, 426 or 500 itself when the request must not proceed. It
// returns the workspace and the client's protocol version.
func (d *Deps) authorize(w http.ResponseWriter, r *http.Request) (uuid.UUID, uint32, bool) {
	// Same rule as the WebSocket upgrade: a present Origin must be ours.
	if o := r.Header.Get("Origin"); o != "" && o != d.PublicOrigin {
		http.Error(w, "forbidden origin", http.StatusForbidden)
		return uuid.Nil, 0, false
	}
	// Same rule as the WebSocket Hello (M5d A23): an older client must reload.
	v, err := strconv.ParseUint(r.Header.Get(protocol.HeaderName), 10, 32)
	if err != nil || !protocol.Supported(uint32(v)) {
		upgradeRequired(w, protocol.MinVersion)
		return uuid.Nil, 0, false
	}
	version := uint32(v)
	ws, err := uuid.Parse(r.URL.Query().Get("ws"))
	if err != nil {
		http.Error(w, "invalid ws", http.StatusBadRequest)
		return uuid.Nil, 0, false
	}
	user, _ := session.UserID(r.Context())
	member, err := d.Engine.IsMember(r.Context(), ws, user)
	if err != nil {
		d.internal(w, r, "membership check", err)
		return uuid.Nil, 0, false
	}
	if member {
		return ws, version, true
	}
	// Not a member: tell an unknown workspace from a forbidden one.
	exists, err := d.Engine.WorkspaceExists(r.Context(), ws)
	if err != nil {
		d.internal(w, r, "workspace lookup", err)
		return uuid.Nil, 0, false
	}
	if !exists {
		http.Error(w, "workspace not found", http.StatusNotFound)
		return uuid.Nil, 0, false
	}
	http.Error(w, "forbidden", http.StatusForbidden)
	return uuid.Nil, 0, false
}

// upgradeRequired answers 426 with the oldest protocol version the client must speak.
func upgradeRequired(w http.ResponseWriter, minVersion uint32) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusUpgradeRequired)
	_, _ = fmt.Fprintf(w, `{"error":"upgrade_required","min":%d}`+"\n", minVersion)
}

func (d *Deps) internal(w http.ResponseWriter, r *http.Request, what string, err error) {
	if r.Context().Err() == nil {
		d.Log.ErrorContext(r.Context(), "sync http: "+what, "err", err)
	}
	http.Error(w, "internal error", http.StatusInternalServerError)
}

// writeProto answers with a protobuf body, gzip-compressed when the client
// accepts it.
func (d *Deps) writeProto(w http.ResponseWriter, r *http.Request, status int, m proto.Message) {
	b, err := proto.Marshal(m)
	if err != nil {
		d.internal(w, r, "encode", err)
		return
	}
	w.Header().Set("Content-Type", protoType)
	w.Header().Add("Vary", "Accept-Encoding")
	var out io.Writer = w
	var zw *gzip.Writer
	if acceptsGzip(r) {
		w.Header().Set("Content-Encoding", "gzip")
		zw = gzip.NewWriter(w)
		out = zw
	}
	w.WriteHeader(status)
	if _, err := out.Write(b); err != nil {
		return // client went away
	}
	if zw != nil {
		_ = zw.Close()
	}
}

func acceptsGzip(r *http.Request) bool {
	for _, v := range r.Header.Values("Accept-Encoding") {
		for _, part := range strings.Split(v, ",") {
			name, params, _ := strings.Cut(strings.TrimSpace(part), ";")
			if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
				continue
			}
			if q, ok := strings.CutPrefix(strings.ReplaceAll(params, " ", ""), "q="); ok {
				if f, err := strconv.ParseFloat(q, 64); err == nil && f == 0 {
					continue
				}
			}
			return true
		}
	}
	return false
}

func (d *Deps) httpPush(w http.ResponseWriter, r *http.Request) {
	ws, version, ok := d.authorize(w, r)
	if !ok {
		return
	}
	if mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mt != protoType {
		http.Error(w, "content type must be "+protoType, http.StatusUnsupportedMediaType)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, protocol.MaxFrame))
	if err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			http.Error(w, "body too large", http.StatusRequestEntityTooLarge)
			return
		}
		http.Error(w, "read body", http.StatusBadRequest)
		return
	}
	var p pb.Push
	if err := proto.Unmarshal(body, &p); err != nil {
		http.Error(w, "invalid push", http.StatusBadRequest)
		return
	}
	if p.WorkspaceId != "" && p.WorkspaceId != ws.String() {
		http.Error(w, "workspace_id does not match ws", http.StatusBadRequest)
		return
	}
	user, _ := session.UserID(r.Context())
	res, err := d.Engine.Apply(r.Context(), ws, user, p.Mutations)
	switch {
	case errors.Is(err, engine.ErrTooManyMutations):
		http.Error(w, "too many mutations", http.StatusBadRequest)
	case errors.Is(err, engine.ErrWorkspaceNotFound):
		http.Error(w, "workspace not found", http.StatusNotFound)
	case err != nil:
		d.internal(w, r, "apply", err)
	case version < paymentProtocol && paymentRequired(res):
		// As on the WebSocket: an old client must upgrade rather than roll the refusal back.
		upgradeRequired(w, paymentProtocol)
	default:
		d.writeProto(w, r, http.StatusOK, &pb.PushResult{Results: res})
	}
}

func (d *Deps) httpPull(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := d.authorize(w, r)
	if !ok {
		return
	}
	since, err := strconv.ParseUint(r.URL.Query().Get("since"), 10, 64)
	if err != nil {
		http.Error(w, "invalid since", http.StatusBadRequest)
		return
	}
	resp, err := d.Engine.Pull(r.Context(), ws, since, engine.MaxPullPage)
	switch {
	case errors.Is(err, engine.ErrResetRequired):
		d.writeProto(w, r, http.StatusConflict, &pb.ResetRequired{WorkspaceId: ws.String()})
	case errors.Is(err, engine.ErrWorkspaceNotFound):
		http.Error(w, "workspace not found", http.StatusNotFound)
	case err != nil:
		d.internal(w, r, "pull", err)
	default:
		d.writeProto(w, r, http.StatusOK, resp)
	}
}

func (d *Deps) httpBootstrap(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := d.authorize(w, r)
	if !ok {
		return
	}
	snap, err := d.Engine.Bootstrap(r.Context(), ws)
	switch {
	case errors.Is(err, engine.ErrWorkspaceNotFound):
		http.Error(w, "workspace not found", http.StatusNotFound)
	case err != nil:
		d.internal(w, r, "bootstrap", err)
	default:
		d.writeProto(w, r, http.StatusOK, snap)
	}
}

// httpArchive serves one page of the device archive (ADR 0014). It is rate limited per user after
// the membership check; the engine reads in one read-only transaction and never writes.
func (d *Deps) httpArchive(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := d.authorize(w, r)
	if !ok {
		return
	}
	if d.Limits != nil {
		user, _ := session.UserID(r.Context())
		if ok, wait := d.Limits.Allow(ratelimit.Check{Rule: archiveRule, Key: user.String()}); !ok {
			w.Header().Set("Retry-After", strconv.Itoa(max(1, int(math.Ceil(wait.Seconds())))))
			http.Error(w, "too many requests", http.StatusTooManyRequests)
			return
		}
	}
	params := r.URL.Query()
	page, err := d.Engine.Archive(r.Context(), ws, params.Get("kind"), params.Get("cursor"))
	switch {
	case errors.Is(err, engine.ErrUnsupportedKind):
		http.Error(w, "unsupported kind", http.StatusBadRequest)
	case errors.Is(err, engine.ErrBadCursor):
		http.Error(w, "invalid cursor", http.StatusBadRequest)
	case errors.Is(err, engine.ErrWorkspaceNotFound):
		http.Error(w, "workspace not found", http.StatusNotFound)
	case err != nil:
		d.internal(w, r, "archive", err)
	default:
		d.writeProto(w, r, http.StatusOK, page)
	}
}
