package funnel

import "context"

// Visitor is the browser behind a request: its address and User-Agent. Umami puts an event that
// carries them into that browser's own session, so its funnel report links the steps one browser
// took (spec §5.2).
type Visitor struct {
	IP, UserAgent string
}

type visitorKey struct{}

// WithVisitor returns ctx carrying v; the API's middleware sets it on every request.
func WithVisitor(ctx context.Context, v Visitor) context.Context {
	return context.WithValue(ctx, visitorKey{}, v)
}

// VisitorFrom is the request's visitor, if ctx carries one.
func VisitorFrom(ctx context.Context) (Visitor, bool) {
	v, ok := ctx.Value(visitorKey{}).(Visitor)
	return v, ok
}
