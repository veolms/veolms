#!/usr/bin/env bash
# VeoLMS installer. Run it from the deploy folder:
#
#   ./install.sh                         # picks an address; you finish in the browser
#   ./install.sh --domain learn.example.com --name "Acme Academy"
#   ./install.sh --image ghcr.io/veolms/veolms:latest   # use a ready-made image
#   ./install.sh --accept-terms --admin-name "Ada" --admin-email ada@example.com
#
# The one-command install (get.sh) downloads this folder and runs it with
# --image, so nothing is built on the server.
#
# Safe to run again: it never replaces the secrets or data it made before.
set -euo pipefail
cd "$(dirname "$0")"

bold=$'\e[1m'; green=$'\e[32m'; red=$'\e[31m'; yellow=$'\e[33m'; reset=$'\e[0m'
step() { printf '\n%s==>%s %s%s%s\n' "$green" "$reset" "$bold" "$1" "$reset"; }
ok() { printf '    %s✓%s %s\n' "$green" "$reset" "$1"; }
warn() { printf '    %s!%s %s\n' "$yellow" "$reset" "$1"; }
fail() { printf '\n%s✗ %s%s\n' "$red" "$1" "$reset" >&2; [ -n "${2:-}" ] && printf '  %s\n' "$2" >&2; exit 1; }

DOMAIN=""; NAME=""; IMAGE=""; ADMIN_NAME=""; ADMIN_EMAIL=""; ADMIN_PHONE=""; ACCEPT_TERMS=""; YES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    # v0.1.4's get.sh still passes this when it updates.
    --no-admin) shift ;;
    --image) IMAGE="$2"; shift 2 ;;
    --admin-name) ADMIN_NAME="$2"; shift 2 ;;
    --admin-email) ADMIN_EMAIL="$2"; shift 2 ;;
    --admin-phone) ADMIN_PHONE="$2"; shift 2 ;;
    --accept-terms) ACCEPT_TERMS=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) fail "Unknown option: $1" "Run ./install.sh --help" ;;
  esac
done

# "https://Learn.Example.com/x" means learn.example.com.
if [ -n "$DOMAIN" ]; then
  DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"; DOMAIN="${DOMAIN,,}"
  [[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] \
    || fail "That is not a domain: $DOMAIN" "Give only the name, like --domain learn.example.com"
fi
if [ -n "$ADMIN_EMAIL" ]; then
  [ -n "$ACCEPT_TERMS" ] || fail "--admin-email needs --accept-terms." \
    "Terms: https://veolms.org/terms   Privacy: https://veolms.org/privacy"
  [ -n "$ADMIN_NAME" ] || fail "--admin-email needs --admin-name."
fi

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
public_ip() {
  local url ip
  for url in https://api.ipify.org https://ifconfig.me/ip; do
    if command -v curl >/dev/null 2>&1; then ip=$(curl -fsS4 --max-time 5 "$url" 2>/dev/null || true)
    else ip=$(timeout 8 wget -qO- -T 5 "$url" 2>/dev/null || true); fi
    [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] && { echo "$ip"; return; }
  done
  return 0 # none found is not an error: set -e would end the install here
}
my_ip=""; generated=""
if [ -f .env ]; then
  ok "Found .env from an earlier install. Your secrets and data are kept."
  old_domain=$(grep -E '^VEOLMS_DOMAIN=' .env | tail -1 | cut -d= -f2- | tr -d '"\r' || true)
  # Changed in the file before it is loaded: Compose puts the shell's variables above .env.
  if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "$old_domain" ]; then
    sed -i.bak -e "s|^VEOLMS_DOMAIN=.*|VEOLMS_DOMAIN=$DOMAIN|" \
      -e "/^PUBLIC_URL=/s|//[^/:\"]*|//$DOMAIN|" .env && rm -f .env.bak
    ok "Address changed from $old_domain to $DOMAIN. The website is rebuilt for it."
  fi
  # shellcheck disable=SC1091
  set -a; . ./.env; set +a
  DOMAIN="${DOMAIN:-$VEOLMS_DOMAIN}"
elif [ -z "$DOMAIN" ]; then
  my_ip=$(public_ip)
  if [ -n "$my_ip" ]; then
    rand_tag=$(head -c 3 /dev/urandom | od -An -tx1 | tr -d ' \n')
    DOMAIN="veo-${rand_tag}-${my_ip//./-}.sslip.io"
    generated=1
    ok "Generated academy URL: https://$DOMAIN"
  else
    fail "Could not detect this server's public IP address." \
      "Run this on a VPS with a public IP, or pass: --domain learn.example.com"
  fi
fi
[ -n "$DOMAIN" ] || fail "A domain is required."
if [ ! -f .env ] && [ -z "$NAME" ] && [ -z "$YES" ] && [ -t 0 ]; then
  printf '    Academy name (you can change it later) [VeoLMS]\n    > '
  read -r NAME || NAME=""
