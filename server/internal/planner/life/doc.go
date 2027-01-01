// Package life reads what the life pages' records mean (ADR 0101): a habit's progress today, what is on an account, what a
// month cost. It is a port of web/src/lib/life/domain and records/records.ts for what the assistants' tools touch, held to
// it by the cases of proto/testdata/life. Everything is read defensively: the server never checks what a record says when
// it stores one (ADR 0096 §2). Pure: no clock, no database.
package life
