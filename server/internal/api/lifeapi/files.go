package lifeapi

import (
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/sync/lifephotos"
)

// The file of a person's own book (ADR 0114). It goes between the device and the store by presigned addresses; the server
// never reads it.

// fileTTL is how long an address is good: an upload of 200 MB over a slow line has to begin within it, not to end.
const fileTTL = time.Hour

type fileUploadReq struct {
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

type fileUploadResp struct {
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
}

// fileUpload reserves the room of the file id and answers the address its bytes are put to, signed for this size and type. Asked
// again it answers a new address: an upload that broke off is begun anew.
func (a *api) fileUpload(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	var req fileUploadReq
	if !decode(w, r, &req) {
		return
	}
	switch {
	case !lifephotos.IsBook(req.Mime) || req.Size < 1:
		writeError(w, http.StatusBadRequest, "invalid")
		return
	case req.Size > lifephotos.MaxBook:
		writeError(w, http.StatusRequestEntityTooLarge, "too_large")
		return
	}
	ws, ok := a.writable(w, r, user)
	if !ok {
		return
	}
	switch err := a.d.Photos.Reserve(r.Context(), user, lifephotos.Photo{ID: id, WorkspaceID: ws, Mime: req.Mime, Size: req.Size}); {
	case errors.Is(err, lifephotos.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
		return
	case errors.Is(err, lifephotos.ErrQuota):
		writeError(w, http.StatusConflict, "quota_exceeded")
		return
	case err != nil:
		a.fail(w, r, "reserve file", err)
		return
	}
	p, err := a.d.Store.PresignPut(r.Context(), lifephotos.Key(ws, id), req.Mime, req.Size, fileTTL)
	if err != nil {
		a.fail(w, r, "presign file", err)
		return
	}
	writeJSON(w, http.StatusOK, fileUploadResp{URL: p.URL, Headers: p.Headers})
}

// fileAddress answers where a book's file is read from. 404 also while its upload has not ended: the record can be here
// before the other device has sent the bytes. Whatever they are, the store hands them out as a download of no type.
func (a *api) fileAddress(w http.ResponseWriter, r *http.Request) {
	user, _ := session.UserID(r.Context())
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found")
		return
	}
	f, err := a.d.Photos.Find(r.Context(), user, id)
	switch {
	case errors.Is(err, lifephotos.ErrNotFound), err == nil && !lifephotos.IsBook(f.Mime):
		writeError(w, http.StatusNotFound, "not_found")
		return
	case err != nil:
		a.fail(w, r, "find file", err)
		return
	}
	key := lifephotos.Key(f.WorkspaceID, f.ID)
	switch _, err := a.d.Store.Head(r.Context(), key); {
	case errors.Is(err, blob.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
		return
	case err != nil:
		a.fail(w, r, "head file", err)
		return
	}
	u, err := a.d.Store.PresignGet(r.Context(), key, fileTTL, "application/octet-stream", "attachment")
	if err != nil {
		a.fail(w, r, "presign file get", err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		URL string `json:"url"`
	}{u})
}
