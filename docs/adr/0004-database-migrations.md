# ADR 0004: Reviewed database migrations instead of `db push`

- Status: Accepted
- Date: 2026-11-15

## Context

Until now every start (dev.sh, install.sh, the Docker image, `paarvix migrate`) ran `prisma db push`, and the Docker image and install.sh ran it with `--accept-data-loss`. That compares the schema with the live database and changes the database to match, with no record of what changed. On a client's server an upgrade that renames or removes a column could silently drop data.

## Decision

- Schema changes ship as SQL files in `apps/api/prisma/migrations/`, reviewed in the pull request like code.
- `0_init` is the baseline: the whole schema as of 2026-11-15.
- Every start path runs `scripts/db-migrate.sh`. It runs `prisma migrate deploy`, which applies only migrations not yet applied and stops on the first failure.
- Databases created before this change (by `db push`) have the tables but no `_prisma_migrations` record. The script detects this once, marks them as at `0_init`, then upgrades them normally.
- `--accept-data-loss` is gone everywhere.

## How to change the schema

1. Edit `apps/api/prisma/schema.prisma`.
2. With the dev database running: `npx prisma migrate dev --name short_description` from the repo root. This writes a new folder under `migrations/` and applies it to your dev database.
3. Read the generated SQL. If it drops or rewrites data, write the data-preserving steps by hand in that file.
4. Commit the schema and the migration folder together.

## Consequences

- Upgrades on client servers are predictable and can be reviewed.
- A contributor must remember step 2; a schema change without a migration fails at start on a fresh database because the tables won't match the generated client.
