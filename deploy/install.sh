#!/usr/bin/env bash
# VeoLMS installer. Run it from the deploy folder:
#
#   ./install.sh                         # asks for your domain
#   ./install.sh --domain learn.example.com --name "Acme Academy" --yes
#   ./install.sh --image ghcr.io/veolms/veolms:latest   # use a ready-made image
#
# The one-command install (get.sh) downloads this folder and runs it with
# --image, so nothing is built on the server.
#
# Safe to run again: it never replaces the secrets or data it made before.
set -euo pipefail
cd "$(dirname "$0")"

bold=$'\e[1m'; dim=$'\e[2m'; green=$'\e[32m'; red=$'\e[31m'; yellow=$'\e[33m'; reset=$'\e[0m'
step() { printf '\n%s==>%s %s%s%s\n' "$green" "$reset" "$bold" "$1" "$reset"; }
ok() { printf '    %s✓%s %s\n' "$green" "$reset" "$1"; }
warn() { printf '    %s!%s %s\n' "$yellow" "$reset" "$1"; }
fail() { printf '\n%s✗ %s%s\n' "$red" "$1" "$reset" >&2; [ -n "${2:-}" ] && printf '  %s\n' "$2" >&2; exit 1; }

DOMAIN=""; NAME=""; YES=""; IMAGE=""; ADMIN_NAME=""; ADMIN_EMAIL=""; ADMIN_PHONE=""; NO_ADMIN=""; ACCEPT_TERMS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --image) IMAGE="$2"; shift 2 ;;
    --admin-name) ADMIN_NAME="$2"; shift 2 ;;
    --admin-email) ADMIN_EMAIL="$2"; shift 2 ;;
    --admin-phone) ADMIN_PHONE="$2"; shift 2 ;;
    --no-admin) NO_ADMIN=1; shift ;;
    --accept-terms) ACCEPT_TERMS=1; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) fail "Unknown option: $1" "Run ./install.sh --help" ;;
  esac
done

printf '%s\n' "${bold}VeoLMS installer${reset}"

# 1. Check this computer ---------------------------------------------------
step "Checking this server"
command -v docker >/dev/null 2>&1 || fail "Docker is not installed." \
  "Install it with: curl -fsSL https://get.docker.com | sh   (guide: https://veolms.org/docs/self-host/install-docker)"
docker info >/dev/null 2>&1 || fail "Docker is installed but not running, or this user cannot use it." \
  "Try: sudo systemctl start docker   then   sudo usermod -aG docker \$USER   and log in again."
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is missing." \
  "Install the docker-compose-plugin package (included when you install Docker with get.docker.com)."
ok "Docker $(docker version --format '{{.Server.Version}}') with Compose $(docker compose version --short)"

if [ -r /proc/meminfo ]; then
  mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  if [ "$mem_mb" -lt 3500 ]; then
    warn "This server has ${mem_mb} MB of memory. 4 GB is the minimum for building the website."
  else
    ok "Memory: ${mem_mb} MB"
  fi
fi
free_gb=$(df -Pk . | awk 'NR==2 {print int($4/1048576)}')
[ "$free_gb" -lt 10 ] && warn "Only ${free_gb} GB of disk is free. Keep at least 20 GB." || ok "Free disk: ${free_gb} GB"

# 2. Settings ---------------------------------------------------------------
step "Settings"
if [ -f .env ]; then
  ok "Found .env from an earlier install. Your secrets and data are kept."
  # shellcheck disable=SC1091
  set -a; . ./.env; set +a
  DOMAIN="${DOMAIN:-$VEOLMS_DOMAIN}"
else
  if [ -z "$DOMAIN" ] && [ ! -t 0 ]; then
    fail "No domain given, and there is no terminal to ask in." \
      "Pass it on the command line: --domain learn.example.com"
  fi
  if [ -z "$DOMAIN" ]; then
    printf '    Your academy address, without https:// (example: learn.example.com)\n    Use "localhost" to try it on this computer.\n    > '
    read -r DOMAIN
  fi
  if [ -z "$NAME" ] && [ -z "$YES" ]; then
    printf '    Academy name (you can change it later) [My Academy]\n    > '
    read -r NAME
  fi
fi
DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
[ -n "$DOMAIN" ] || fail "A domain is required."
NAME="${NAME:-${ACADEMY_NAME:-My Academy}}"

if [ "$DOMAIN" != "localhost" ] && command -v getent >/dev/null 2>&1; then
  # "|| true": a domain with no A record yet makes getent fail, and under
  # set -e + pipefail that would end the install here without a word.
  dns_ip=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1 {print $1}' || true)
  my_ip=$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || true)
  if [ -z "$dns_ip" ]; then
    warn "$DOMAIN does not point anywhere yet. Add an A record for it to this server's IP${my_ip:+ ($my_ip)} first."
    warn "Without it the HTTPS certificate cannot be issued. Guide: https://veolms.org/docs/self-host/domain"
  elif [ -n "$my_ip" ] && [ "$dns_ip" != "$my_ip" ]; then
    warn "$DOMAIN points to $dns_ip, but this server is $my_ip. Fix the A record if that is not your proxy."
  else
    ok "$DOMAIN points to this server ($dns_ip)"
  fi
