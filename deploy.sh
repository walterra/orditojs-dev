#!/bin/sh
# Deploy orditojs.dev with rsync.
#
# Configure the target in .deployrc (git-ignored):
#   DEPLOY_TARGET="user@host:/var/www/orditojs.dev/"
# or pass it: DEPLOY_TARGET=... ./deploy.sh
#
# Extra rsync flags can go in RSYNC_OPTS, e.g. RSYNC_OPTS="--progress".
set -eu

if [ -f "$(dirname "$0")/.deployrc" ]; then
  . "$(dirname "$0")/.deployrc"
fi

if [ -z "${DEPLOY_TARGET:-}" ]; then
  echo "error: DEPLOY_TARGET is not set (put it in .deployrc or the environment)" >&2
  exit 1
fi

cd "$(dirname "$0")"

exec rsync -az ${RSYNC_OPTS:-} \
  index.html styles.css cloth.js demo.js forms.js world.js oscillograph.js \
  "$DEPLOY_TARGET"