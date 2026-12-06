// The attachment URLs of the HTTP API (M5d spec §5.8, A15, A16): same origin, the session cookie.

/** The preview (immutable, cached by the browser; 404 while pending; an own-preview original serves itself). */
export function previewUrl(id: string): string {
  return `/api/attachments/${id}/preview`;
}

/** The original: a 302 to a short-lived link; `download` asks for `Content-Disposition: attachment`. */
export function originalUrl(id: string, download = false): string {
  return `/api/attachments/${id}/original${download ? "?download=1" : ""}`;
}
