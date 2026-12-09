import { AliasSources } from "@pantry/shared";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { products } from "./products.js";
import { tenants } from "./tenants.js";

/**
 * Normalized text, without quantity and unit, → product. One text leads to
 * one product per tenant; it is what spares a second resolution of a text
 * already seen.
 */
export const productAliases = pgTable(
  "product_aliases",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    normalizedText: text("normalized_text").notNull(),
    productId: text("product_id").notNull(),
    source: text("source", { enum: AliasSources }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.normalizedText] }),
    index("idx_product_aliases_product").on(table.productId),
    foreignKey({
      name: "product_aliases_product_tenant_products_fkey",
      columns: [table.productId, table.tenantId],
      foreignColumns: [products.id, products.tenantId],
    }).onDelete("cascade"),
    check(
      "product_aliases_source_check",
      sql`${table.source} IN (${sql.join(
        AliasSources.map((s) => sql`${s}`),
        sql`, `,
      )})`,
    ),
  ],
);
