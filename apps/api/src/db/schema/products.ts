import { MAX_QUANTITY, ProductOrigins } from "@pantry/shared";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { categories, units } from "./catalog.js";
import { tenants } from "./tenants.js";
import { users } from "./users.js";

/**
 * The tenant's catalog: what gets bought, not how much. `last_*` and
 * `use_count` feed the suggestions; `updated_at` drives the incremental sync.
 */
export const products = pgTable(
  "products",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    categoryCode: text("category_code").references(() => categories.code),
    lastQuantity: numeric("last_quantity", {
      precision: 10,
      scale: 3,
      mode: "number",
    }),
    lastUnitCode: text("last_unit_code").references(() => units.code),
    origin: text("origin", { enum: ProductOrigins }).notNull(),
    useCount: integer("use_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /** Null once its creator is deleted: the catalog outlives them. */
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("products_id_tenant_unique").on(table.id, table.tenantId),
    unique("products_tenant_normalized_name_unique").on(
      table.tenantId,
      table.normalizedName,
    ),
    index("idx_products_normalized_name_trgm").using(
      "gin",
      table.normalizedName.op("gin_trgm_ops"),
    ),
    check(
      "products_origin_check",
      sql`${table.origin} IN (${sql.join(
        ProductOrigins.map((o) => sql`${o}`),
        sql`, `,
      )})`,
    ),
    check(
      "products_last_quantity_check",
      sql`${table.lastQuantity} IS NULL OR (${table.lastQuantity} > 0 AND ${table.lastQuantity} <= ${sql.raw(String(MAX_QUANTITY))})`,
    ),
    check(
      "products_last_unit_quantity_check",
      sql`${table.lastUnitCode} IS NULL OR ${table.lastQuantity} IS NOT NULL`,
    ),
    check("products_use_count_check", sql`${table.useCount} >= 0`),
  ],
);
