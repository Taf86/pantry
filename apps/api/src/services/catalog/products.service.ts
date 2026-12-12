import {
  Permission,
  serializeDates,
  type CatalogProduct,
  type CatalogSync,
  type CategoryCode,
  type ProductRef,
  type SyncCatalogInput,
  type UnitCode,
  type UpdateProductInput,
} from "@pantry/shared";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, gte, ne, sql } from "drizzle-orm";

import type { Executor } from "../../db/client.js";
import { listMembers } from "../../db/schema/list-members.js";
import { productAliases } from "../../db/schema/product-aliases.js";
import { products } from "../../db/schema/products.js";
import { users } from "../../db/schema/users.js";
import {
  publishItemsOfProduct,
  publishProducts,
  type ItemDeps,
} from "../items/items.service.js";
import { requireNormalizedName } from "../items/learning.js";
import { claimMutation } from "../lists/mutations.js";

/**
 * Renames or files a product of the user's tenant: the change shows on every
 * item of it, in every list. Allowed to whoever can write at least one list of
 * the tenant. A name another product already has, once normalized, is a
 * CONFLICT: merging two products is not this.
 */
export const updateProduct = async (
  deps: ItemDeps,
  userId: string,
  input: UpdateProductInput,
): Promise<ProductRef> => {
  const { product, changed, tenantId } = await deps.db.transaction(
    async (tx) => {
      const claimed = await claimMutation(tx, input.mutationId, userId);

      const [current] = await tx
        .select({ tenantId: products.tenantId })
        .from(products)
        .where(eq(products.id, input.productId))
        .for("update")
        .limit(1);
      const tenantId = await requireCatalogWrite(tx, userId, current?.tenantId);

      if (!claimed) {
        return {
          product: await selectProduct(tx, input.productId),
          changed: false,
          tenantId,
        };
      }

      let normalizedName: string | undefined;
      if (input.name !== undefined) {
        normalizedName = requireNormalizedName(input.name);
        const [taken] = await tx
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.tenantId, tenantId),
              eq(products.normalizedName, normalizedName),
              ne(products.id, input.productId),
            ),
          )
          .limit(1);
        if (taken) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Another product has this name.",
          });
        }
      }

      await tx
        .update(products)
        .set({
          ...(input.name !== undefined && { name: input.name, normalizedName }),
          ...(input.categoryCode !== undefined && {
            categoryCode: input.categoryCode,
          }),
          updatedAt: sql`now()`,
        })
        .where(eq(products.id, input.productId));

      return {
        product: await selectProduct(tx, input.productId),
        changed: true,
        tenantId,
      };
    },
  );

  if (changed) {
    publishProducts(deps, tenantId, [input.productId]);
    await publishItemsOfProduct(deps, input.productId);
  }
  return product;
};

/**
 * How far before `since` a sync reads again. A row's `updated_at` is the start
 * of the transaction that wrote it, which may commit after a sync has already
 * moved past that time: reading a little back catches it. The client merges
 * by key, so a row read twice is harmless.
 */
export const SYNC_OVERLAP_MS = 60_000;

/**
 * The catalog of the user's tenant, whole or changed since `since`, for the
 * suggestions the client computes on its own (docs/list-items.md §5.2).
 */
export const syncCatalog = async (
  deps: { db: Executor },
  userId: string,
  input: SyncCatalogInput,
): Promise<CatalogSync> => {
  const tenantId = await tenantOfUser(deps.db, userId);
  const from =
    input.since === undefined
      ? undefined
      : new Date(new Date(input.since).getTime() - SYNC_OVERLAP_MS);

  const [productRows, aliasRows] = await Promise.all([
    deps.db
      .select({
        id: products.id,
        name: products.name,
        normalizedName: products.normalizedName,
        categoryCode: products.categoryCode,
        lastQuantity: products.lastQuantity,
        lastUnitCode: products.lastUnitCode,
        useCount: products.useCount,
        lastUsedAt: products.lastUsedAt,
        updatedAt: products.updatedAt,
      })
      .from(products)
      .where(
        and(
          eq(products.tenantId, tenantId),
          from && gte(products.updatedAt, from),
        ),
      )
      .orderBy(asc(products.updatedAt), asc(products.id)),
    deps.db
      .select({
        normalizedText: productAliases.normalizedText,
        productId: productAliases.productId,
        updatedAt: productAliases.updatedAt,
      })
      .from(productAliases)
      .where(
        and(
          eq(productAliases.tenantId, tenantId),
          from && gte(productAliases.updatedAt, from),
        ),
      )
      .orderBy(
        asc(productAliases.updatedAt),
        asc(productAliases.normalizedText),
      ),
  ]);

  let latest =
    input.since === undefined ? -Infinity : new Date(input.since).getTime();
  for (const row of [...productRows, ...aliasRows]) {
    latest = Math.max(latest, row.updatedAt.getTime());
  }

  return {
    products: productRows.map(
      (row) =>
        serializeDates({
          ...row,
          categoryCode: row.categoryCode as CategoryCode | null,
          lastUnitCode: row.lastUnitCode as UnitCode | null,
        }) as CatalogProduct,
    ),
    aliases: aliasRows.map((row) => serializeDates(row)),
    cursor: Number.isFinite(latest) ? new Date(latest).toISOString() : null,
  };
};

const tenantOfUser = async (db: Executor, userId: string): Promise<string> => {
  const [user] = await db
    .select({ tenantId: users.tenantId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new TRPCError({ code: "UNAUTHORIZED" });
  return user.tenantId;
};

/**
 * A product of another tenant, or none, is NOT_FOUND; one of the user's own
 * tenant without a list they can write is FORBIDDEN.
 */
const requireCatalogWrite = async (
  tx: Executor,
  userId: string,
  productTenantId: string | undefined,
): Promise<string> => {
  const [user] = await tx
    .select({ tenantId: users.tenantId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!productTenantId || user?.tenantId !== productTenantId) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Product not existing.",
    });
  }

  const [writer] = await tx
    .select({ listId: listMembers.listId })
    .from(listMembers)
    .where(
      and(
        eq(listMembers.userId, userId),
        eq(listMembers.tenantId, productTenantId),
        sql`(${listMembers.permissions} & ${Permission.Write}) = ${Permission.Write}`,
      ),
    )
    .limit(1);
  if (!writer) throw new TRPCError({ code: "FORBIDDEN" });
  return productTenantId;
};

const selectProduct = async (
  tx: Executor,
  productId: string,
): Promise<ProductRef> => {
  const [row] = await tx
    .select({
      id: products.id,
      name: products.name,
      categoryCode: products.categoryCode,
    })
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND" });
  return { ...row, categoryCode: row.categoryCode as CategoryCode | null };
};
