import { SessionEndReasons } from "@pantry/shared";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { lists } from "./lists.js";
import { tenants } from "./tenants.js";
import { users } from "./users.js";

/**
 * A list taken in charge by one user for a shopping trip
 * (docs/list-items.md §4.4). The session is the user's, not a device's.
 */
export const shoppingSessions = pgTable(
  "shopping_sessions",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    listId: text("list_id").notNull(),
    userId: text("user_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Server time of the last contact from the holder. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: text("end_reason", { enum: SessionEndReasons }),
    /** Who ended it: the holder, or the manager who interrupted it. */
    endedBy: text("ended_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    /** One shopper per list: the last line of defence against any race. */
    uniqueIndex("shopping_sessions_active_list_unique")
      .on(table.listId)
      .where(sql`${table.endedAt} IS NULL`),
    index("idx_shopping_sessions_list").on(table.listId),
    index("idx_shopping_sessions_user").on(table.userId),
    index("idx_shopping_sessions_idle")
      .on(table.lastSeenAt)
      .where(sql`${table.endedAt} IS NULL`),
    index("idx_shopping_sessions_ended").on(table.endedAt),
    foreignKey({
      name: "shopping_sessions_list_tenant_lists_fkey",
      columns: [table.listId, table.tenantId],
      foreignColumns: [lists.id, lists.tenantId],
    }).onDelete("cascade"),
    foreignKey({
      name: "shopping_sessions_user_tenant_users_fkey",
      columns: [table.userId, table.tenantId],
      foreignColumns: [users.id, users.tenantId],
    }).onDelete("cascade"),
    check(
      "shopping_sessions_end_reason_check",
      sql`${table.endReason} IS NULL OR ${table.endReason} IN (${sql.join(
        SessionEndReasons.map((r) => sql`${r}`),
        sql`, `,
      )})`,
    ),
    check(
      "shopping_sessions_ended_check",
      sql`(${table.endedAt} IS NULL) = (${table.endReason} IS NULL)`,
    ),
  ],
);
