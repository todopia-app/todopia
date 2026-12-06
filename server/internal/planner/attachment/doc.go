// Package attachment holds the attachment entity (M5d spec §4, §5.2, ADR 0022): a file, picture or
// voice note added to a task and referenced from descriptions as `att:<uuid>`. A client only
// creates one; every later change is the server's (Facts.System). The package also holds the pure
// helpers around it: the reference scan (Refs, shared corpus proto/testdata/attachments/refs.json),
// the object keys, the Content-Disposition of a download and the mime checks.
package attachment
