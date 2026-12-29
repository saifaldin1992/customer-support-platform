# Phase 3 - Step 4: Deployment + Proof Pack
# This pack does NOT claim proofs are done. It gives exact commands to run them on real infra.

## 1. Local PostgreSQL with replica (Docker)
# docker compose -f docker-compose.yml up -d
# Primary: localhost:5432, Replica: localhost:5433

## 2. Run migrations
# psql -h localhost -U postgres -d support -f 01_schema.sql
# psql -h localhost -U postgres -d support -f 02_rls.sql

## 3. Run proofs in order
# psql -h localhost -U postgres -d support -f proofs/01_57014.sql
# psql -h localhost -U postgres -d support -f proofs/02_25P04.sql
# psql -h localhost -U postgres -d support -f proofs/03_audit_commit_failure.sql
# psql -h localhost -U postgres -d support -f proofs/04_sync_replica.sql
# Each proof must print PASS and leave NO partial data.

## 4. GitHub
# GitHub linking cannot be done from this chat alone - it needs your repo + auth.
# Steps:
# 1. Create repo on GitHub (private recommended), e.g. customer-support-platform
# 2. git init && git add phase3/ && git commit -m "Phase 3: foundation + app layer"
# 3. git remote add origin https://github.com/<you>/customer-support-platform.git
# 4. git push -u origin main
# 5. Add CI: .github/workflows/acceptance.yml runs ACCEPTANCE_TESTS.md against ephemeral Postgres
# Give me the repo name/URL and I will prepare exact push commands + CI file.
