#!/usr/bin/env bash
# Creates the first administrator of a new academy: the terms, then a link to
# sign in with Google. If the VeoLMS sign-in service can't be reached, or an
# email was given with --admin-email, it uses an email code instead.
#
#   ./admin.sh                 # asks, in this terminal
#   ./admin.sh --accept-terms --admin-name "Ada" --admin-email ada@example.com
#
# Run by the installer after video storage; run it yourself to retry.
# shellcheck disable=SC2034  # shellcheck loses track of the option variables read in the terms and sign-in steps below
set -euo pipefail
cd "$(dirname "$0")"

bold=$'\e[1m'; dim=$'\e[2m'; green=$'\e[32m'; yellow=$'\e[33m'; reset=$'\e[0m'
ok() { printf '    %s✓%s %s\n' "$green" "$reset" "$1"; }
warn() { printf '    %s!%s %s\n' "$yellow" "$reset" "$1"; }

YES=""; ACCEPT=""; ADMIN_NAME=""; ADMIN_EMAIL=""; ADMIN_PHONE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) YES=1; shift ;;
    --accept-terms) ACCEPT=1; shift ;;
    --admin-name) ADMIN_NAME="$2"; shift 2 ;;
    --admin-email) ADMIN_EMAIL="$2"; shift 2 ;;
    --admin-phone) ADMIN_PHONE="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

[ -f .env ] || { echo "No .env here. Run ./install.sh first." >&2; exit 1; }
env_value() { { grep -E "^$1=" .env || true; } | tail -1 | cut -d= -f2- | sed 's/^"//; s/"$//'; }
dc() { docker compose --env-file .env "$@"; }

DOMAIN="$(env_value VEOLMS_DOMAIN)"
SETUP_TOKEN="$(env_value SETUP_TOKEN)"
ID_URL="$(env_value VEOLMS_ID_URL)"; ID_URL="${ID_URL:-https://id.veolms.org}"
HTTPS_PORT="$(env_value HTTPS_PORT)"
port_suffix=""; [ -n "$HTTPS_PORT" ] && [ "$HTTPS_PORT" != "443" ] && port_suffix=":$HTTPS_PORT"
SITE="https://$DOMAIN$port_suffix"

# Setup answers 403 once the first administrator exists.
setup_status() {
  dc exec -T api node -e "fetch('http://127.0.0.1:4000/v1/auth/verify-token',{method:'POST',headers:{'content-type':'application/json'},body:'{\"token\":\"x\"}'}).then(r=>console.log(r.status)).catch(()=>console.log(0))" 2>/dev/null || true
}

if [ "$(setup_status)" = "403" ]; then
  printf '\n  Your academy already has an administrator. Sign in at:\n\n    %s%s%s\n\n' "$bold" "$SITE" "$reset"
  exit 0
fi

link_fallback() {
  printf '\n  Open this link to create your admin account (it works once):\n\n'
  printf '    %s%s/setup#key=%s%s\n\n' "$bold" "$SITE" "$SETUP_TOKEN" "$reset"
  printf '  %sThe key after # stays in your browser; it is never sent to the server.%s\n' "$dim" "$reset"
}

# 1. Terms --------------------------------------------------------------------
if ! grep -q '^VEOLMS_TERMS_ACCEPTED=' .env; then
  if [ -z "$ACCEPT" ]; then
    if [ -n "$YES" ] || [ ! -t 0 ]; then
      printf '\n  Using VeoLMS means you agree to the Terms of Service (https://veolms.org/terms)\n  and the Privacy Policy (https://veolms.org/privacy).\n'
      printf '  Add --accept-terms to create the admin account without questions.\n'
      link_fallback
      exit 0
    fi
    printf '\n%s  Create your admin account%s\n\n' "$bold" "$reset"
    printf '    Terms of Service   https://veolms.org/terms\n    Privacy Policy     https://veolms.org/privacy\n\n'
    printf '    [ ] I have read and agree to the Terms of Service and Privacy Policy.\n'
    printf '    Type y to agree and continue (anything else stops here): '
    read -r answer || answer=""
    case "$answer" in
      y|Y|yes|YES) ;;
      *) printf '\n  Stopped. Run %s./admin.sh%s when you are ready.\n\n' "$bold" "$reset"; exit 1 ;;
    esac
  fi
  printf 'VEOLMS_TERMS_ACCEPTED=%s\n' "$(date -u +%Y-%m-%d)" >> .env