fi

secret() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "${1:-48}"; }

if [ ! -f .env ]; then
  umask 077
  cat > .env <<EOF
# VeoLMS settings. Keep this file private: it holds your secrets.
# After a change run: ./veolms restart
VEOLMS_DOMAIN=$DOMAIN
ACADEMY_NAME="$NAME"

# Generated by install.sh. Do not share or change them after setup.
POSTGRES_PASSWORD=$(secret 40)
SESSION_SECRET=$(secret 64)
MFA_ENCRYPTION_KEY=$(secret 64)
CDN_SIGNING_SECRET=$(secret 64)
SETUP_TOKEN=veo_setup_$(secret 32)

# Email (needed for sign-in codes). Until it is set, codes appear in
# ./veolms codes. Guide: https://veolms.org/docs/self-host/email
EMAIL_TRANSPORT=console
EMAIL_FROM=
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=

# Storage for videos and files. Guide: https://veolms.org/docs/media/storage
STORAGE_ENDPOINT=
STORAGE_REGION=auto
STORAGE_BUCKET=
STORAGE_ACCESS_KEY_ID=
STORAGE_SECRET_ACCESS_KEY=
STORAGE_FORCE_PATH_STYLE=false

# Payments (optional). Guide: https://veolms.org/docs/self-host/payments
PAYMENTS_REQUIRED=false
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
EOF
  # Ports other than 80/443 (set before running the installer) are kept, so
  # later restarts and updates use them too.
  {
    [ -n "${HTTP_PORT:-}" ] && echo "HTTP_PORT=$HTTP_PORT"
    [ -n "${HTTPS_PORT:-}" ] && echo "HTTPS_PORT=$HTTPS_PORT"
    [ -n "${PUBLIC_URL:-}" ] && echo "PUBLIC_URL=$PUBLIC_URL"
  } >> .env || true
  chmod 600 .env
  ok "Wrote .env with new secrets (only you can read it)"
  set -a; . ./.env; set +a
fi
# A ready-made image (--image, or VEOLMS_IMAGE in .env) means nothing is built
# here. It is saved in .env so ./veolms update keeps using it.
VEOLMS_IMAGE="${IMAGE:-${VEOLMS_IMAGE:-}}"
if [ -n "$VEOLMS_IMAGE" ]; then
  if grep -q '^VEOLMS_IMAGE=' .env; then
    sed -i.bak "s|^VEOLMS_IMAGE=.*|VEOLMS_IMAGE=$VEOLMS_IMAGE|" .env && rm -f .env.bak
  else
    printf '\n# The VeoLMS version this server runs.\nVEOLMS_IMAGE=%s\n' "$VEOLMS_IMAGE" >> .env
  fi
  export VEOLMS_IMAGE
else
  # Built from this source folder: the website build uses this to know when
  # to rebuild after an update.
  echo "${VEOLMS_RELEASE:-$(git rev-parse --short HEAD 2>/dev/null || echo local)}" > ../.release 2>/dev/null || true
fi

# Download progress ---------------------------------------------------------
# Prints "<layer id> <compressed bytes>" for this server's CPU, read from the
# registry. Docker names a layer by the first 12 characters of its digest.
layer_sizes() {
  local arch idx digest man
  case "$(uname -m)" in aarch64|arm64) arch=arm64 ;; *) arch=amd64 ;; esac
  idx="$(docker manifest inspect "$1")" || return 0
  digest="$(awk -v a="$arch" '/"digest"/ {d=$2} /"architecture"/ && index($2, a) {gsub(/[",]/, "", d); print d; exit}' <<<"$idx")"
  man="$idx"
  [ -n "$digest" ] && { man="$(docker manifest inspect "${1%:*}@$digest")" || return 0; }
  # A layer's size and digest come in either order, so print at the closing brace.
  awk '/"layers"/ {l=1} l && /"size"/ {s=$2; gsub(/,/, "", s)} l && /"digest"/ {d=$2; gsub(/[",]/, "", d); sub(/sha256:/, "", d)}
       l && /}/ {if (d != "" && s != "") print substr(d, 1, 12), s; d = ""; s = ""}' <<<"$man"
}

# "<bytes done> <bytes total>" from Docker's plain pull log and the layer sizes.
pull_bytes() {
  awk '
    function bytes(v,  n, u) { n = v + 0; u = v; sub(/^[0-9.]+/, "", u)
      if (u == "kB" || u == "KB") n *= 1e3; else if (u == "MB") n *= 1e6; else if (u == "GB") n *= 1e9
      return n }
    NR == FNR { size[$1] = $2; next }
    $1 in size {
      if ($2 == "Already") skip[$1] = 1
      else if ($2 == "Downloading") cur[$1] = bytes($3)
      else if ($2 == "Download" || $2 == "Pull" || $2 == "Extracting" || $2 == "Verifying") fin[$1] = 1
    }
    END { for (i in size) { if (i in skip) continue; t += size[i]
            d += (i in fin) ? size[i] : (cur[i] > size[i] ? size[i] : cur[i]) }
          printf "%d %d\n", d, t }' "$1" "$2"
}

