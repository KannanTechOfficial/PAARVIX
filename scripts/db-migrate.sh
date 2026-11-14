#!/bin/sh
# Paarvix — See your data clearly.
# Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
# Licensed under the GNU Affero General Public License v3.0. See LICENSE.
# Commercial licenses: support@kannantech.com
#
# Brings the app database up to date with the reviewed SQL files in
# apps/api/prisma/migrations. Never drops data on its own: a migration that
# fails stops here and leaves the database as it was.
#
# Installs made before migrations existed (they used `prisma db push`) already
# have the 0_init tables. They are marked as at 0_init once, then upgraded
# normally.
set -eu
cd "$(dirname "$0")/.."
PRISMA=./node_modules/.bin/prisma

has_tables=$(node -e '
const { Client } = require("pg");
const c = new Client({ connectionString: process.env.DATABASE_URL });
c.connect()
  .then(() => c.query(`select
      to_regclass($$public._prisma_migrations$$) is not null as tracked,
      to_regclass($$public.users$$) is not null as existing`))
  .then((r) => { const x = r.rows[0]; console.log(x.tracked ? "tracked" : x.existing ? "untracked" : "empty"); return c.end(); })
  .catch((e) => { console.error(e.message); process.exit(1); });
')

if [ "$has_tables" = "untracked" ]; then
  echo "Existing database from before migrations: recording it as 0_init"
  $PRISMA migrate resolve --applied 0_init >/dev/null
fi

$PRISMA migrate deploy
