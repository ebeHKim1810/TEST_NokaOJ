#!/usr/bin/env bash
# hkkd update | status | logs [service] | restart | backup | selftest
set -euo pipefail
APP=/opt/hkkd/app
BACKUPS=/opt/hkkd/backups
cd "$APP"
dc() { docker compose --env-file /opt/hkkd/vps.env -f deploy/docker-compose.yml "$@"; }

wait_healthy() {
  for _ in $(seq 60); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q backend)" 2>/dev/null)" = healthy ] && return 0
    sleep 2
  done
  return 1
}
release() { dc build && dc up -d --remove-orphans && wait_healthy; }

case "${1:-}" in
  deploy) release ;;
  update)
    exec 9>/run/hkkd-update.lock; flock -n 9 || { echo "Another update is running."; exit 1; }
    old=$(git rev-parse HEAD)
    git pull --ff-only
    if release; then
      echo "OK: now running $(git log -1 --format='%h %s')"
      docker image prune -f >/dev/null
    else
      echo "FAILED. Rolling back to $old" >&2
      dc logs --tail 40 backend >&2 || true
      git reset --keep "$old"
      release && echo "Rolled back; the previous version is running." >&2
      exit 1
    fi ;;
  status) dc ps; free -h; df -h / ;;
  logs) shift; dc logs -f --tail 200 "$@" ;;
  restart) dc restart; wait_healthy && echo OK ;;
  backup)
    umask 077; mkdir -p "$BACKUPS"
    out="$BACKUPS/db_$(date +%Y%m%d_%H%M%S).sql.gz"
    dc run --rm -T backup | gzip > "$out.tmp"
    mv "$out.tmp" "$out"
    find "$BACKUPS" -name 'db_*.sql.gz' -mtime +14 -delete
    echo "Saved $out" ;;
  selftest) dc exec -T runner python /app/selftest.py ;;
  *) sed -n 2p "$0"; exit 2 ;;
esac
