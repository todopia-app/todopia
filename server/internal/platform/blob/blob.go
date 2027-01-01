package blob

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awshttp "github.com/aws/aws-sdk-go-v2/aws/transport/http"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

// Config is the bucket and the credentials that reach it.
type Config struct {
	Endpoint, Region, Bucket, AccessKeyID, SecretAccessKey string
	// PublicEndpoint, when set, is the origin the browser reaches the bucket on: presigned URLs
	// are signed for it (path-style, <public>/<bucket>/<key>) while every call the server makes
	// itself uses Endpoint. A reverse proxy in front of the bucket must forward the Host header
	// unchanged, since the signature covers it.
	PublicEndpoint string
}

// ErrNotFound means the object (or the bucket) does not exist.
var ErrNotFound = errors.New("blob: not found")

// Presigned is a presigned request: the URL and the headers the client must send with it exactly
// (they are signed).
type Presigned struct {
	URL     string
	Headers map[string]string // only Content-Type
}

// deleteBatch is the most keys one DeleteObjects call takes (the S3 limit).
const deleteBatch = 1000

// Store is a bucket of an S3-compatible service.
type Store struct {
	client  *s3.Client
	presign *s3.PresignClient
	bucket  string
}

// New returns a Store on c's bucket. It uses path-style addressing (endpoint/bucket/key), which both
// R2 and the stand-in accept, and computes request checksums only where S3 requires them, so a
// presigned URL carries no checksum the browser would have to send.
func New(_ context.Context, c Config) (*Store, error) {
	if c.Endpoint == "" || c.Region == "" || c.Bucket == "" || c.AccessKeyID == "" || c.SecretAccessKey == "" {
		return nil, errors.New("blob: endpoint, region, bucket and both keys are required")
	}
	opts := func(endpoint string) s3.Options {
		return s3.Options{
			Region:                     c.Region,
			BaseEndpoint:               aws.String(endpoint),
			UsePathStyle:               true,
			Credentials:                credentials.NewStaticCredentialsProvider(c.AccessKeyID, c.SecretAccessKey, ""),
			RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
			ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
		}
	}
	client := s3.New(opts(c.Endpoint))
	presigner := client
	if c.PublicEndpoint != "" {
		presigner = s3.New(opts(c.PublicEndpoint))
	}
	return &Store{client: client, presign: s3.NewPresignClient(presigner), bucket: c.Bucket}, nil
}

// PresignPut presigns a PUT of key valid for ttl. Content-Type (mime) and Content-Length (size) are
// signed: a body of another length or another type is refused by the store.
func (s *Store) PresignPut(ctx context.Context, key, mime string, size int64, ttl time.Duration) (Presigned, error) {
	req, err := s.presign.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket:        aws.String(s.bucket),
		Key:           aws.String(key),
		ContentType:   aws.String(mime),
		ContentLength: aws.Int64(size),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return Presigned{}, fmt.Errorf("blob: presign put: %w", err)
	}
	return Presigned{URL: req.URL, Headers: map[string]string{"Content-Type": mime}}, nil
}

// PresignGet presigns a GET of key valid for ttl. A non-empty contentType or disposition makes the
// store answer with that Content-Type or Content-Disposition (response-content-* parameters).
func (s *Store) PresignGet(ctx context.Context, key string, ttl time.Duration, contentType, disposition string) (string, error) {
	in := &s3.GetObjectInput{Bucket: aws.String(s.bucket), Key: aws.String(key)}
	if contentType != "" {
		in.ResponseContentType = aws.String(contentType)
	}
	if disposition != "" {
		in.ResponseContentDisposition = aws.String(disposition)
	}
	req, err := s.presign.PresignGetObject(ctx, in, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", fmt.Errorf("blob: presign get: %w", err)
	}
	return req.URL, nil
}

// Put writes body as key with the type mime, replacing what is there.
func (s *Store) Put(ctx context.Context, key, mime string, body []byte) error {
	_, err := s.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:        aws.String(s.bucket),
		Key:           aws.String(key),
		Body:          bytes.NewReader(body),
		ContentType:   aws.String(mime),
		ContentLength: aws.Int64(int64(len(body))),
	})
	if err != nil {
		return wrap("put", err)
	}
	return nil
}

