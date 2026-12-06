package syncer

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"
)

// GoneUnlessThere exposes goneUnlessThere to the integration tests (package syncer_test).
func (s *Syncer) GoneUnlessThere(ctx context.Context, cal pgtype.UUID, err error) error {
	return s.goneUnlessThere(ctx, cal, err)
}
