#!/bin/sh
# Deploy on reports-vm: main's latest commit once CI built its images (.github/workflows/ci.yml).
# Run by cron every 2 minutes (README.md, "Deploy ke reports-vm"):
#
#   */2 * * * * sh $HOME/production-tracker/deploy/update.sh >> $HOME/production-tracker/deploy.log 2>&1
#
# Nothing to do while main's commit is deployed or its images are not in GHCR yet (CI still running, or red).
# Otherwise: pg_dump into backups/, the checkout moves to that commit, its images become :deployed, and
# `docker compose up` starts them (the backend migrates on start). A failed deploy is not tried again each
# run: push a fix, or rm .deploy/failed to retry. DEPLOY_PIN=<commit> in .env deploys that commit instead of
# main (a rollback); remove it to follow main again.
#
# All in one function: sh reads a script as it runs, and the git checkout below may rewrite this file.
deploy() {
  set -eu
  cd "$(dirname "$0")/.."
  mkdir -p .deploy backups
  exec 9> .deploy/lock
  flock -n 9 || return 0

  export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
  repo=ghcr.io/wooden-ships-knits/production-tracker

  pin=$(sed -n 's/^DEPLOY_PIN=//p' .env | tail -n 1 | tr -d "\"' ")
  git fetch -q origin main
  target=$(git rev-parse --verify "${pin:-origin/main}^{commit}")
  [ "$target" = "$(cat .deploy/deployed 2>/dev/null || true)" ] && return 0
  [ "$target" = "$(cat .deploy/failed 2>/dev/null || true)" ] && return 0

  # The images exist only once CI passed for this commit; until then, the next run looks again.
  docker pull -q "$repo-backend:$target" > /dev/null 2>&1 || return 0
  docker pull -q "$repo-frontend:$target" > /dev/null 2>&1 || return 0

  echo "$(date -u +%FT%TZ) deploy $target${pin:+ (DEPLOY_PIN)}"
  echo "$target" > .deploy/failed # removed below once it is up

  if [ -n "$(docker compose ps -q --status running db)" ]; then
    f=backups/pre-deploy-$(date -u +%Y%m%d-%H%M)-$(echo "$target" | cut -c1-7).dump
    if ! docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$f.part"; then
      rm -f "$f.part"
      echo "$(date -u +%FT%TZ) pg_dump FAILED, deploy stopped" >&2
      return 1
    fi
    mv "$f.part" "$f"
    echo "$(date -u +%FT%TZ) backup: $f"
    find backups -name 'pre-deploy-*.dump' -mtime +14 -delete
  fi

  git checkout -q -B main "$target"
  docker tag "$repo-backend:$target" "$repo-backend:deployed"
  docker tag "$repo-frontend:$target" "$repo-frontend:deployed"
  docker compose up -d --wait --wait-timeout 300 --remove-orphans

  echo "$target" > .deploy/deployed
  rm -f .deploy/failed
  echo "$(date -u +%FT%TZ) deployed $target"

  # Only :deployed and this commit's tag stay on the VM (disk is tight); a rollback pulls again.
  for r in "$repo-backend" "$repo-frontend"; do
    docker image ls "$r" --format '{{.Tag}}' | while read -r t; do
      [ "$t" = deployed ] || [ "$t" = "$target" ] || docker image rm "$r:$t" > /dev/null 2>&1 || true
    done
  done
}

deploy "$@"
exit
