#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
version=$(sed -n 's/^ *"@playwright\/test": \["@playwright\/test@\([0-9][0-9.]*\)".*/\1/p' "$root/bun.lock")
bun=$(sed -n 's/^  "packageManager": "\(bun@.*\)",/\1/p' "$root/package.json")
[[ -n "$version" ]] || {
  echo "no @playwright/test version in bun.lock" >&2
  exit 1
}
image="mcr.microsoft.com/playwright:v${version}-noble"
case $(docker info --format '{{.Architecture}}') in
  x86_64 | amd64) platform=linux/amd64 ;;
  aarch64 | arm64) platform=linux/arm64 ;;
  *)
    echo "unsupported docker architecture $(docker info --format '{{.Architecture}}')" >&2
    exit 1
    ;;
esac

exec docker run --rm -i --platform "$platform" --ipc=host --init --user root \
  -e HOME=/home/dev \
  -e BUN_PACKAGE="$bun" \
  -e npm_config_cache=/home/dev/npm \
  -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
  -v "$root:/work" \
  -v iy-e2e-bun-nm:/work/node_modules \
  -v iy-e2e-dist:/work/dist \
  -v iy-e2e-ph:/work/.ph \
  -v iy-e2e-home:/home/dev \
  -w /work \
  "$image" \
  bash -s -- "$@" <<'EOS'
set -euo pipefail
if ! command -v make >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq build-essential >/dev/null
fi
chown "$HOST_UID:$HOST_GID" /work/node_modules /work/dist /work/.ph /home/dev
if ! id -u "$HOST_UID" >/dev/null 2>&1; then
  useradd -u "$HOST_UID" -o -d /home/dev -M hostuser
fi
cat > /tmp/e2e-linux-inner.sh <<'INNER'
set -euo pipefail
export PATH="$HOME/bin:$PATH"
# The image has npm and no Bun.
if [[ "bun@$(bun --version 2>/dev/null)" != "$BUN_PACKAGE" ]]; then
  npm install --global --silent --prefix "$HOME" "$BUN_PACKAGE"
fi
node -e "if (+process.versions.node.split(\".\")[0] < 24) { console.error(\"Node >= 24 required\"); process.exit(1) }"
bun install --frozen-lockfile
node tests/desktop/stack.ts --build-only
exec bunx playwright test -c tests/e2e "$@"
INNER
exec runuser -u "$(id -nu "$HOST_UID")" --preserve-environment -- \
  env HOME=/home/dev npm_config_cache=/home/dev/npm \
  bash /tmp/e2e-linux-inner.sh "$@"
EOS
