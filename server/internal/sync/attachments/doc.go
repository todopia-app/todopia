// Package attachments is the server side of an attachment's end of life (M5d spec §5.6, A7, A10, A37,
// ADR 0022): GC purges the attachments nobody refers to any more (and the uploads that never finished)
// through Engine.ApplySystem, and the Loop drains the blob_deletion outbox, deleting each prefix's
// objects from the store. The two meet in the outbox: a purge, wherever it comes from, enqueues its
// prefix and wakes the loop in its own transaction, so no object is deleted for a purge that rolled
// back and none is forgotten for one that committed.
package attachments
