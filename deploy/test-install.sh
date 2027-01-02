#!/usr/bin/env bash
# Runs the installer with a stand-in Docker: no containers, nothing downloaded
# from the internet. The release workflow runs it before anything is published.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/bin" "$work/kit"
cat > "$work/bin/docker" <<'DOCKER'
#!/bin/sh
echo "$*" >> "$DOCKER_LOG"
case "$*" in
  *"ps --status running"*) echo caddy ;;
  *"manifest inspect"*) exit 1 ;;
  *version*) echo 29.0.0 ;;
esac
DOCKER
printf '#!/bin/sh\nexec "$@"\n' > "$work/bin/sudo"
# The installer opens the setup link in a browser where it can: not here.
for name in xdg-open open cmd.exe; do printf '#!/bin/sh\n' > "$work/bin/$name"; done
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" DOCKER_LOG="$work/docker.log"
unset VEOLMS_IMAGE VEOLMS_VERSION ACADEMY_NAME YES || true

failed() { echo "✗ $1" >&2; [ -f "$work/out" ] && tail -n 15 "$work/out" >&2; exit 1; }

# A release to download, whose compose.yaml says which one it is.
pack() {
  cp "$here"/{install.sh,get.sh,helper.sh,veolms,Caddyfile,create-admin.mjs} "$work/kit/"
  echo "# $1" > "$work/kit/compose.yaml"
  tar -czf "$work/kit.tar.gz" -C "$work/kit" .
  (cd "$work" && sha256sum kit.tar.gz > kit.tar.gz.sha256)
}
install() {
  : > "$DOCKER_LOG"
  VEOLMS_KIT_URL="file://$work/kit.tar.gz" \
    sh "$here/get.sh" --dir "$work/academy" --mode auto --domain localhost "$@" > "$work/out" 2>&1 < /dev/null
}

pack "release 1"
install || failed "The first install without a name stopped."
grep -qx 'ACADEMY_NAME="VeoLMS"' "$work/academy/.env" || failed "No default academy name was saved."
grep -q '/setup#key=veo_setup_' "$work/out" || failed "No setup link was printed."
echo "✓ A first install without a name finishes"

pack "release 2"
install --yes || failed "The update stopped."
grep -q 'release 2' "$work/academy/compose.yaml" || failed "The update kept the old files."
grep -q ' pull$' "$DOCKER_LOG" || failed "The update did not ask for the new image."
echo "✓ An update gets the new files and the new image"