# One line that updates in place: bar, percent, MB done of total, time left.
show_pull_progress() {
  local pid="$1" log="$2" sizes="$3" start=$SECONDS tick=0 d t pct n left eta bar
  if [ ! -s "$sizes" ]; then
    printf '    Downloading'
    while kill -0 "$pid" 2>/dev/null; do printf '.'; sleep 3; done
    echo; return 0
  fi
  while kill -0 "$pid" 2>/dev/null; do
    read -r d t <<<"$(pull_bytes "$sizes" "$log")"
    if [ "${t:-0}" -gt 0 ]; then
      pct=$((d * 100 / t)); n=$((pct / 5)); bar=""
      for ((i = 0; i < 20; i++)); do [ $i -lt $n ] && bar+="█" || bar+="░"; done
      eta="calculating"
      if [ "$pct" -ge 3 ] && [ $((SECONDS - start)) -ge 3 ]; then
        left=$(( (t - d) * (SECONDS - start) / d ))
        if [ $left -ge 90 ]; then eta="about $(((left + 30) / 60)) min left"; else eta="about ${left}s left"; fi
      fi
      if [ -t 1 ]; then
        printf '\r    Downloading %s %3d%%  %d of %d MB  %s   ' "$bar" "$pct" $((d / 1000000)) $((t / 1000000)) "$eta"
      elif [ $((tick % 5)) -eq 0 ]; then
        printf '    Downloading %3d%%  %d of %d MB  %s\n' "$pct" $((d / 1000000)) $((t / 1000000)) "$eta"
      fi
    fi
    tick=$((tick + 1)); sleep 2
  done
  [ -t 1 ] && printf '\r%*s\r' 80 ''
  return 0
}

# 3. Start ------------------------------------------------------------------
if [ -n "$VEOLMS_IMAGE" ]; then
  step "Downloading and starting VeoLMS (first time: 3–6 minutes)"
  # Docker's own per-layer output is hundreds of lines. Show one progress line:
  # percent, megabytes and time left. The total comes from the image's layer
  # sizes in the registry; if they can't be read, it falls back to dots.
  pull_log="$(mktemp)"; sizes="$(mktemp)"
  layer_sizes "$VEOLMS_IMAGE" > "$sizes" 2>/dev/null || true
  docker compose --progress plain --env-file .env pull >"$pull_log" 2>&1 &
  pull_pid=$!
  show_pull_progress "$pull_pid" "$pull_log" "$sizes"
  if wait "$pull_pid"; then
    ok "Downloaded"
  else
    # Offline, or a test image that only exists on this server.
    docker image inspect "$VEOLMS_IMAGE" >/dev/null 2>&1 \
      || { tail -n 5 "$pull_log"; fail "Could not download $VEOLMS_IMAGE." "Check this server can reach the internet, then run this again."; }
    warn "Could not download a newer image; using the copy already on this server."
  fi
  rm -f "$pull_log" "$sizes"
else
  step "Building and starting VeoLMS (first time: 5–10 minutes)"
  docker compose --env-file .env build
fi
docker compose --env-file .env up -d --remove-orphans

step "Waiting for your academy to come online"
deadline=$((SECONDS + 1200))
until grep -qx caddy <<<"$(docker compose --env-file .env ps --status running --services 2>/dev/null)"; do
  failed="$(docker compose --env-file .env ps -a --format '{{.Service}} {{.State}} {{.ExitCode}}' | awk '$2=="exited" && $3!="0"')"
  if [ -n "$failed" ]; then
    docker compose --env-file .env ps -a
    fail "A service stopped with an error." "See what happened: ./veolms logs   (guide: https://veolms.org/docs/self-host/troubleshooting)"
  fi
  [ $SECONDS -gt $deadline ] && fail "Still not ready after 20 minutes." "Check: ./veolms status   and   ./veolms logs"
  printf '.'; sleep 5
done
echo
ok "All services are running"

printf '\n%s%s Your academy is online.%s\n\n' "$green" "$bold" "$reset"
# The first administrator: terms, then a Google link (admin.sh). The one-command
# install runs it itself after video storage, so it passes --no-admin.
if [ -z "$NO_ADMIN" ]; then
  admin_args=()
  [ -n "$YES" ] && admin_args+=(--yes)
  [ -n "$ACCEPT_TERMS" ] && admin_args+=(--accept-terms)
  [ -n "$ADMIN_NAME" ] && admin_args+=(--admin-name "$ADMIN_NAME")
  [ -n "$ADMIN_EMAIL" ] && admin_args+=(--admin-email "$ADMIN_EMAIL")
  [ -n "$ADMIN_PHONE" ] && admin_args+=(--admin-phone "$ADMIN_PHONE")
  bash ./admin.sh ${admin_args[@]+"${admin_args[@]}"} || true
else
  printf '  Next: create your admin account with %s./admin.sh%s\n' "$bold" "$reset"
fi
printf '  Everyday commands: cd %s && ./veolms help\n\n' "$PWD"
