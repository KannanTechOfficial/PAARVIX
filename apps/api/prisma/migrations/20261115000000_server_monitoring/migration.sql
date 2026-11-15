-- Server monitoring: alert waiting period and website checks. Adds only; no data is changed or dropped.

-- AlterTable
ALTER TABLE "alert_rules" ADD COLUMN "for_minutes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "pending_since" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "website_checks" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "interval_seconds" INTEGER NOT NULL DEFAULT 60,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "next_run_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "website_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_check_results" (
    "id" TEXT NOT NULL,
    "check_id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "up" BOOLEAN NOT NULL,
    "status_code" INTEGER,
    "latency_ms" INTEGER,
    "tls_expires_at" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "website_check_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "website_checks_enabled_next_run_at_idx" ON "website_checks"("enabled", "next_run_at");

-- CreateIndex
CREATE INDEX "website_check_results_check_id_at_idx" ON "website_check_results"("check_id", "at");

-- CreateIndex
CREATE INDEX "website_check_results_at_idx" ON "website_check_results"("at");

-- AddForeignKey
ALTER TABLE "website_check_results" ADD CONSTRAINT "website_check_results_check_id_fkey" FOREIGN KEY ("check_id") REFERENCES "website_checks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
