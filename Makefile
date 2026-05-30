# econgame — common developer tasks
# Run `make` or `make help` to see available targets.

# ----- pretty colors -----
CYAN   := \033[36m
BOLD   := \033[1m
DIM    := \033[2m
RESET  := \033[0m

.DEFAULT_GOAL := help

help: ## Show this help
	@printf "$(BOLD)econgame$(RESET) $(DIM)— available make targets$(RESET)\n\n"
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| sort \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  $(CYAN)%-12s$(RESET) %s\n", $$1, $$2}'
	@printf "\n"
.PHONY: help

install: ## Install dependencies
	npm install
.PHONY: install

start: install ## Start the dev server (Vite)
	npm run dev
.PHONY: start

dev: start ## Alias for start
.PHONY: dev

build: ## Build for production
	npm run build
.PHONY: build

preview: build ## Preview the production build
	npm run preview
.PHONY: preview

test: ## Run the test suite once
	npm test
.PHONY: test

test-watch: ## Run tests in watch mode
	npm run test:watch
.PHONY: test-watch

typecheck: ## Type-check without emitting
	npm run typecheck
.PHONY: typecheck

clean: ## Remove build artifacts
	rm -rf dist
.PHONY: clean
