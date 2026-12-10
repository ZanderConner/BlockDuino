#!/usr/bin/env bash
# One-time setup: publish this repo's GitHub Pages site at https://blockduino.app.
# Safe to re-run. Needs `gh auth login` first (and DNS set up in Cloudflare;
# see docs/adr/0009-custom-domain.md).
#
#   scripts/setup-pages-domain.sh          # configure Pages + check DNS
#   scripts/setup-pages-domain.sh https    # later: turn on "Enforce HTTPS"
set -euo pipefail

REPO="${REPO:-ZanderConner/BlockDuino}"
DOMAIN="${DOMAIN:-blockduino.app}"
GH="${GH:-$(command -v gh || echo "$HOME/.local/bin/gh")}"
PAGES_A="185.199.108.153 185.199.109.153 185.199.110.153 185.199.111.153"

"$GH" auth status >/dev/null 2>&1 || { echo "Log in first: $GH auth login"; exit 1; }

if [ "${1:-}" = "https" ]; then
  "$GH" api -X PUT "repos/$REPO/pages" -F https_enforced=true \
    && echo "HTTPS enforced for https://$DOMAIN" \
    || echo "Not yet: GitHub has not issued the certificate. Try again in a few minutes."
  exit 0
fi

# 1. Pages built by GitHub Actions (.github/workflows/deploy.yml).
if "$GH" api "repos/$REPO/pages" >/dev/null 2>&1; then
  "$GH" api -X PUT "repos/$REPO/pages" -f build_type=workflow >/dev/null
else
  "$GH" api -X POST "repos/$REPO/pages" -f build_type=workflow >/dev/null
fi
echo "Pages source: GitHub Actions"

# 2. The custom domain. (With an Actions workflow GitHub ignores a CNAME file;
#    the domain lives in the repo's Pages settings.)
"$GH" api -X PUT "repos/$REPO/pages" -f cname="$DOMAIN" >/dev/null
echo "Custom domain: $DOMAIN"

# 3. Check DNS (Cloudflare records must be "DNS only", the grey cloud).
if command -v dig >/dev/null; then
  got="$(dig +short A "$DOMAIN" @1.1.1.1 | sort | tr '\n' ' ' | sed 's/ $//')"
  want="$(echo $PAGES_A | tr ' ' '\n' | sort | tr '\n' ' ' | sed 's/ $//')"
  if [ "$got" = "$want" ]; then
    echo "DNS OK: $DOMAIN points at GitHub Pages"
  else
    echo "DNS not ready. $DOMAIN A records are: ${got:-none}"
    echo "  Expected: $want (proxy off / grey cloud in Cloudflare)"
  fi
fi

"$GH" api "repos/$REPO/pages" --jq '"Status: \(.status // "pending")  URL: \(.html_url)  HTTPS enforced: \(.https_enforced)"'
echo
echo "Next: push to main to deploy. When GitHub shows the certificate is ready,"
echo "run: $0 https"
