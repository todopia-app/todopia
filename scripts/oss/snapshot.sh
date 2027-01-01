#!/usr/bin/env bash
# Build the public repository's tree from a commit of this repository and check it (open-source release spec §2):
#
#   scripts/oss/snapshot.sh <out-dir> [--ref main] [--patterns <private-pattern-file>] [--env-values <.env>]
#
# 1. `git archive <ref>` into <out-dir> (it must not exist), minus the private paths of spec §2.2 (EXCLUDE below).
# 2. Refuses files that must never be public (secrets, signing material, big files).
# 3. Checks: gitleaks over the tree; the private pattern file (the owner's personal data, kept outside the repository);
#    every non-empty value of the given .env as a literal (keys and account ids, never printed); generic patterns (IPv4
#    outside documentation and private ranges, e-mail addresses outside example domains and the project's own).
# 4. Writes <out-dir>.report.md (beside the tree, never inside it) with every hit as file:line and the check's name,
#    and exits 1 when there is any. The value that matched is printed only for the generic checks.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
out="" ref=main patterns="" envfile=""
while [ $# -gt 0 ]; do
	case "$1" in
		--ref) ref="$2"; shift 2 ;;
		--patterns) patterns="$2"; shift 2 ;;
		--env-values) envfile="$2"; shift 2 ;;
		-*) echo "snapshot: unknown flag $1" >&2; exit 2 ;;
		*) out="$1"; shift ;;
	esac
done
[ -n "$out" ] || { echo "usage: snapshot.sh <out-dir> [--ref main] [--patterns file] [--env-values .env]" >&2; exit 2; }
[ ! -e "$out" ] || { echo "snapshot: $out exists" >&2; exit 2; }
report="${out%/}.report.md"

# The private paths (spec §2.2): they move to the private repository.
EXCLUDE=(
	docs/plans
	docs/HANDOFF.md
	docs/specs/2026-12-01-launch-plan-design.md
	docs/specs/2026-12-04-growth-strategy-design.md
	docs/growth
	docs/android/release-checklist.md
	docs/android/play-listing.md
	docs/android/data-safety.md
	.claude
	scripts/check-daily.sh
	scripts/check-daily-known.txt
	scripts/daily-fix.sh
	scripts/rename-to-todopia.sh
	scripts/rename-folders-to-todopia.sh
)

mkdir -p "$out"
git -C "$root" archive "$ref" | tar -x -C "$out"
for p in "${EXCLUDE[@]}"; do rm -rf "${out:?}/$p"; done

hits=0
{
	echo "# Snapshot report"
	echo
	echo "- ref: \`$ref\` ($(git -C "$root" rev-parse --short=12 "$ref"))"
	echo "- files: $(find "$out" -type f | wc -l | tr -d ' ')"
	echo "- excluded: ${EXCLUDE[*]}"
	echo
} >"$report"
section() { printf '\n## %s\n\n' "$1" >>"$report"; }
hit() { echo "- $1" >>"$report"; hits=$((hits + 1)); }

section "Forbidden files"
while IFS= read -r f; do hit "forbidden file: ${f#"$out"/}"; done < <(
	find "$out" -type f \( -name '.env' -o -name '.env.*' ! -name '.env.example' -o -name '*.local' \
		-o -name 'keystore.properties' -o -name '*.jks' -o -name '*.keystore' -o -name '*.p8' -o -name '*.p12' \
		-o -name '*.mobileprovision' -o -name 'local.properties' -o -name 'Local.xcconfig' -o -size +10M \)
)

section "gitleaks"
if command -v gitleaks >/dev/null; then
	leaks="$(mktemp -d)/leaks.csv"
	if ! gitleaks dir "$out" --config "$root/.gitleaks.toml" --no-banner --redact --report-format csv --report-path "$leaks" >/dev/null 2>&1; then
		# Exit 1 means leaks or an error (a bad config, another version): no report file is the error, a hit too.
		if [ ! -s "$leaks" ]; then
			hit "gitleaks failed without a report: the check did not run"
		else
			# Columns by the header's names (RuleID,Commit,File,…,StartLine,…); quoted cells may hold commas.
			while IFS=$'\t' read -r rule file line; do
				hit "gitleaks $rule: ${file#"$out"/}:$line"
			done < <(python3 -c 'import csv, sys
for r in csv.DictReader(open(sys.argv[1], newline="")):
    print(r.get("RuleID", "?"), r.get("File", "?"), r.get("StartLine", "?"), sep="\t")' "$leaks")
		fi
	fi
	rm -rf "$(dirname "$leaks")"
else
	hit "gitleaks is not installed: the check did not run"
fi

# Text files only (grep -I), the tree's own paths in the output.
scan() { (cd "$out" && grep -rnIE "$@" . 2>/dev/null) || true; }

section "Private patterns"
if [ -n "$patterns" ]; then
	n=0
	while IFS= read -r pat; do
		n=$((n + 1))
		case "$pat" in '' | '#'*) continue ;; esac
		# grep exits 2 on an invalid pattern; scan() would read that as "no match" and check nothing.
		rc=0
		grep -qiE -- "$pat" </dev/null 2>/dev/null || rc=$?
		[ "$rc" -le 1 ] || { hit "private pattern #$n is not a valid extended regex: nothing was checked with it"; continue; }
		while IFS= read -r line; do hit "private pattern #$n: ${line%%:*}:$(echo "$line" | cut -d: -f2)"; done < <(scan -i -- "$pat")
	done <"$patterns"
else
	hit "no --patterns file: the owner's personal data was not checked"
fi

