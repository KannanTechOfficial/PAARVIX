-- Query result cache: how long each data source keeps answers. Adds one column only; 0 (the default) means off.

-- AlterTable
ALTER TABLE "datasources" ADD COLUMN "cache_ttl_seconds" INTEGER NOT NULL DEFAULT 0;
