// Package push is the Web Push transport (RFC 8030, message encryption RFC 8291, VAPID RFC 8292).
// WebPush sends through github.com/SherClockHolmes/webpush-go, which nothing else imports; Capture
// writes each send as a JSON line instead (dev and e2e only). Both are a Sender.
package push
