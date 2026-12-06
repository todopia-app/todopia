package router

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

func health(d Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()

		status, body := http.StatusOK, map[string]string{"status": "ok"}
		if err := d.DB.Ping(ctx); err != nil {
			d.Log.Warn("health check: database ping failed", "err", err)
			status = http.StatusServiceUnavailable
			body = map[string]string{"status": "degraded", "db": "unreachable"}
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		if err := json.NewEncoder(w).Encode(body); err != nil {
			d.Log.Warn("write health response", "err", err)
		}
	}
}
