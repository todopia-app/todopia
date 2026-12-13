package mcpapi

import "net/http"

// anyOrigin lets any web page read the answer (Access-Control-Allow-Origin: *, never with credentials): a
// browser-based assistant reads the discovery documents, registers and redeems its codes from its own origin. These
// routes read no cookie, so nothing of the person's is exposed.
func anyOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		next.ServeHTTP(w, r)
	})
}

// preflight answers a CORS preflight of a route answering methods: any origin, the headers an assistant sends
// (MCP-Protocol-Version on discovery), cached for a day.
func preflight(methods string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Allow-Methods", methods)
		h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version")
		h.Set("Access-Control-Max-Age", "86400")
		w.WriteHeader(http.StatusNoContent)
	})
}
