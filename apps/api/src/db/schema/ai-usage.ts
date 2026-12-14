import { sql } from "drizzle-orm";
import {
  check,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";
import { tenants } from "./tenants.js";

/**
 * Item texts sent to the AI per tenant and day (UTC), against
 * `MAX_AI_RESOLUTIONS_PER_TENANT_PER_DAY`. In the database rather than in
 * memory so that a deploy does not hand out a fresh quota.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    count: integer("count").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.day] }),
    check("ai_usage_count_check", sql`${table.count} >= 0`),
  ],
);