fi
NAME="${NAME:-${ACADEMY_NAME:-VeoLMS}}"
# These would break the quoted line in .env. The setup page takes any name.
NAME="$(printf '%s' "$NAME" | tr -d '"$`\\')"

if [ "$DOMAIN" != "localhost" ] && command -v getent >/dev/null 2>&1; then
  # "|| true": a domain with no A record yet makes getent fail, and under
  # set -e + pipefail that would end the install here without a word.
  dns_ip=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1 {print $1}' || true)
  [ -n "$my_ip" ] || my_ip=$(public_ip)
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
  # The API refuses sign-in from a port that PUBLIC_URL does not name.
  if [ -n "${HTTPS_PORT:-}" ] && [ "$HTTPS_PORT" != "443" ] && [ -z "${PUBLIC_URL:-}" ]; then
    PUBLIC_URL="https://$DOMAIN:$HTTPS_PORT"
  fi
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
if [ -n "$ACCEPT_TERMS" ] && ! grep -q '^VEOLMS_TERMS_ACCEPTED=' .env; then
  printf 'VEOLMS_TERMS_ACCEPTED=%s\n' "$(date -u +%Y-%m-%d)" >> .env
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
  # "latest" moves to each new release, so it is always asked for again.
  if [[ "$VEOLMS_IMAGE" != *:latest ]] && [ -f .pulled-image ] && [ "$(cat .pulled-image 2>/dev/null || true)" = "$VEOLMS_IMAGE" ] && docker image inspect "$VEOLMS_IMAGE" >/dev/null 2>&1; then
    ok "Image already downloaded"
  else
    # Docker's own per-layer output is hundreds of lines. Show one progress line:
    # percent, megabytes and time left. The total comes from the image's layer
    # sizes in the registry; if they can't be read, it falls back to dots.
    pull_log="$(mktemp)"; sizes="$(mktemp)"
    layer_sizes "$VEOLMS_IMAGE" > "$sizes" 2>/dev/null || true
    docker compose --progress plain --env-file .env pull >"$pull_log" 2>&1 &
    pull_pid=$!
    show_pull_progress "$pull_pid" "$pull_log" "$sizes"
    if wait "$pull_pid"; then
      printf '%s\n' "$VEOLMS_IMAGE" > .pulled-image
      ok "Downloaded"
    else
      # Offline, or a test image that only exists on this server.
      docker image inspect "$VEOLMS_IMAGE" >/dev/null 2>&1 \
        || { tail -n 5 "$pull_log"; fail "Could not download $VEOLMS_IMAGE." "Check this server can reach the internet, then run this again."; }
      warn "Could not download a newer image; using the copy already on this server."
    fi
    rm -f "$pull_log" "$sizes"
  fi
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

setup_token=$(grep -E '^SETUP_TOKEN=' .env | tail -1 | cut -d= -f2- | sed 's/^"//; s/"$//')
port_suffix=""
if [ -n "${HTTPS_PORT:-}" ] && [ "$HTTPS_PORT" != "443" ]; then port_suffix=":$HTTPS_PORT"; fi
site_url="https://$DOMAIN$port_suffix"

# "true" once the owner exists and setup is locked; anything else means not known.
setup_done=$(docker compose --env-file .env exec -T api node -e "fetch('http://127.0.0.1:4000/v1/auth/setup/status').then(async r=>console.log((await r.json()).data.setupCompleted))" </dev/null 2>/dev/null || true)
setup_url="$site_url/setup#key=$setup_token"
open_browser() {
  local target="$1"
  if command -v xdg-open >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    xdg-open "$target" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open "$target" >/dev/null 2>&1 || true
  elif command -v cmd.exe >/dev/null 2>&1; then
    cmd.exe /c start "" "$target" >/dev/null 2>&1 || true
  fi
}
setup_link() {
  printf '  Open this link in your browser to finish setting up your academy:\n\n'
  printf '    %s%s%s\n\n' "$bold" "$setup_url" "$reset"
}

if [ "$setup_done" = "true" ]; then
  printf '\n%s%s  Your academy is running at %s%s\n\n' "$green" "$bold" "$site_url" "$reset"
  open_browser "$site_url"
elif [ -n "$ADMIN_EMAIL" ]; then
  result=$(docker compose --env-file .env exec -T \
    -e ADMIN_NAME="$ADMIN_NAME" -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PHONE="$ADMIN_PHONE" -e ACADEMY_NAME="$NAME" \
    api node --input-type=module - < create-admin.mjs 2>&1 || true)
  result=$(printf '%s' "$result" | tail -1)
  if [ "$result" = "OK" ]; then
    printf '\n%s%s  Your academy is ready at %s%s\n' "$green" "$bold" "$site_url" "$reset"
    printf '  Your sign-in code: ./veolms login %s\n\n' "$ADMIN_EMAIL"
    open_browser "$site_url"
  else
    warn "Could not create the owner account: ${result:-no answer from the API}"
    setup_link
    open_browser "$setup_url"
  fi
else
  printf '\n%s%s  Congratulations! Your VeoLMS academy is ready.%s\n' "$green" "$bold" "$reset"
  printf '  Thank you for choosing VeoLMS. Everything is up and running.\n\n'
  setup_link
  open_browser "$setup_url"
fi
[ -n "$generated" ] && printf '  Use your own domain any time: ./veolms domain learn.example.com\n'
printf '  Everyday commands: cd %s && ./veolms help\n\n' "$PWD"
