#!/bin/sh
# Deploy on reports-vm: main's latest commit, with the images CI built for it (.github/workflows/ci.yml).
# The workflow's deploy job runs this over SSH after every push to main; its key can run nothing else
# (README.md, "Deploy ke reports-vm"). By hand on the VM: sh deploy/update.sh
#
# DEPLOY_ENV=staging in .env makes this checkout the staging stack (~/production-tracker-dev, README.md,
# "Staging di reports-vm"): it follows the branch dev instead of main (deploy-staging job), runs as its own
# compose project (docker-compose.staging.yml), tags its images :deployed-staging and makes no pg_dump first.
#
# pg_dump into backups/, the checkout moves to that commit, its images become :deployed, and
# `docker compose up` starts them (the backend migrates on start). Nothing to do when that commit is
# deployed already. Any failure exits non-zero, so the deploy job is red; "Re-run failed jobs" or running
# this again retries. DEPLOY_PIN=<commit> in .env deploys that commit instead of main (a rollback); remove
# it to follow main again.
#
# All in one function: sh reads a script as it runs, and the git checkout below may rewrite this file.
deploy() {
  set -eu
  cd "$(dirname "$0")/.."
  mkdir -p .deploy backups
  # One deploy at a time, production and staging together: they share this Docker, and one's image clean-up
  # below must not untag what the other has just pulled. Wait for the other one: nothing runs this again
  # later, so giving up would skip a commit.
  exec 9> "$HOME/.production-tracker-deploy.lock"
  flock -w 900 9 || { echo "another deploy is still running after 15 minutes" >&2; return 1; }

  env=$(sed -n 's/^DEPLOY_ENV=//p' .env | tail -n 1 | tr -d "\"' ")
  case "$env" in
    '' | production)
      branch=main tag=deployed
      export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml ;;
    staging)
      branch=dev tag=deployed-staging
      export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.staging.yml ;;
    *)
      echo "DEPLOY_ENV=$env in .env: production or staging" >&2
      return 1 ;;
  esac
  # FCL / AIR on /st5 reads web-apps' Salesforce copy: the backend joins its network, only when .env says
  # where it is (docker-compose.warehouse.yml; an external network that is not there stops `up`).
  if [ -n "$(sed -n 's/^SALESFORCE_DATABASE_URL=//p' .env | tail -n 1 | tr -d "\"' ")" ]; then
    COMPOSE_FILE=$COMPOSE_FILE:docker-compose.warehouse.yml
  fi
  repo=ghcr.io/wooden-ships-knits/production-tracker

  # The commit the deploy job built, sent as its SSH command. Only compared, never run.
  built=${SSH_ORIGINAL_COMMAND:-}
  pin=$(sed -n 's/^DEPLOY_PIN=//p' .env | tail -n 1 | tr -d "\"' ")
  git fetch -q origin "$branch"
  target=$(git rev-parse --verify "${pin:-origin/$branch}^{commit}")
  if [ "$target" = "$(cat .deploy/deployed 2>/dev/null || true)" ]; then
    echo "$(date -u +%FT%TZ) $target is already deployed${pin:+ (DEPLOY_PIN)}"
    return 0
  fi

  for name in backend frontend; do
    docker pull -q "$repo-$name:$target" && continue
    if [ -z "$pin" ] && [ -n "$built" ] && [ "$built" != "$target" ]; then
      echo "$branch moved on to $target, its images are not built yet: its own CI run deploys it"
      return 0
    fi
    echo "$(date -u +%FT%TZ) cannot pull $repo-$name:$target, deploy stopped" >&2
    return 1
  done

  echo "$(date -u +%FT%TZ) deploy $target${pin:+ (DEPLOY_PIN)}${env:+ ($env)}"

  # Staging's data is a copy of production, thrown away at every refresh: no dump (disk is tight).
  if [ "$branch" = main ] && [ -n "$(docker compose ps -q --status running db)" ]; then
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

  # From here the old commit no longer runs as it was: if this fails, a DEPLOY_PIN back to it must deploy.
  rm -f .deploy/deployed
  git checkout -q -B "$branch" "$target"
  docker tag "$repo-backend:$target" "$repo-backend:$tag"
  docker tag "$repo-frontend:$target" "$repo-frontend:$tag"
  docker compose up -d --wait --wait-timeout 300 --remove-orphans

  echo "$target" > .deploy/deployed
  echo "$(date -u +%FT%TZ) deployed $target"

  # Only the :deployed* tags (production's and staging's) and this commit's tag stay on the VM (disk is
  # tight); a rollback pulls again.
  for r in "$repo-backend" "$repo-frontend"; do
    docker image ls "$r" --format '{{.Tag}}' | while read -r t; do
      case "$t" in deployed*) continue ;; esac
      [ "$t" = "$target" ] || docker image rm "$r:$t" > /dev/null 2>&1 || true
    done
  done
}

deploy "$@"
exit