// Head returns the size of key, or ErrNotFound.
func (s *Store) Head(ctx context.Context, key string) (int64, error) {
	out, err := s.client.HeadObject(ctx, &s3.HeadObjectInput{Bucket: aws.String(s.bucket), Key: aws.String(key)})
	if err != nil {
		return 0, wrap("head", err)
	}
	return aws.ToInt64(out.ContentLength), nil
}

// Get returns key's body (the caller closes it) and size, or ErrNotFound.
func (s *Store) Get(ctx context.Context, key string) (io.ReadCloser, int64, error) {
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(s.bucket), Key: aws.String(key)})
	if err != nil {
		return nil, 0, wrap("get", err)
	}
	return out.Body, aws.ToInt64(out.ContentLength), nil
}

// DeletePrefix deletes every object whose key starts with prefix, deleteBatch keys a call, and
// returns how many it deleted. A prefix with no objects deletes nothing.
func (s *Store) DeletePrefix(ctx context.Context, prefix string) (int, error) {
	if prefix == "" {
		return 0, errors.New("blob: delete prefix: empty prefix")
	}
	deleted := 0
	pages := s3.NewListObjectsV2Paginator(s.client, &s3.ListObjectsV2Input{
		Bucket:  aws.String(s.bucket),
		Prefix:  aws.String(prefix),
		MaxKeys: aws.Int32(deleteBatch),
	})
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return deleted, wrap("list", err)
		}
		if len(page.Contents) == 0 {
			continue
		}
		ids := make([]types.ObjectIdentifier, len(page.Contents))
		for i, o := range page.Contents {
			ids[i] = types.ObjectIdentifier{Key: o.Key}
		}
		out, err := s.client.DeleteObjects(ctx, &s3.DeleteObjectsInput{
			Bucket: aws.String(s.bucket),
			Delete: &types.Delete{Objects: ids, Quiet: aws.Bool(true)},
		})
		if err != nil {
			return deleted, wrap("delete", err)
		}
		deleted += len(ids) - len(out.Errors)
		if len(out.Errors) > 0 {
			e := out.Errors[0]
			return deleted, fmt.Errorf("blob: delete %s: %s %s (and %d more)", aws.ToString(e.Key), aws.ToString(e.Code), aws.ToString(e.Message), len(out.Errors)-1)
		}
	}
	return deleted, nil
}

// EnsureBucket creates the bucket when it does not exist (the dev stand-in; production buckets are
// created by hand).
func (s *Store) EnsureBucket(ctx context.Context) error {
	_, err := s.client.HeadBucket(ctx, &s3.HeadBucketInput{Bucket: aws.String(s.bucket)})
	if err == nil {
		return nil
	}
	if err = wrap("head bucket", err); !errors.Is(err, ErrNotFound) {
		return err
	}
	if _, err := s.client.CreateBucket(ctx, &s3.CreateBucketInput{Bucket: aws.String(s.bucket)}); err != nil {
		var owned *types.BucketAlreadyOwnedByYou
		if errors.As(err, &owned) {
			return nil
		}
		return wrap("create bucket", err)
	}
	return nil
}

// PutCORS replaces the bucket's CORS configuration with one rule: origins may PUT, GET and HEAD with
// a Content-Type header, preflights cached for an hour.
func (s *Store) PutCORS(ctx context.Context, origins []string) error {
	_, err := s.client.PutBucketCors(ctx, &s3.PutBucketCorsInput{
		Bucket: aws.String(s.bucket),
		CORSConfiguration: &types.CORSConfiguration{CORSRules: []types.CORSRule{{
			AllowedOrigins: origins,
			AllowedMethods: []string{http.MethodPut, http.MethodGet, http.MethodHead},
			AllowedHeaders: []string{"Content-Type"},
			MaxAgeSeconds:  aws.Int32(3600),
		}}},
	})
	if err != nil {
		return wrap("put cors", err)
	}
	return nil
}

// wrap names the operation and turns a 404 answer into ErrNotFound.
func wrap(op string, err error) error {
	var re *awshttp.ResponseError
	if errors.As(err, &re) && re.HTTPStatusCode() == http.StatusNotFound {
		return fmt.Errorf("blob: %s: %w", op, ErrNotFound)
	}
	return fmt.Errorf("blob: %s: %w", op, err)
}
