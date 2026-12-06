# todopia's self-host images (open-source release spec §5), built from this source tree:
#
#   docker build --target todopia     -t todopia     .   # the Go server and worker
#   docker build --target todopia-web -t todopia-web .   # Caddy with the built web app
#
# selfhost/compose.yaml builds both; see selfhost/README.md.

FROM node:24-alpine AS web-build
RUN npm install -g pnpm@11.7.0
WORKDIR /src/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm build && find dist -name '*.map' -delete

FROM golang:1.27-alpine AS go-build
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
ARG VERSION=selfhost
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/server ./cmd/server \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/worker ./cmd/worker

FROM alpine:3.22 AS todopia
RUN apk add --no-cache ca-certificates tzdata \
 && addgroup -S -g 10001 todopia && adduser -S -u 10001 -G todopia -H todopia
COPY --from=go-build /out/server /out/worker /usr/local/bin/
COPY selfhost/bin/ /usr/local/bin/
USER todopia
EXPOSE 8080
ENTRYPOINT ["todopia-run"]
CMD ["server"]

FROM caddy:2-alpine AS todopia-web
COPY --from=web-build /src/web/dist /srv/web
COPY selfhost/Caddyfile /etc/caddy/Caddyfile
