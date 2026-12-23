#!/bin/sh
# VeoLMS one-command install. On a fresh Linux server:
#
#   curl -fsSL https://veolms.org/install | sh
#
# Options (put them after "sh -s --"):
#   --domain learn.example.com   your academy address (asked if missing)
#   --name "Acme Academy"        academy name (you can change it later)
#   --yes                        no questions: take defaults (automatic)
#   --mode auto|ai|manual        how to set up (asked if missing):
#                                  auto    installs everything, asks only a few questions
#                                  ai      your AI (Claude, ChatGPT, Gemini, Grok key) does it
#                                  manual  downloads the files and shows each step
#   --version v1.2.0             a release to install (default: latest)
#   --dir /opt/veolms            where VeoLMS lives (default: /opt/veolms)
#
# Example with no questions:
#   curl -fsSL https://veolms.org/install | sh -s -- --domain learn.example.com --yes
#
# What it does: installs Docker if it is missing, downloads the VeoLMS deploy
# kit (a few small files), checks it, and runs its installer with the
# ready-made VeoLMS image. Nothing is built on your server. Safe to run again:
# your settings, secrets and data are kept.
#
# The whole script is inside main(), so a download cut off half-way never runs.
set -eu

main() {
  VERSION="${VEOLMS_VERSION:-latest}"
  DIR="${VEOLMS_DIR:-/opt/veolms}"
  REPO="veolms/veolms"
  PASS=""
  ADMIN_PASS=""
  YES=""
  MODE="${VEOLMS_MODE:-}"

  while [ $# -gt 0 ]; do
    case "$1" in
      --version) VERSION="$2"; shift 2 ;;
      --dir) DIR="$2"; shift 2 ;;
      --domain|--name) PASS="$PASS $1 $(quote "$2")"; shift 2 ;;
      --yes|-y) PASS="$PASS --yes"; YES=1; shift ;;
      --admin-name|--admin-email|--admin-phone) ADMIN_PASS="$ADMIN_PASS $1 $(quote "$2")"; shift 2 ;;
      --accept-terms) ADMIN_PASS="$ADMIN_PASS --accept-terms"; shift ;;
      --mode) MODE="$2"; shift 2 ;;
      -h|--help) sed -n '2,20p' "$0" 2>/dev/null || echo "See https://veolms.org/docs/self-host/install"; exit 0 ;;
      *) fail "Unknown option: $1" "See https://veolms.org/docs/self-host/install" ;;
    esac
  done

  if [ "$VERSION" = "latest" ]; then
    KIT_URL="${VEOLMS_KIT_URL:-https://github.com/$REPO/releases/latest/download/veolms-deploy.tar.gz}"
  else
    KIT_URL="${VEOLMS_KIT_URL:-https://github.com/$REPO/releases/download/$VERSION/veolms-deploy.tar.gz}"
  fi
  IMAGE="${VEOLMS_IMAGE:-ghcr.io/$REPO:$VERSION}"

  say "${BOLD}VeoLMS one-command install${RESET}"

  step "Checking this server"
  [ "$(uname -s)" = "Linux" ] || fail "This installer runs on Linux servers." \
    "To try VeoLMS on your own computer, see https://veolms.org/docs/self-host/local"
  case "$(uname -m)" in
    x86_64|amd64) ok "Linux on $(uname -m)" ;;
    aarch64|arm64) ok "Linux on $(uname -m)" ;;
    *) fail "This processor ($(uname -m)) is not supported." "Use a 64-bit Intel/AMD or ARM server." ;;
  esac

  SUDO=""
  if [ "$(id -u)" -ne 0 ]; then
    command -v sudo >/dev/null 2>&1 || fail "Run this as root, or install sudo." \
      "Log in as root, or run: curl -fsSL https://veolms.org/install | sudo sh"
    SUDO="sudo"
    $SUDO true || fail "This needs administrator rights (sudo)."
    ok "Using sudo for the steps that need it"
  fi

  if command -v curl >/dev/null 2>&1; then
    download() { curl -fsSL --retry 3 -o "$2" "$1"; }
  elif command -v wget >/dev/null 2>&1; then
    download() { wget -q -O "$2" "$1"; }
  else
    fail "Neither curl nor wget is installed." "Install one: apt-get install -y curl"
  fi
  command -v tar >/dev/null 2>&1 || fail "tar is not installed." "Install it: apt-get install -y tar"

  step "Docker"
  if command -v docker >/dev/null 2>&1 && $SUDO docker compose version >/dev/null 2>&1; then
    ok "Docker $($SUDO docker version --format '{{.Server.Version}}' 2>/dev/null || echo ready) is installed"
  else
    say "    Installing Docker with its official script (get.docker.com). About 1 minute."
    tmp_docker="$(mktemp)"
    download https://get.docker.com "$tmp_docker" || fail "Could not download the Docker installer." \
      "Check this server can reach the internet, or install Docker by hand: https://docs.docker.com/engine/install/"
    $SUDO sh "$tmp_docker" >/dev/null || fail "Docker did not install." \
      "Install it by hand, then run this again: https://docs.docker.com/engine/install/"
    rm -f "$tmp_docker"
    if command -v systemctl >/dev/null 2>&1; then $SUDO systemctl enable --now docker >/dev/null 2>&1 || true; fi
    $SUDO docker compose version >/dev/null 2>&1 || fail "Docker is installed but Docker Compose is missing." \
      "Install the docker-compose-plugin package, then run this again."
    ok "Docker installed"
  fi

  step "Downloading VeoLMS ($VERSION)"
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  download "$KIT_URL" "$work/kit.tar.gz" || fail "Could not download the VeoLMS deploy kit." "From: $KIT_URL"
  download "$KIT_URL.sha256" "$work/kit.sha256" || fail "Could not download the kit's checksum." "From: $KIT_URL.sha256"
  expected="$(awk '{print $1; exit}' "$work/kit.sha256")"
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$work/kit.tar.gz" | awk '{print $1}')"
  else
    actual="$(shasum -a 256 "$work/kit.tar.gz" | awk '{print $1}')"
  fi
  [ -n "$expected" ] && [ "$expected" = "$actual" ] || fail "The download is damaged (checksum does not match)." \
    "Run the command again. If it keeps failing, tell us: https://github.com/$REPO/issues"
  mkdir -p "$work/kit"
  tar -xzf "$work/kit.tar.gz" -C "$work/kit"
  [ -f "$work/kit/install.sh" ] && [ -f "$work/kit/compose.yaml" ] || fail "The kit is missing files." "From: $KIT_URL"
  ok "Kit downloaded and checked"

  # New files replace old ones; your .env, backups and data are never touched.
  $SUDO mkdir -p "$DIR"
  $SUDO cp -R "$work/kit/." "$DIR/"
  $SUDO chmod +x "$DIR/install.sh" "$DIR/veolms" "$DIR/get.sh" "$DIR/helper.sh" "$DIR/admin.sh" 2>/dev/null || true
  ok "Installed in $DIR"

  cd "$DIR"
  # Questions are read from the terminal, also when this script arrives
  # through a pipe (curl | sh).
  if [ -t 0 ]; then TTY=stdin
  elif (exec </dev/tty) 2>/dev/null; then TTY=/dev/tty
  else TTY=none; fi

  case "$MODE" in
    auto|ai|manual) ;;
    "")
      if [ -n "$YES" ] || [ "$TTY" = none ]; then
        MODE=auto
      else
        say ""
        say "${BOLD}How do you want to set up VeoLMS?${RESET}"
        say "  1  Automatic  I install everything; you answer a few questions (free)"
        say "  2  With AI    Paste a Claude, ChatGPT, Gemini or Grok API key; the AI does it all and fixes problems"
        say "  3  Manual     Download the files and show me each step"
        printf '  > [1] '
        answer=""
        if [ "$TTY" = stdin ]; then read -r answer || true; else read -r answer </dev/tty || true; fi
        case "$answer" in 2) MODE=ai ;; 3) MODE=manual ;; *) MODE=auto ;; esac
      fi
      ;;
    *) fail "Unknown --mode: $MODE" "Use auto, ai or manual." ;;
  esac

  # The installer for this release, also used by the AI.
  # sudo drops the environment, so the ports and address the person set must be
  # handed on by name, or install.sh falls back to 80/443.
  pass_env=""
  for v in HTTP_PORT HTTPS_PORT PUBLIC_URL; do
    eval "val=\${$v:-}"
    [ -n "$val" ] && pass_env="$pass_env $v=$(quote "$val")"
  done
  install_cmd="cd $(quote "$DIR") && env$pass_env bash ./install.sh --image $(quote "$IMAGE")"

  case "$MODE" in
    manual)
      step "Manual setup"
      say "    The VeoLMS files are in $DIR. Run these yourself, in order:"
      say ""
      say "    1. cd $DIR"
      say "    2. ${SUDO:+$SUDO }bash ./install.sh --image $IMAGE"
      say "       Asks your academy address and name, then starts VeoLMS (3 to 6 minutes)."
      say "    3. Open the setup link it prints, and create your admin account."
      say "    4. Email, Google sign-in, video streaming, file storage, payments: run ./veolms settings"
      say "       (it asks for each key and tests it), or edit .env and run ./veolms restart."
      say ""
      say "    Guide for each step: https://veolms.org/docs/self-host/install"
      ;;
    ai)
      run_helper server ai$PASS
      ;;
    auto)
      # The output is kept in install.log (only root can read it): with AI
      # set-up, it is how the AI sees what went wrong.
      status_file="$work/status"
      ( set +e; run_tty "$SUDO env$pass_env bash ./install.sh --image $(quote "$IMAGE")$PASS --no-admin"; echo $? > "$status_file" ) 2>&1 | $SUDO tee "$DIR/install.log"
      $SUDO chmod 600 "$DIR/install.log" 2>/dev/null || true
      if [ "$(cat "$status_file" 2>/dev/null || echo 1)" != "0" ]; then
        if [ -z "$YES" ] && [ "$TTY" != none ]; then
          say ""
          say "${BOLD}The install did not finish.${RESET} An AI can read what went wrong, fix it and finish the setup."
          printf '  Use AI to fix it? You need a Claude, ChatGPT, Gemini or Grok API key. [y/N] '
          answer=""
          if [ "$TTY" = stdin ]; then read -r answer || true; else read -r answer </dev/tty || true; fi
          case "$answer" in y|Y|yes|YES) run_helper server ai --fix$PASS; exit $? ;; esac
        fi
        say "    The full output is in $DIR/install.log. Run this command again after fixing the cause."
        exit 1
      fi
      # Video streaming and file storage first, then the first administrator (terms and a Google link).
      if [ -z "$YES" ] && [ "$TTY" != none ]; then run_helper server extras || true; fi
      run_tty "$SUDO bash ./admin.sh$ADMIN_PASS${YES:+ --yes}" || true
      # Then how learners sign in: Google and email (each can be skipped).
      if [ -z "$YES" ] && [ "$TTY" != none ]; then run_helper server extras --with google_sign_in,email || true; fi
      # The first sign-in code (made when the owner asks for it), then a thank-you.
      if [ -z "$YES" ] && [ "$TTY" != none ]; then run_tty "$SUDO bash ./veolms first-login" || true; fi
      run_tty "$SUDO bash ./veolms done" || true
      ;;
  esac
}

