import { MAX_QUANTITY } from "@pantry/shared";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { categories, units } from "./catalog.js";
import { lists } from "./lists.js";
import { shoppingSessions } from "./shopping-sessions.js";
import { tenants } from "./tenants.js";

/**
 * What a shopping session bought (docs/shopping-history.md §3): a snapshot of
 * the item as it left the list, so later changes to the product do not reach
 * it. Read-only, and gone with its session.
 */
export const purchasedItems = pgTable(
  "purchased_items",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => shoppingSessions.id, { onDelete: "cascade" }),
    listId: text("list_id").notNull(),
    /** The product's name, or the raw text of an item never resolved. */
    name: text("name").notNull(),
    categoryCode: text("category_code").references(() => categories.code),
    quantity: numeric("quantity", { precision: 10, scale: 3, mode: "number" }),
    unitCode: text("unit_code").references(() => units.code),
    note: text("note"),
    purchasedAt: timestamp("purchased_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("idx_purchased_items_session").on(table.sessionId),
    index("idx_purchased_items_list").on(table.listId),
    foreignKey({
      name: "purchased_items_list_tenant_lists_fkey",
      columns: [table.listId, table.tenantId],
      foreignColumns: [lists.id, lists.tenantId],
    }).onDelete("cascade"),
    check(
      "purchased_items_quantity_check",
      sql`${table.quantity} IS NULL OR (${table.quantity} > 0 AND ${table.quantity} <= ${sql.raw(String(MAX_QUANTITY))})`,
    ),
    check(
      "purchased_items_unit_quantity_check",
      sql`${table.unitCode} IS NULL OR ${table.quantity} IS NOT NULL`,
    ),
  ],
);
