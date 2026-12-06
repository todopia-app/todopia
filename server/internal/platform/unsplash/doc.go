// Package unsplash is the server's client of the Unsplash API for task covers (spec task cover
// §7.3, A19-A23, B6-B7): photo search, the download trigger, and the check that a download
// location points at the configured API. The access key never leaves this client: it is sent
// only in the Authorization header to the configured API origin and never appears in an error.
package unsplash
