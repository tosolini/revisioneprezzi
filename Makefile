.PHONY: help build up down rebuild shell db-shell migrate migrate-new seed sync-indices test test-coverage lint logs restart setup trivy-scan trivy-scan-all
.DEFAULT_GOAL := help

help: ## Mostra questo elenco di comandi
	@echo "Comandi disponibili:"
	@awk 'BEGIN {FS = ":.*##"} /^[a-zA-Z0-9_-]+:.*##/ {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

rebuild: ## Ricostruisce le immagini e riavvia tutti i container
	docker compose -f docker-compose-build.yml build
	docker compose down
	docker compose up -d
build: ## Costruisce le immagini Docker
	docker compose -f docker-compose-build.yml build

up: ## Avvia i container in background
	docker compose up -d

down: ## Ferma e rimuove i container
	docker compose down

setup: up seed ## Avvia i container ed esegue il seed iniziale dei cataloghi
	@echo "=== Setup completato ==="
	@echo "API: http://localhost:8000"
	@echo "Docs: http://localhost:8000/docs"

shell: ## Apre una shell bash nel container backend
	docker compose exec backend bash

db-shell: ## Apre psql nel container del database
	docker compose exec db psql -U revuser -d revision_db

migrate: ## Applica le migrazioni Alembic (upgrade head)
	docker compose exec backend alembic upgrade head

migrate-new: ## Crea una nuova migrazione Alembic (es. make migrate-new name="descrizione")
	docker compose exec backend alembic revision --autogenerate -m "$(name)"

seed: ## Popola i cataloghi iniziali nel database
	docker compose exec backend python scripts/seed_catalogs.py

sync-indices: ## Sincronizza gli indici da file CSV (es. make sync-indices csv=percorso.csv)
	docker compose exec backend python scripts/sync_indices.py $(csv)

test: ## Esegue i test backend con pytest
	docker compose exec backend python -m pytest tests/ -v

test-istat-live: ## Esegue i test live SDMX contro esploradati.istat.it (~3.5 min)
	docker compose exec -e RUN_ISTAT_LIVE_TESTS=1 backend python -m pytest tests/test_sdmx_live.py -v -s -m istat_live

test-coverage: ## Esegue i test backend con report di coverage
	docker compose exec backend python -m pytest tests/ -v --cov=app

lint: ## Esegue il linter ruff su app/ e tests/
	docker compose exec backend ruff check app/ tests/

logs: ## Mostra i log in tempo reale del container backend
	docker compose logs -f backend

restart: ## Riavvia il container backend
	docker compose restart backend

TRIVY_OUTPUT ?= trivy-report
TRIVY_IMAGE  ?= ghcr.io/aquasecurity/trivy:0.77.0

trivy-scan: ## Scansiona le immagini Docker per vulnerabilità HIGH/CRITICAL
	@mkdir -p $(TRIVY_OUTPUT)
	@for service in backend frontend parser; do \
		echo "=== Scanning revprezzi-$$service ==="; \
		docker run --rm \
			-v /var/run/docker.sock:/var/run/docker.sock \
			-v $$HOME/.cache/trivy:/root/.cache \
			$(TRIVY_IMAGE) \
			image --severity HIGH,CRITICAL --exit-code 1 \
			revprezzi-$$service > $(TRIVY_OUTPUT)/$$service.txt 2>&1; \
		code=$$?; \
		if [ $$code -ne 0 ]; then \
			echo "⚠️  revprezzi-$$service: vulnerabilità HIGH/CRITICAL trovate"; \
		else \
			echo "✅ revprezzi-$$service: nessuna vulnerabilità HIGH/CRITICAL"; \
		fi; \
		tail -n 20 "$(TRIVY_OUTPUT)/$$service.txt"; \
	done; \
	echo "=== Report salvati in $(TRIVY_OUTPUT)/ ==="

