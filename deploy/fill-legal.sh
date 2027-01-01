#!/usr/bin/env bash
# Fill the operator's details into the built legal pages: deploy/fill-legal.sh <web-dist-dir>
#
# The repository carries {{LEGAL_NAME}}, {{LEGAL_IDNO}} and {{LEGAL_ADDRESS}} in web/{privacy,terms,refund}/index.html
# (the source is public; the operator's details are not written into it). release.sh calls this on the build it is
# about to upload, with the values from the gitignored .env (scripts/deploy.sh passes them as TP_LEGAL_*). It refuses
# to leave a placeholder behind, so a release never ships a page without the seller's details.
set -euo pipefail

dir="${1:?usage: fill-legal.sh <web-dist-dir>}"
: "${TP_LEGAL_NAME:?TP_LEGAL_NAME is not set (LEGAL_NAME in .env)}"
: "${TP_LEGAL_IDNO:?TP_LEGAL_IDNO is not set (LEGAL_IDNO in .env)}"
: "${TP_LEGAL_ADDRESS:?TP_LEGAL_ADDRESS is not set (LEGAL_ADDRESS in .env)}"

# The second site's own pages (chill/, ADR 0111) come with its page; a build without them has nothing to fill there.
for page in privacy terms refund chill/privacy chill/terms chill/refund; do
  file="$dir/$page/index.html"
  case "$page" in chill/*) [ -d "$dir/chill" ] || continue ;; esac
  [ -f "$file" ] || { echo "fill-legal: $file is missing" >&2; exit 1; }
  # perl reads the values from the environment, so no character in them is interpreted by the shell or a regex;
  # they are HTML-escaped because they land in text nodes.
  perl -CSD -pi -e '
    sub esc { my $s = shift; $s =~ s/&/&amp;/g; $s =~ s/</&lt;/g; $s =~ s/>/&gt;/g; $s =~ s/"/&quot;/g; return $s }
    our %v; BEGIN { for my $k (qw(NAME IDNO ADDRESS)) { my $x = $ENV{"TP_LEGAL_$k"}; utf8::decode($x); $v{$k} = $x } }
    s/\{\{LEGAL_(NAME|IDNO|ADDRESS)\}\}/esc($v{$1})/ge;
  ' "$file"
  if grep -q '{{LEGAL_' "$file"; then
    echo "fill-legal: $file still has a placeholder" >&2
    exit 1
  fi
done
