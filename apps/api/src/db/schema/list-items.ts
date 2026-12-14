import { ItemResolutions, MAX_QUANTITY } from "@pantry/shared";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { units } from "./catalog.js";
import { lists } from "./lists.js";
import { products } from "./products.js";
import { tenants } from "./tenants.js";
import { users } from "./users.js";

/**
 * An item of a list. The raw text is always kept; the product is set once the
 * text is resolved. The category belongs to the product, not to the item.
 */
export const listItems = pgTable(
  "list_items",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    listId: text("list_id").notNull(),
    rawText: text("raw_text").notNull(),
    productId: text("product_id"),
    quantity: numeric("quantity", { precision: 10, scale: 3, mode: "number" }),
    unitCode: text("unit_code").references(() => units.code),
    note: text("note"),
    resolution: text("resolution", { enum: ItemResolutions }).notNull(),
    /** AI calls the item took part in: past `MAX_AI_ATTEMPTS` it is not retried. */
    aiAttempts: smallint("ai_attempts").notNull().default(0),
    /** Null once its creator is deleted: the item stays on the list. */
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
    index("idx_list_items_list").on(table.listId),
    index("idx_list_items_product").on(table.productId),
    index("idx_list_items_unresolved")
      .on(table.createdAt)
      .where(sql`${table.resolution} IN ('pending', 'failed')`),
    foreignKey({
      name: "list_items_list_tenant_lists_fkey",
      columns: [table.listId, table.tenantId],
      foreignColumns: [lists.id, lists.tenantId],
    }).onDelete("cascade"),
    foreignKey({
      name: "list_items_product_tenant_products_fkey",
      columns: [table.productId, table.tenantId],
      foreignColumns: [products.id, products.tenantId],
    }),
    check(
      "list_items_resolution_check",
      sql`${table.resolution} IN (${sql.join(
        ItemResolutions.map((r) => sql`${r}`),
        sql`, `,
      )})`,
    ),
    check(
      "list_items_quantity_check",
      sql`${table.quantity} IS NULL OR (${table.quantity} > 0 AND ${table.quantity} <= ${sql.raw(String(MAX_QUANTITY))})`,
    ),
    check(
      "list_items_unit_quantity_check",
      sql`${table.unitCode} IS NULL OR ${table.quantity} IS NOT NULL`,
    ),
    check(
      "list_items_resolution_product_check",
      sql`(${table.resolution} IN ('resolved', 'manual')) = (${table.productId} IS NOT NULL)`,
    ),
  ],
);
