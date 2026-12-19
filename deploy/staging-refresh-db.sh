#!/bin/sh
# Staging only (~/production-tracker-dev, DEPLOY_ENV=staging in .env): replace its database with a copy of
# production's. By hand on reports-vm, in the staging checkout: sh deploy/staging-refresh-db.sh
# PROD_DIR=<production checkout> if it is not ~/production-tracker.
#
# Production is only read (pg_dump from its db container). The staging app stops, its database is dropped
# and restored from the dump, and the backend migrates the copy to the staging commit when it starts again.
# Everything done on staging since the last refresh is gone. Before the first staging deploy there are no
# staging images yet: then only the database is filled, and the first deploy starts the app on it.
#
# All in one function: sh reads a script as it runs, and a deploy's git checkout may rewrite this file.
refresh() {
  set -eu
  cd "$(dirname "$0")/.."

  env=$(sed -n 's/^DEPLOY_ENV=//p' .env | tail -n 1 | tr -d "\"' ")
  if [ "$env" != staging ]; then
    echo "not the staging checkout (.env has no DEPLOY_ENV=staging): nothing done" >&2
    return 1
  fi
  prod=${PROD_DIR:-$HOME/production-tracker}
  if [ "$(cd "$prod" && pwd -P)" = "$(pwd -P)" ]; then
    echo "PROD_DIR is this checkout: nothing done" >&2
    return 1
  fi

  # No deploy of either stack meanwhile (deploy/update.sh takes the same lock).
  exec 9> "$HOME/.production-tracker-deploy.lock"
  flock -w 900 9 || { echo "a deploy is still running after 15 minutes" >&2; return 1; }

  export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.staging.yml
  mkdir -p .deploy
  dump=.deploy/production.dump
  trap 'rm -f "$dump.part" "$dump"' EXIT

  echo "$(date -u +%FT%TZ) pg_dump of production ($prod)"
  (cd "$prod" && COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml \
    docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc') > "$dump.part"
  mv "$dump.part" "$dump"
  echo "$(date -u +%FT%TZ) dump $(du -h "$dump" | cut -f1), restoring into staging"

  docker compose stop backend frontend
  docker compose up -d --wait db
  docker compose exec -T db sh -c \
    'dropdb -U "$POSTGRES_USER" --if-exists --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
  docker compose exec -T db sh -c \
    'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-acl --exit-on-error' < "$dump"

  if docker image inspect ghcr.io/wooden-ships-knits/production-tracker-backend:deployed-staging > /dev/null 2>&1; then
    docker compose up -d --wait --wait-timeout 300
    echo "$(date -u +%FT%TZ) staging runs on a copy of production"
  else
    echo "$(date -u +%FT%TZ) database filled; no staging images yet: the first deploy starts the app"
  fi
}

refresh "$@"
exit