# Runs a command line with the terminal as its input.
run_tty() {
  if [ "$TTY" = stdin ]; then eval "$1"
  elif [ "$TTY" = /dev/tty ]; then eval "$1" </dev/tty
  else eval "$1" </dev/null; fi
}

# The setup helper (AI and settings questions); see helper.sh.
run_helper() {
  connect_url="${VEO_MEDIA_CONNECT_URL:-}"
  run_tty "$SUDO env ${connect_url:+VEO_MEDIA_CONNECT_URL=$(quote "$connect_url") }VEOLMS_INSTALL_COMMAND=$(quote "${VEOLMS_INSTALL_COMMAND:-$install_cmd}") sh ./helper.sh $*"
}

quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"; GREEN="$(printf '\033[32m')"; RED="$(printf '\033[31m')"; RESET="$(printf '\033[0m')"
else
  BOLD=""; GREEN=""; RED=""; RESET=""
fi
say() { printf '%s\n' "$1"; }
step() { printf '\n%s==>%s %s%s%s\n' "$GREEN" "$RESET" "$BOLD" "$1" "$RESET"; }
ok() { printf '    %s✓%s %s\n' "$GREEN" "$RESET" "$1"; }
fail() {
  printf '\n%s✗ %s%s\n' "$RED" "$1" "$RESET" >&2
  [ -n "${2:-}" ] && printf '  %s\n' "$2" >&2
  exit 1
}

main "$@"
