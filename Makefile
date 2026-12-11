COMPOSE_LOCAL := docker compose -f deploy/docker-compose.local.yml

# The container writes public/app.css as this user.
export HOST_UID := $(shell id -u)
export HOST_GID := $(shell id -g)

.DEFAULT_GOAL := help

.PHONY: help
help: ## Mostra aquesta ajuda
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

# --- Provar-ho en local amb Docker -----------------------------------------

.PHONY: dev
dev: ## Usa http://localhost:8080; l'arrenca nomes si el port es lliure
	@./scripts/local-instance.sh

.PHONY: up
up: ## Arrenca l'aplicacio a http://localhost:8080
	@cid=$$($(COMPOSE_LOCAL) ps -aq db 2>/dev/null || true); \
	publish=""; \
	if [ -n "$$cid" ]; then \
		publish=$$(docker inspect -f '{{with index .HostConfig.PortBindings "5432/tcp"}}{{(index . 0).HostPort}}{{end}}' $$cid 2>/dev/null || true); \
	fi; \
	if [ -z "$$publish" ]; then \
		if ss -ltn | grep -Eq '127\.0\.0\.1:5432([^0-9]|$$)'; then \
			publish=5433; \
		else \
			publish=5432; \
		fi; \
	fi; \
	if [ "$$publish" != "5432" ]; then \
		echo "El 5432 esta ocupat. La base de dades queda a 127.0.0.1:$$publish"; \
	fi; \
	POSTGRES_PUBLISH=$$publish $(COMPOSE_LOCAL) up -d --build; \
	echo "Esperant que l'aplicacio estigui a punt…"; \
	i=0; until curl -fsS --max-time 2 http://127.0.0.1:8080/salut >/dev/null 2>&1; do \
		i=$$((i + 1)); \
		if [ "$$i" -ge 90 ]; then \
			echo "No ha respost a http://localhost:8080/salut. Mira: make logs" >&2; \
			exit 1; \
		fi; \
		sleep 2; \
	done; \
	echo "Llest: http://localhost:8080"; \
	echo "Entra amb demo@exemple.cat / comptabilitat"

.PHONY: demo
demo: ## Omple la base de dades amb moviments d'exemple
	$(COMPOSE_LOCAL) exec app bun run cli demo

.PHONY: usuari
usuari: ## Crea un usuari administrador (EMAIL=... PASSWORD=...)
	$(COMPOSE_LOCAL) exec app bun run cli crea-usuari \
		--email "$(EMAIL)" --password "$(PASSWORD)" --admin

.PHONY: logs
logs: ## Segueix els registres de l'aplicacio
	$(COMPOSE_LOCAL) logs -f app

.PHONY: shell
shell: ## Obre una consola de PostgreSQL
	$(COMPOSE_LOCAL) exec db psql -U comptabilitat -d comptabilitat

.PHONY: down
down: ## Atura l'aplicacio i conserva les dades
	$(COMPOSE_LOCAL) down

.PHONY: clean
clean: ## Atura l'aplicacio i ESBORRA les dades
	$(COMPOSE_LOCAL) down -v

# --- Desenvolupament --------------------------------------------------------

.PHONY: install
install: ## Instal·la les dependencies
	bun install

.PHONY: test
test: ## Passa les proves (cal un PostgreSQL accessible)
	bun test

.PHONY: typecheck
typecheck: ## Comprova els tipus, en mode estricte
	bun run typecheck

.PHONY: css
css: ## Compila el full d'estil a public/app.css
	bun run css

# --- Base de dades ----------------------------------------------------------

.PHONY: migracions
migracions: ## Genera una migracio a partir dels canvis a src/db/schema/
	bun run db:generate

.PHONY: migra
migra: ## Aplica les migracions pendents
	bun run db:migrate

.PHONY: comprova-esquema
comprova-esquema: ## Compara src/db/schema/ amb la base de dades viva
	bun run db:pull
