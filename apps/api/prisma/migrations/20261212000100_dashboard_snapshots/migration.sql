-- Dashboard snapshots: a frozen copy of a dashboard and its data. Add-only: one new table and one new
-- nullable column on share_links (a share link that opens a snapshot instead of the live dashboard).
-- The data column holds gzip-compressed JSON, kept apart from the dashboards table.

-- CreateTable
CREATE TABLE "dashboard_snapshots" (
    "id" TEXT NOT NULL,
    "dashboard_id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "config" JSONB NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "data" BYTEA NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "warnings" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3),
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_snapshots_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "share_links" ADD COLUMN "snapshot_id" TEXT;

-- CreateIndex
CREATE INDEX "dashboard_snapshots_dashboard_id_idx" ON "dashboard_snapshots"("dashboard_id");

-- CreateIndex
CREATE INDEX "dashboard_snapshots_expires_at_idx" ON "dashboard_snapshots"("expires_at");

-- CreateIndex
CREATE INDEX "share_links_snapshot_id_idx" ON "share_links"("snapshot_id");

-- AddForeignKey
ALTER TABLE "dashboard_snapshots" ADD CONSTRAINT "dashboard_snapshots_dashboard_id_fkey" FOREIGN KEY ("dashboard_id") REFERENCES "dashboards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dashboard_snapshots" ADD CONSTRAINT "dashboard_snapshots_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "dashboard_snapshots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