trivy-scan-all: ## Scansiona le immagini Docker per tutte le severità e salva i report
	@mkdir -p $(TRIVY_OUTPUT)
	@for service in backend frontend parser; do \
		echo "=== Scanning revprezzi-$$service ==="; \
		docker run --rm \
			-v /var/run/docker.sock:/var/run/docker.sock \
			-v $$HOME/.cache/trivy:/root/.cache \
			$(TRIVY_IMAGE) \
			image --severity UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL \
			revprezzi-$$service 2>&1 | tee $(TRIVY_OUTPUT)/$$service.txt; \
		echo "✅ $(TRIVY_OUTPUT)/$$service.txt salvato"; \
	done; \
	echo "=== Report completi in $(TRIVY_OUTPUT)/ ==="

OMLX_URL     ?= http://host.docker.internal:9379/v1
OMLX_MODEL   ?= gemma4-e4b
OMLX_API_KEY ?=
ENABLE_OSV   ?= 1

.PHONY: review review-security review-dry review-pr

review-security: ## Controllo deterministico CVE, segreti e misconfigurazioni (Trivy fs)
	@echo "=== Trivy FS Security Scan (vuln, secret, misconfig | HIGH/CRITICAL) ==="
	@docker run --rm \
		-v "$(CURDIR):/repo:ro" \
		-v "$$HOME/.cache/trivy:/root/.cache" \
		$(TRIVY_IMAGE) \
		fs --scanners vuln,secret,misconfig \
		--severity HIGH,CRITICAL \
		--skip-dirs .venv,.venv-security,backend/.venv,frontend/node_modules,frontend/dist,trivy-report \
		--timeout 15m \
		--exit-code 2 \
		/repo; \
	code=$$?; \
	if [ $$code -eq 0 ]; then \
		echo "✅ Trivy fs: nessun problema HIGH/CRITICAL rilevato"; \
	elif [ $$code -eq 2 ]; then \
		echo "⚠️  Trivy fs: rilevate vulnerabilità HIGH/CRITICAL, segreti o misconfigurazioni"; \
	else \
		echo "⚠️  Trivy fs: errore durante la scansione (exit $$code)"; \
	fi

review: review-security ## Code review AI + controllo sicurezza/CVE in locale (senza toccare GitHub)
	docker run --rm \
		-v "$(CURDIR):/repo:ro" \
		-e OMLX_URL="$(OMLX_URL)" \
		-e OMLX_MODEL="$(OMLX_MODEL)" \
		-e ENABLE_OSV="$(ENABLE_OSV)" \
		$(if $(OMLX_API_KEY),-e OMLX_API_KEY="$(OMLX_API_KEY)") \
		local-pr-review --local

review-dry: review-security ## Anteprima della review + controllo sicurezza/CVE sulla PR aperta su GitHub
	@TOKEN="$${GITHUB_TOKEN:-$$(gh auth token 2>/dev/null)}"; \
	if [ -z "$$TOKEN" ]; then echo "Errore: imposta GITHUB_TOKEN o esegui 'gh auth login'"; exit 1; fi; \
	docker run --rm \
		-v "$(CURDIR):/repo:ro" \
		-e GITHUB_TOKEN="$$TOKEN" \
		-e OMLX_URL="$(OMLX_URL)" \
		-e OMLX_MODEL="$(OMLX_MODEL)" \
		-e ENABLE_OSV="$(ENABLE_OSV)" \
		$(if $(OMLX_API_KEY),-e OMLX_API_KEY="$(OMLX_API_KEY)") \
		local-pr-review --dry-run

review-pr: review-security ## Pubblica la review AI sulla PR aperta su GitHub (con pre-check sicurezza/CVE locale)
	@TOKEN="$${GITHUB_TOKEN:-$$(gh auth token 2>/dev/null)}"; \
	if [ -z "$$TOKEN" ]; then echo "Errore: imposta GITHUB_TOKEN o esegui 'gh auth login'"; exit 1; fi; \
	docker run --rm \
		-v "$(CURDIR):/repo:ro" \
		-e GITHUB_TOKEN="$$TOKEN" \
		-e OMLX_URL="$(OMLX_URL)" \
		-e OMLX_MODEL="$(OMLX_MODEL)" \
		-e ENABLE_OSV="$(ENABLE_OSV)" \
		$(if $(OMLX_API_KEY),-e OMLX_API_KEY="$(OMLX_API_KEY)") \
		local-pr-review
