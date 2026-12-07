COMPOSE      := docker compose
COMPOSE_DEV  := docker compose -f docker-compose.yml -f docker-compose.dev.yml

.PHONY: dev up down seed reset-db test test-backend test-frontend lint lint-backend lint-frontend fmt simulate logs

.env:
	cp .env.example .env

dev: .env       ## Hot-reload stack: Vite on :5190, API on :8040
	$(COMPOSE_DEV) up --build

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
