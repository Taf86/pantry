CREATE TABLE "purchased_items" (
	"id" text PRIMARY KEY,
	"tenant_id" text NOT NULL,
	"session_id" text NOT NULL,
	"list_id" text NOT NULL,
	"name" text NOT NULL,
	"category_code" text,
	"quantity" numeric(10,3),
	"unit_code" text,
	"note" text,
	"purchased_at" timestamp with time zone NOT NULL,
	CONSTRAINT "purchased_items_quantity_check" CHECK ("quantity" IS NULL OR ("quantity" > 0 AND "quantity" <= 1000000)),
	CONSTRAINT "purchased_items_unit_quantity_check" CHECK ("unit_code" IS NULL OR "quantity" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX "idx_purchased_items_session" ON "purchased_items" ("session_id");--> statement-breakpoint
CREATE INDEX "idx_purchased_items_list" ON "purchased_items" ("list_id");--> statement-breakpoint
CREATE INDEX "idx_shopping_sessions_list" ON "shopping_sessions" ("list_id");--> statement-breakpoint
ALTER TABLE "purchased_items" ADD CONSTRAINT "purchased_items_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "purchased_items" ADD CONSTRAINT "purchased_items_session_id_shopping_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "shopping_sessions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "purchased_items" ADD CONSTRAINT "purchased_items_category_code_categories_code_fkey" FOREIGN KEY ("category_code") REFERENCES "categories"("code");--> statement-breakpoint
ALTER TABLE "purchased_items" ADD CONSTRAINT "purchased_items_unit_code_units_code_fkey" FOREIGN KEY ("unit_code") REFERENCES "units"("code");--> statement-breakpoint
ALTER TABLE "purchased_items" ADD CONSTRAINT "purchased_items_list_tenant_lists_fkey" FOREIGN KEY ("list_id","tenant_id") REFERENCES "lists"("id","tenant_id") ON DELETE CASCADE;