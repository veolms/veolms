#!/bin/sh
# Starts the VeoLMS setup helper (veolms-setup.mjs): the AI setup and the
# questions for email, Google sign-in, storage and payments. The installer
# and ./veolms run it; you do not need to.
#
#   sh helper.sh server ai [--fix]
#   sh helper.sh server extras
#   sh helper.sh server settings [email|google_sign_in|storage|payments|cloudflare_dns]
#
# It runs in a small Node.js container (nothing is installed on the server)
# that works on the server itself: --pid=host and nsenter let its commands
# see the server's files, Docker and firewall, as the installer does. It is
# removed when it ends. AI keys come only from the prompt or from the
# environment, and are never saved.
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
[ -f "$DIR/veolms-setup.mjs" ] || {
  echo "The setup helper (veolms-setup.mjs) is missing here. Run: cd $DIR && ./veolms update" >&2
  exit 1
}

tty=""
if [ -t 0 ] && [ -t 1 ]; then tty="-t"; fi

# Passed by name only, so their values never show in the process list.
pass=""
for name in ANTHROPIC_API_KEY ANTHROPIC_WORKSPACE_ID OPENAI_API_KEY GEMINI_API_KEY XAI_API_KEY \
  VEOLMS_INSTALL_COMMAND VEOLMS_PUBLIC_IP VEO_MEDIA_CONNECT_URL; do
  eval "value=\${$name:-}"
  if [ -n "$value" ]; then pass="$pass -e $name"; fi
done

# shellcheck disable=SC2086
exec docker run --rm -i $tty --name "veolms-helper-$$" \
  --privileged --pid="${VEOLMS_HELPER_PID:-host}" --network="${VEOLMS_HELPER_NET:-host}" \
  -e VEOLMS_HOST_SHELL=nsenter -e "VEOLMS_SERVER_NAME=$(hostname)" $pass \
  -v "$DIR/veolms-setup.mjs:/veolms-setup.mjs:ro" \
  "${VEOLMS_HELPER_IMAGE:-node:24-slim}" node /veolms-setup.mjs "$@"