section ".env values"
# Each KEY=value of the file (quotes stripped, values shorter than 8 characters skipped: ports, flags) is searched as a
# literal; a hit names the key, never the value.
if [ -n "$envfile" ]; then
	while IFS= read -r kv; do
		key="${kv%%=*}" value="${kv#*=}"
		# public by nature: an AWS region, the product's own contact and URLs, and the Google OAuth client id (it is in
		# every sign-in's address, and /help/google-workspace prints it for a Workspace admin; its secret stays checked)
		case "$key" in TP_SES_REGION | TP_VAPID_SUBJECT | TP_MAIL_FROM | TP_PUBLIC_ORIGIN | TP_NATIVE_REDIRECT_URI | TP_GOOGLE_CLIENT_ID) continue ;; esac
		value="$(printf '%s' "$value" | sed -E 's/^"(.*)"$/\1/; s/^'"'"'(.*)'"'"'$/\1/')"
		[ "${#value}" -ge 8 ] || continue
		while IFS= read -r line; do hit ".env value of $key: ${line%%:*}:$(echo "$line" | cut -d: -f2)"; done < <(
			cd "$out" && grep -rnIF -- "$value" . 2>/dev/null || true
		)
	done < <(grep -E '^[A-Za-z_][A-Za-z0-9_]*=.' "$envfile")
else
	hit "no --env-values file: keys and account ids were not checked"
fi

section "Legal pages"
# The operator's details are filled at release (deploy/fill-legal.sh); the public pages carry only the placeholders.
for page in privacy terms refund; do
	f="$out/web/$page/index.html"
	[ -f "$f" ] || continue
	for k in NAME IDNO ADDRESS; do
		grep -q "{{LEGAL_$k}}" "$f" || hit "legal page web/$page/index.html has no {{LEGAL_$k}} placeholder (a real value?)"
	done
done

section "Generic: IPv4 addresses"
# Allowed: documentation (192.0.2/24, 198.51.100/24, 203.0.113/24), private, loopback, link-local, unspecified,
# carrier-grade NAT (100.64/10) and benchmarking (198.18/15) — reserved, never a host's address on the internet —,
# the public resolvers tests use, network addresses (x.0.0.0, also a browser version in a User-Agent such as
# Chrome/140.0.0.0), a section number (§4.1.2.1), an inline SVG's path data (` d="…"`, as the .svg files are), and
# version-like quads in lock files and changelogs (excluded by path).
while IFS= read -r line; do
	text="$(echo "$line" | sed -E 's/ d="[^"]*"//g')"
	ip="$(echo "$text" | grep -oE '(^|[^0-9.])([0-9]{1,3}\.){3}[0-9]{1,3}([^0-9.]|$)' | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}' | head -1 || true)"
	[ -n "$ip" ] || continue # only path data or a section number held it
	case "$text" in *"§$ip"*) continue ;; esac
	case "$ip" in
		192.0.2.* | 198.51.100.* | 203.0.113.* | 10.* | 127.* | 0.0.0.0 | *.0.0.0 | 169.254.* | 192.168.* | 255.255.* | 1.1.1.1 | 8.8.8.8 | 8.8.4.4 | 1.0.0.1 | 1.2.3.4) continue ;;
		172.1[6-9].* | 172.2[0-9].* | 172.3[01].*) continue ;;
		100.6[4-9].* | 100.[7-9][0-9].* | 100.1[01][0-9].* | 100.12[0-7].* | 198.1[89].*) continue ;;
	esac
	hit "ipv4 $ip: ${line%%:*}:$(echo "$line" | cut -d: -f2)"
done < <(scan --exclude='*.lock' --exclude='pnpm-lock.yaml' --exclude='go.sum' --exclude='Package.resolved' --exclude='*.svg' \
	-- '(^|[^0-9.])([0-9]{1,3}\.){3}[0-9]{1,3}([^0-9.]|$)')

section "Generic: e-mail addresses"
while IFS= read -r line; do
	addr="$(echo "$line" | grep -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' | head -1)"
	domain="${addr#*@}"
	case "$addr" in this@*) continue ;; esac # Kotlin's labelled this (this@Engine.hasPending)
	case "$(echo "$domain" | tr '[:upper:]' '[:lower:]')" in
		example.com | example.org | example.net | *.example | *.example.com | *.test | *.invalid | localhost | *.localhost | \
			anthropic.com | users.noreply.github.com) continue ;;
		# test fixtures: one-letter domains, a provider's own hosts in URL-credential tests, Google's calendar ids
		x.com | x.io | b.co | c.co | d.co | y.co | ex-ample.org | company.com | *.calendar.google.com | fcm.googleapis.com | api.unsplash.com | images.unsplash.com | api.met.no) continue ;;
		# not addresses: file names such as AppIcon-60@2x.png
		*.png | *.jpg | *.webp | *.svg | *.pdf) continue ;;
		todopia.app) case "$addr" in hello@todopia.app | noreply@todopia.app | todopia@todopia.app | user@todopia.app | demo@todopia.app) continue ;; esac ;;
		chillplanner.com) case "$addr" in support@chillplanner.com | hi@chillplanner.com) continue ;; esac ;; # the project's second site; hi@ is the tests'
		gmail.com) [ "$addr" = me@gmail.com ] && continue ;; # the calendar spec's example of a personal account
	esac
	hit "e-mail $addr: ${line%%:*}:$(echo "$line" | cut -d: -f2)"
done < <(scan --exclude='pnpm-lock.yaml' --exclude='go.sum' --exclude='*.lock' -- '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}')

section "Result"
if [ "$hits" = 0 ]; then
	echo "clean: no hit" >>"$report"
	echo "snapshot: clean ($out, report $report)"
else
	echo "$hits hit(s): resolve each in the source (main) and rebuild the snapshot" >>"$report"
	echo "snapshot: $hits hit(s), see $report" >&2
	exit 1
fi
