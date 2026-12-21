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
  # pg_restore runs with an empty search_path, and make_order_key (migration 0005) calls so_key / norm_text
  # without their schema: restoring the generated columns of orders and products fails with "function
  # so_key(text) does not exist". So the dump goes through psql as SQL, with search_path = public, in one
  # transaction (all or nothing).
  docker compose exec -T db sh -c 'set -o pipefail
    pg_restore --no-owner --no-acl -f - |
      sed "s/^SELECT pg_catalog.set_config(.search_path., .., false);\$/SET search_path = public, pg_catalog;/" |
      psql -X -q -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$dump"
  # The demo bar may run on this copy (spec 2026-12-21-demo-bar-design.md), with DEMO_TOOLS=true in .env.
  # Production's database never gets this key: only this script and make dev-demo write it.
  echo "INSERT INTO settings (key, value) VALUES ('demo_database', 'true')
    ON CONFLICT (key) DO UPDATE SET value = 'true';" |
    docker compose exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

  if docker image inspect ghcr.io/wooden-ships-knits/production-tracker-backend:deployed-staging > /dev/null 2>&1; then
    docker compose up -d --wait --wait-timeout 300
    echo "$(date -u +%FT%TZ) staging runs on a copy of production"
  else
    echo "$(date -u +%FT%TZ) database filled; no staging images yet: the first deploy starts the app"
  fi
}

refresh "$@"
exit
