COMPOSE      := docker compose
COMPOSE_DEV  := docker compose -f docker-compose.yml -f docker-compose.dev.yml
# With a local certificate (make certs), make dev also serves https://<laptop-ip>:8443 (phones, other computers).
ifneq ($(wildcard data/local/certs/tracker.pem),)
COMPOSE_DEV  += -f docker-compose.dev-https.yml
endif

.PHONY: dev dev-bg dev-prod dev-demo dev-demo-reset up down seed reset-db test test-backend test-frontend lint lint-backend lint-frontend fmt simulate logs phone certs

.env:
	cp .env.example .env

dev: .env       ## Hot-reload stack: Vite on :5190, API on :8040 (+ HTTPS :8443 with make certs)
	$(COMPOSE_DEV) up --build

dev-bg: .env    ## Same as dev, in the background
	$(COMPOSE_DEV) up --build -d --wait

dev-prod: .env  ## Same as dev-bg, on the PRODUCTION database (tunnel; needs PROD_POSTGRES_PASSWORD). Writes are real
	$(COMPOSE_DEV) -f docker-compose.prod-db.yml -f docker-compose.dev-prod-db.yml up --build -d --wait

# The demo bar (spec 2026-12-21-demo-bar-design.md) runs only on a database with this marker.
DEMO_DB_SQL := INSERT INTO settings (key, value) VALUES ('demo_database', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'

dev-demo: .env  ## Same as dev-bg on tracker_demo (a marked copy of tracker, made once), with the demo bar
	$(COMPOSE_DEV) up -d --wait db
	@# A dump, not createdb -T: that needs nobody else connected to the local database. The search_path line
	@# as in deploy/staging-refresh-db.sh (generated columns call so_key / norm_text without their schema).
	@if ! $(COMPOSE_DEV) exec -T db sh -c 'psql -U "$$POSTGRES_USER" -d tracker_demo -Atc "SELECT 1"' > /dev/null 2>&1; then \
	  echo "tracker_demo: a copy of the local database"; \
	  $(COMPOSE_DEV) exec -T db sh -c 'set -o pipefail; createdb -U "$$POSTGRES_USER" tracker_demo && \
	    pg_dump -U "$$POSTGRES_USER" -d "$$POSTGRES_DB" --no-owner --no-acl | \
	    sed "s/^SELECT pg_catalog.set_config(.search_path., .., false);\$$/SET search_path = public, pg_catalog;/" | \
	    psql -X -q -v ON_ERROR_STOP=1 --single-transaction -U "$$POSTGRES_USER" -d tracker_demo' \
	  || { $(COMPOSE_DEV) exec -T db sh -c 'dropdb -U "$$POSTGRES_USER" --if-exists tracker_demo'; exit 1; }; \
	fi
	echo "$(DEMO_DB_SQL)" | $(COMPOSE_DEV) exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$$POSTGRES_USER" -d tracker_demo'
	$(COMPOSE_DEV) -f docker-compose.dev-demo.yml up --build -d --wait backend frontend

dev-demo-reset: .env  ## tracker_demo copied again from the local database (every demo change gone), then dev-demo
	$(COMPOSE_DEV) stop backend
	$(COMPOSE_DEV) exec -T db sh -c 'dropdb -U "$$POSTGRES_USER" --if-exists --force tracker_demo'
	$(MAKE) dev-demo

up: .env        ## Production-style stack (nginx) on :8098
	$(COMPOSE) up --build -d --wait

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f --tail=100

seed: .env      ## Demo data (idempotent)
	$(COMPOSE) up -d --wait db backend
	$(COMPOSE) exec backend python -m app.seed demo

reset-db: .env  ## Wipe the database volume and migrate again
	$(COMPOSE) down -v
	$(COMPOSE) up -d --build --wait db backend

test: test-backend test-frontend

test-backend: .env  ## pytest against a real Postgres (database tracker_test in the db container)
	$(COMPOSE_DEV) up -d --wait db
	$(COMPOSE_DEV) run --rm --no-deps --build backend pytest $(ARGS)

test-frontend:
	cd frontend && npm run test

lint: lint-backend lint-frontend

lint-backend: .env
	$(COMPOSE_DEV) run --rm --no-deps --build backend sh -c "ruff check . && ruff format --check . && mypy app tests"

fmt: .env       ## Auto-format and auto-fix the backend
	$(COMPOSE_DEV) run --rm --no-deps backend sh -c "ruff format . && ruff check --fix ."

lint-frontend:
	cd frontend && npm run lint && npm run build

simulate: .env  ## Scan -> SSE latency check against the running stack (make up && make seed first)
	$(COMPOSE) exec backend python -m scripts.simulate_scans --base http://localhost:8000 $(ARGS)

phone:          ## Android phone on USB (adb): http://localhost:8098/scan on the phone opens this stack, camera allowed
	adb reverse tcp:8098 tcp:8098
	adb reverse tcp:5190 tcp:5190

IP ?= $(shell ipconfig getifaddr en0 2>/dev/null)
certs:          ## Local HTTPS certificate for phones on the Wi-Fi (mkcert): make certs [IP=192.168.x.y]
	@test -n "$(IP)" || (echo "No IP found; run: make certs IP=<laptop-ip>" && exit 1)
	mkdir -p data/local/certs
	mkcert -cert-file data/local/certs/tracker.pem -key-file data/local/certs/tracker-key.pem $(IP) localhost 127.0.0.1
	@echo "Phone: install $$(mkcert -CAROOT)/rootCA.pem as a CA certificate, then open https://$(IP):8443/hp"
