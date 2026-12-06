// Package blob is the attachment object store: an S3-compatible bucket (Cloudflare R2 in production,
// the SeaweedFS stand-in in dev and tests) reached through aws-sdk-go-v2, which nothing else imports.
// It presigns the browser's uploads and downloads and lets the server check, read and delete objects.
package blob
