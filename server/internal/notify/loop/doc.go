// Package loop is the reminder loop (spec M5c §5.6, K3, A7, A13, A14, A32,
// ADR 0018): it claims due reminder_queue rows into a lease (FOR UPDATE SKIP
// LOCKED, one short transaction), sends each row's push outside any
// transaction through notify/device, then finalizes each row in its own short
// transaction (stores the next fire, or deletes the row) only while its lease
// is still the loop's. It wakes on LISTEN tp_reminders, at the next fire, and
// at least every MaxSleep. Delivery is at least once per browser; a row more
// than an hour late is not sent (O9).
package loop
