#!/usr/bin/env bash
# Builds the self-host images for linux/amd64 and linux/arm64 and, with --push, pushes them (open-source release spec
# §5.7): ghcr.io/todopia-app/todopia and ghcr.io/todopia-app/todopia-web, each tagged latest and with the commit
# (git's 12-character short hash, also the server's version). Each push is the owner's yes.
#
#   scripts/oss/push-images.sh          # dry run: builds both images for both platforms, pushes nothing
#   scripts/oss/push-images.sh --push   # builds and pushes; run make test-selfhost on the same commit first
#
# A push to ghcr.io needs a clean tree whose commit is on origin/main (an image's source is public) and a docker login
# with a token that may write packages (gh's default token may not):
#   gh auth refresh -h github.com -s write:packages
#   gh auth token | docker login ghcr.io -u "$(gh api user -q .login)" --password-stdin
# A new package on ghcr.io is private: make it public once in the organization's package settings (the script checks
# an anonymous pull after the push and says so). TP_IMAGE_REGISTRY (default ghcr.io/todopia-app) points it elsewhere,
# e.g. a local registry to test the push; the source checks apply to ghcr.io only.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

default_registry=ghcr.io/todopia-app
registry="${TP_IMAGE_REGISTRY:-$default_registry}"
platforms=linux/amd64,linux/arm64
builder=todopia-images
source_url=https://github.com/todopia-app/todopia

push=false
case "${1:-}" in
	"") ;;
	--push) push=true ;;
	*)
		echo "usage: scripts/oss/push-images.sh [--push]" >&2
		exit 2
		;;
esac

commit="$(git rev-parse HEAD)"
version="$(git rev-parse --short=12 HEAD)"

if $push && [ "$registry" = "$default_registry" ]; then
	if [ -n "$(git status --porcelain)" ]; then
		echo "push-images: the tree has uncommitted changes; an image is built from a commit" >&2
		exit 1
	fi
	git fetch --quiet origin main
	if ! git merge-base --is-ancestor HEAD origin/main; then
		echo "push-images: $version is not on origin/main; push the source before its images" >&2
		exit 1
	fi
fi

# A docker-container builder: the default docker driver may not build several platforms or push a manifest list.
if ! docker buildx inspect "$builder" >/dev/null 2>&1; then
	docker buildx create --name "$builder" --driver docker-container --driver-opt network=host >/dev/null
fi

build() { # target image description
	local target="$1" image="$registry/$2" description="$3"
	local output=(--output type=cacheonly)
	if $push; then output=(--push); fi
	# Labels on each platform's image (todopia-web would otherwise show its base image's, Caddy's), and the ones
	# ghcr.io's package page reads on the multi-platform index as annotations.
	local meta=(
		title="$2" description="$description" source="$source_url" url=https://todopia.app
		documentation="$source_url/tree/main/selfhost" vendor=todopia licenses=AGPL-3.0
		revision="$commit" version="$version"
	)
	local flags=() kv
	for kv in "${meta[@]}"; do flags+=(--label "org.opencontainers.image.$kv"); done
	flags+=(
		--annotation "index:org.opencontainers.image.description=$description"
		--annotation "index:org.opencontainers.image.source=$source_url"
		--annotation "index:org.opencontainers.image.licenses=AGPL-3.0"
	)
	printf '\n== %s (%s) %s\n' "$image" "$platforms" "$($push && echo push || echo 'dry run')"
	docker buildx build --builder "$builder" --platform "$platforms" --target "$target" \
		--build-arg VERSION="$version" "${flags[@]}" \
		--tag "$image:latest" --tag "$image:$version" \
		"${output[@]}" .
	if $push; then docker buildx imagetools inspect "$image:$version"; fi
}

build todopia todopia "todopia's server and worker for the self-host (selfhost/compose.yaml)"
build todopia-web todopia-web "todopia's web app behind Caddy for the self-host (selfhost/compose.yaml)"

if ! $push; then
	printf '\npush-images: both images build for %s (%s); nothing pushed\n' "$platforms" "$version"
	exit 0
fi

# ghcr.io answers an anonymous pull only for a public package.
if [ "$registry" = "$default_registry" ]; then
	for name in todopia todopia-web; do
		token="$(curl -fsS "https://ghcr.io/token?scope=repository:todopia-app/$name:pull" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p' || true)"
		if [ -n "$token" ] && curl -fsS -o /dev/null -H "Authorization: Bearer $token" \
			-H 'Accept: application/vnd.oci.image.index.v1+json' "https://ghcr.io/v2/todopia-app/$name/manifests/$version"; then
			echo "push-images: $name is public"
		else
			echo "push-images: $name is not public yet: Package settings → Change visibility → Public" \
				"(https://github.com/orgs/todopia-app/packages/container/package/$name)" >&2
		fi
	done
fi
printf '\npush-images: pushed %s/todopia{,-web}:{latest,%s}\n' "$registry" "$version"
