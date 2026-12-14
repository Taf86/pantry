CREATE TABLE "ai_usage" (
	"tenant_id" text,
	"day" date,
	"count" integer NOT NULL,
	CONSTRAINT "ai_usage_pkey" PRIMARY KEY("tenant_id","day"),
	CONSTRAINT "ai_usage_count_check" CHECK ("count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "list_items" ADD COLUMN "ai_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_list_items_unresolved" ON "list_items" ("created_at") WHERE "resolution" IN ('pending', 'failed');--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;