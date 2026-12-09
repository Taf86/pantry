CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE "list_items" (
	"id" text PRIMARY KEY,
	"tenant_id" text NOT NULL,
	"list_id" text NOT NULL,
	"raw_text" text NOT NULL,
	"product_id" text,
	"quantity" numeric(10,3),
	"unit_code" text,
	"note" text,
	"resolution" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "list_items_resolution_check" CHECK ("resolution" IN ('pending', 'resolved', 'failed', 'manual')),
	CONSTRAINT "list_items_quantity_check" CHECK ("quantity" IS NULL OR ("quantity" > 0 AND "quantity" <= 1000000)),
	CONSTRAINT "list_items_unit_quantity_check" CHECK ("unit_code" IS NULL OR "quantity" IS NOT NULL),
	CONSTRAINT "list_items_resolution_product_check" CHECK (("resolution" IN ('resolved', 'manual')) = ("product_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "product_aliases" (
	"tenant_id" text,
	"normalized_text" text,
	"product_id" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_aliases_pkey" PRIMARY KEY("tenant_id","normalized_text"),
	CONSTRAINT "product_aliases_source_check" CHECK ("source" IN ('exact', 'ai', 'user_correction'))
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" text PRIMARY KEY,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"category_code" text,
	"last_quantity" numeric(10,3),
	"last_unit_code" text,
	"origin" text NOT NULL,
	"use_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_id_tenant_unique" UNIQUE("id","tenant_id"),
	CONSTRAINT "products_tenant_normalized_name_unique" UNIQUE("tenant_id","normalized_name"),
	CONSTRAINT "products_origin_check" CHECK ("origin" IN ('user', 'ai')),
	CONSTRAINT "products_last_quantity_check" CHECK ("last_quantity" IS NULL OR ("last_quantity" > 0 AND "last_quantity" <= 1000000)),
	CONSTRAINT "products_last_unit_quantity_check" CHECK ("last_unit_code" IS NULL OR "last_quantity" IS NOT NULL),
	CONSTRAINT "products_use_count_check" CHECK ("use_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "idx_list_items_list" ON "list_items" ("list_id");--> statement-breakpoint
CREATE INDEX "idx_list_items_product" ON "list_items" ("product_id");--> statement-breakpoint
CREATE INDEX "idx_product_aliases_product" ON "product_aliases" ("product_id");--> statement-breakpoint
CREATE INDEX "idx_products_normalized_name_trgm" ON "products" USING gin ("normalized_name" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_unit_code_units_code_fkey" FOREIGN KEY ("unit_code") REFERENCES "units"("code");--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_list_tenant_lists_fkey" FOREIGN KEY ("list_id","tenant_id") REFERENCES "lists"("id","tenant_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "list_items" ADD CONSTRAINT "list_items_product_tenant_products_fkey" FOREIGN KEY ("product_id","tenant_id") REFERENCES "products"("id","tenant_id");--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_product_tenant_products_fkey" FOREIGN KEY ("product_id","tenant_id") REFERENCES "products"("id","tenant_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_code_categories_code_fkey" FOREIGN KEY ("category_code") REFERENCES "categories"("code");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_last_unit_code_units_code_fkey" FOREIGN KEY ("last_unit_code") REFERENCES "units"("code");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;