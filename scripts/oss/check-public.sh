#!/usr/bin/env bash
# The maintainer's guard before a push to the public repository (open-source release spec §7): builds the snapshot of
# HEAD in a temporary directory with scripts/oss/snapshot.sh and its checks (gitleaks, the private pattern file, the
# .env values, the generic IPv4 / e-mail patterns), then removes it. lefthook runs it on pre-push.
#
#   TP_PUBLIC_PATTERNS=<private pattern file> [TP_PUBLIC_ENV=<.env>] scripts/oss/check-public.sh
#
# or, so every push from the maintainer's checkout is guarded (agents' pushes included), once per clone:
#   git config tp.publicPatterns <private pattern file>; git config tp.publicEnv <.env>
#
# The pattern file lives in the private repository and never here. Without either (a contributor's clone) the check
# is skipped: it guards the maintainer's personal data, which a contributor's push cannot carry.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TP_PUBLIC_PATTERNS="${TP_PUBLIC_PATTERNS:-$(git -C "$root" config --get tp.publicPatterns || true)}"
TP_PUBLIC_ENV="${TP_PUBLIC_ENV:-$(git -C "$root" config --get tp.publicEnv || true)}"
TP_PUBLIC_PATTERNS="${TP_PUBLIC_PATTERNS/#\~/$HOME}" TP_PUBLIC_ENV="${TP_PUBLIC_ENV/#\~/$HOME}"
if [ -z "${TP_PUBLIC_PATTERNS:-}" ]; then
	echo "check-public: no TP_PUBLIC_PATTERNS / tp.publicPatterns, skipped (the maintainer's check)"
	exit 0
fi
[ -r "$TP_PUBLIC_PATTERNS" ] || { echo "check-public: cannot read $TP_PUBLIC_PATTERNS" >&2; exit 2; }
envfile="${TP_PUBLIC_ENV:-$root/.env}"
[ -r "$envfile" ] || { echo "check-public: no .env at $envfile (set TP_PUBLIC_ENV)" >&2; exit 2; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if "$root/scripts/oss/snapshot.sh" "$tmp/tree" --ref HEAD --patterns "$TP_PUBLIC_PATTERNS" --env-values "$envfile"; then
	exit 0
fi
cat "$tmp/tree.report.md" >&2
exit 1
