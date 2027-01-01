package entity

import (
	"fmt"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Registry resolves an entity kind to its codec.
type Registry struct{ byKind map[pb.EntityKind]Entity }

// NewRegistry builds a registry; two codecs of one kind are a wiring bug and panic.
func NewRegistry(es ...Entity) *Registry {
	r := &Registry{byKind: make(map[pb.EntityKind]Entity, len(es))}
	for _, e := range es {
		if _, dup := r.byKind[e.Kind()]; dup {
			panic(fmt.Sprintf("entity: duplicate codec for %s", e.Kind()))
		}
		r.byKind[e.Kind()] = e
	}
	return r
}

// Get returns the codec for kind.
func (r *Registry) Get(k pb.EntityKind) (Entity, bool) {
	e, ok := r.byKind[k]
	return e, ok
}

// Options configure the codecs of Default.
type Options struct {
	// StorageQuotaDefault is each user's attachment quota in bytes when app_user.storage_quota_bytes
	// is NULL and their plan is the trial or they have no entitlement row (config
	// TP_STORAGE_QUOTA_BYTES, M5d A6, billing spec §5.3). Zero refuses their attachments.
	StorageQuotaDefault int64
	// StorageQuotaPaid is the quota of a user with a paid plan (Pro, Lifetime, Unlimited) and no
	// override (config TP_STORAGE_QUOTA_PAID_BYTES, billing spec §5.3). Zero refuses their attachments.
	StorageQuotaPaid int64
}

// Default is the registry with every shipped entity kind (list, task, tag, task_tag, user_settings,
// attachment, the external calendar kinds of ADR 0045, the entitlement of ADR 0064, the goal and its check-in of
// ADR 0069 and the life pages' record of ADR 0096).
func Default(o Options) *Registry {
	return NewRegistry(ListCodec{}, TaskCodec{}, TagCodec{}, TaskTagCodec{}, UserSettingsCodec{}, GoalCodec{}, GoalCheckinCodec{}, LifeRecordCodec{},
		AttachmentCodec{DefaultQuota: o.StorageQuotaDefault, PaidQuota: o.StorageQuotaPaid},
		CalendarAccountCodec{}, ExternalCalendarCodec{}, ExternalEventCodec{}, EntitlementCodec{})
}
