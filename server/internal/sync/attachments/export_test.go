package attachments

var (
	// SweepBatch is Sweep with a chosen batch size (the tests use a small one).
	SweepBatch = sweep
	// GCWith is GC with a chosen page size and a hook between each select and its purges.
	GCWith = gc
)
