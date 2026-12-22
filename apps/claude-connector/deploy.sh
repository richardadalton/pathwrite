#!/usr/bin/env bash
# deploy.sh — test, send the code to the server, rebuild the image and restart the container.
#
# Usage:  ./deploy.sh
#
# Settings come from the environment or from .deploy.env beside this script (not committed):
#   DEPLOY_SERVER  the SSH target, e.g. user@host
#   PUBLIC_URL     the public address, e.g. https://pathwrite-claude.example.com
#
# The app lives in ~/pathwrite-claude on the server. The connector's key is made there on the first
# deploy, in .env, and never changes after that: a new key would disconnect Claude.
set -euo pipefail

cd "$(dirname "$0")"
if [ -f .deploy.env ]; then . ./.deploy.env; fi
SERVER="${DEPLOY_SERVER:?set DEPLOY_SERVER (user@host) in the environment or in .deploy.env}"
URL="${PUBLIC_URL:?set PUBLIC_URL in the environment or in .deploy.env}"
REMOTE_DIR="pathwrite-claude"

echo "▶ Building..."
W=@daltonr/pathwrite-demo-workflow
(cd ../.. && npm run build -w @daltonr/pathwrite-core -w $W-insurance-claim -w $W-job-application \
  -w @daltonr/pathwrite-conversation >/dev/null)
npm run check >/dev/null
npm run build >/dev/null

echo "▶ Testing..."
(cd ../.. && npx vitest run apps/conversation-adapter apps/shared-workflows >/dev/null 2>&1) \
  || { echo "ABORT: the tests fail. Nothing was deployed." >&2; exit 1; }

echo "▶ Sending files to $SERVER..."
ssh "$SERVER" "mkdir -p $REMOTE_DIR"
rsync -a --delete --exclude=node_modules --exclude=.env --exclude=.deploy.env ./ "$SERVER:$REMOTE_DIR/"

echo "▶ Writing settings..."
ssh "$SERVER" "bash -s" -- "$REMOTE_DIR" "$URL" <<'REMOTE'
set -euo pipefail
cd "$1"
umask 077
key="$(sed -n 's/^CONNECTOR_KEY=//p' .env 2>/dev/null || true)"
printf 'PUBLIC_URL=%s\nCONNECTOR_KEY=%s\n' "$2" "${key:-$(openssl rand -hex 16)}" > .env.new
mv .env.new .env
REMOTE

# Build before restarting: if the build fails, the old container keeps serving.
echo "▶ Building the image..."
ssh "$SERVER" "cd $REMOTE_DIR && docker compose build -q"
echo "▶ Restarting..."
ssh "$SERVER" "cd $REMOTE_DIR && docker compose up -d --force-recreate"

echo "▶ Checking it answers..."
for _ in $(seq 1 30); do
  if ssh "$SERVER" "cd $REMOTE_DIR && docker compose exec -T app wget -qO- http://127.0.0.1:3000/health" 2>/dev/null | grep -q ok; then
    echo "✅ Running. The connector's key: ssh $SERVER 'cat $REMOTE_DIR/.env'"
    exit 0
  fi
  sleep 1
done
echo "FAILED: it isn't answering. Look at: ssh $SERVER 'cd $REMOTE_DIR && docker compose logs --tail 50'" >&2
exit 1
