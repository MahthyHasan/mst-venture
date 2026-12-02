#!/usr/bin/env bash
# Updates a demonstration server to the newest commit on main. See docs/DEPLOY.md.
#
# The apps are stopped while building, because a small server does not have the
# memory for both: expect several minutes of downtime.
set -euo pipefail

main() {
  export PATH="/usr/local/bin:/usr/bin:$PATH"
  cd "$(dirname "$(readlink -f "$0")")/.."

  exec 9>/tmp/mst-deploy.lock
  flock -n 9 || { echo "A deploy is already running."; exit 1; }

  git fetch --quiet origin main
  git merge --ff-only origin/main
  echo "Deploying $(git log --oneline -1)"
  pnpm install --frozen-lockfile

  pm2 stop all >/dev/null
  # Whatever happens next, do not leave the server switched off.
  trap 'pm2 restart all >/dev/null' EXIT
  NODE_OPTIONS=--max-old-space-size=1536 pnpm build
  (cd packages/db && node dist/cli.js migrate)
  trap - EXIT
  pm2 restart all >/dev/null

  for _ in $(seq 1 30); do
    if curl -sf --max-time 5 http://localhost:4000/api/v1/health >/dev/null &&
      curl -sf --max-time 20 http://localhost:3000/ >/dev/null; then
      echo "Deployed and healthy."
      return 0
    fi
    sleep 3
  done
  echo "Deployed, but the health check failed. See: pm2 logs"
  return 1
}

main "$@"
exit
