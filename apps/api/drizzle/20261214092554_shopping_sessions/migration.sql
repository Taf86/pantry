CREATE TABLE "shopping_sessions" (
	"id" text PRIMARY KEY,
	"tenant_id" text NOT NULL,
	"list_id" text NOT NULL,
	"user_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"ended_by" text,
	CONSTRAINT "shopping_sessions_end_reason_check" CHECK ("end_reason" IS NULL OR "end_reason" IN ('completed', 'expired', 'interrupted', 'revoked')),
	CONSTRAINT "shopping_sessions_ended_check" CHECK (("ended_at" IS NULL) = ("end_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "list_items" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "list_items" ADD COLUMN "checked_by" text;--> statement-breakpoint
ALTER TABLE "list_items" ADD COLUMN "checked_session_id" text;--> statement-breakpoint
CREATE INDEX "idx_list_items_checked" ON "list_items" ("list_id") WHERE "checked_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "shopping_sessions_active_list_unique" ON "shopping_sessions" ("list_id") WHERE "ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_shopping_sessions_user" ON "shopping_sessions" ("user_id");--> statement-breakpoint
CREATE INDEX "idx_shopping_sessions_idle" ON "shopping_sessions" ("last_seen_at") WHERE "ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_shopping_sessions_ended" ON "shopping_sessions" ("ended_at");--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_checked_by_users_id_fkey" FOREIGN KEY ("checked_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_checked_session_id_shopping_sessions_id_fkey" FOREIGN KEY ("checked_session_id") REFERENCES "shopping_sessions"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "shopping_sessions" ADD CONSTRAINT "shopping_sessions_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "shopping_sessions" ADD CONSTRAINT "shopping_sessions_ended_by_users_id_fkey" FOREIGN KEY ("ended_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "shopping_sessions" ADD CONSTRAINT "shopping_sessions_list_tenant_lists_fkey" FOREIGN KEY ("list_id","tenant_id") REFERENCES "lists"("id","tenant_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "shopping_sessions" ADD CONSTRAINT "shopping_sessions_user_tenant_users_fkey" FOREIGN KEY ("user_id","tenant_id") REFERENCES "users"("id","tenant_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_checked_check" CHECK ("checked_at" IS NOT NULL OR ("checked_by" IS NULL AND "checked_session_id" IS NULL));