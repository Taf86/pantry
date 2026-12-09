import {
  Permission,
  type CategoryCode,
  type ProductRef,
  type UpdateProductInput,
} from "@pantry/shared";
import { TRPCError } from "@trpc/server";
import { and, eq, ne, sql } from "drizzle-orm";

import type { Executor } from "../../db/client.js";
import { listMembers } from "../../db/schema/list-members.js";
import { products } from "../../db/schema/products.js";
import { users } from "../../db/schema/users.js";
import {
  publishItemsOfProduct,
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
  const { product, changed } = await deps.db.transaction(async (tx) => {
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

    return { product: await selectProduct(tx, input.productId), changed: true };
  });

  if (changed) await publishItemsOfProduct(deps, input.productId);
  return product;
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