fi

# 2. Sign in with Google (through VeoLMS) ----------------------------------
use_google=1
[ -n "$ADMIN_EMAIL" ] && use_google=""
if [ -n "$use_google" ]; then
  curl -fsS --max-time 5 "$ID_URL/v1/self-host/status" >/dev/null 2>&1 || use_google=""
  [ -n "$use_google" ] || printf '\n  %sThe VeoLMS sign-in service is not reachable from this server, so we use another way to create your account.%s\n' "$dim" "$reset"
fi

if [ -n "$use_google" ]; then
  link="$(dc exec -T -e T="$SETUP_TOKEN" api node -e "fetch('http://127.0.0.1:4000/v1/auth/setup/google/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:process.env.T})}).then(async r=>{const j=await r.json().catch(()=>({}));console.log(r.ok?j.data.url:'')}).catch(()=>console.log(''))" 2>/dev/null || true)"
  if [ -n "$link" ]; then
    printf '\n  Open this link in your browser and sign in with your Google account.\n  That account becomes the owner of this academy.\n\n    %s%s%s\n\n' "$bold" "$link" "$reset"
    printf '  Waiting for you to sign in (up to 10 minutes). Press Ctrl+C to stop.\n    '
    deadline=$((SECONDS + 600))
    while [ "$(setup_status)" != "403" ]; do
      [ $SECONDS -gt $deadline ] && { printf '\n\n  Timed out. Run %s./admin.sh%s for a new link.\n\n' "$bold" "$reset"; exit 1; }
      printf '.'; sleep 3
    done
    printf '\n'
    ok "Admin account created. You are signed in at $SITE"
    exit 0
  fi
  warn "Could not make a Google link here. Using an email code instead."
fi

# 3. Email code: the fallback -------------------------------------------------
if [ -z "$ADMIN_EMAIL" ]; then
  if [ -n "$YES" ] || [ ! -t 0 ]; then link_fallback; exit 0; fi
  printf '\n  Your name\n    > '; read -r ADMIN_NAME
  printf '  Your email (sign-in codes are sent here)\n    > '; read -r ADMIN_EMAIL
  printf '  Mobile number with country code, optional (press Enter to skip)\n    > '; read -r ADMIN_PHONE
fi
if [ -z "$ADMIN_NAME" ] || [ -z "$ADMIN_EMAIL" ]; then link_fallback; exit 0; fi

result="$(dc exec -T \
  -e ADMIN_NAME="$ADMIN_NAME" -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PHONE="$ADMIN_PHONE" \
  api node --input-type=module - < create-admin.mjs 2>&1 || true)"
if [ "$(printf '%s' "$result" | tail -1)" != "OK" ]; then
  warn "Could not create the admin account here: $(printf '%s' "$result" | tail -1)"
  link_fallback
  exit 0
fi
ok "Admin account created for $ADMIN_EMAIL"
# The first code is made when the owner asks for it on the sign-in page, so it
# is fresh then (it lasts 10 minutes). The installer shows it at the end.
umask 077
printf '%s\n' "$ADMIN_EMAIL" > .first-login
printf '\n  Sign in at %s%s%s with %s. Your first sign-in code is shown at the end of setup.\n' "$bold" "$SITE" "$reset" "$ADMIN_EMAIL"
printf '  Or any time: %s./veolms login %s%s\n' "$bold" "$ADMIN_EMAIL" "$reset"
