import {
  normalizeText,
  parseItemText,
  uuidv7,
  type ItemProductLink,
} from "@pantry/shared";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";

import type { Executor } from "../../db/client.js";
import { productAliases } from "../../db/schema/product-aliases.js";
import { products } from "../../db/schema/products.js";

/**
 * The product the user linked an item to: one of the tenant's, or one named
 * by them. A name the catalog already has, once normalized, leads to that
 * product rather than to a duplicate, and leaves its category as it is.
 */
export const productOfLink = async (
  tx: Executor,
  tenantId: string,
  userId: string,
  link: ItemProductLink,
): Promise<string> => {
  if ("productId" in link) {
    const [product] = await tx
      .select({ id: products.id })
      .from(products)
      .where(
        and(eq(products.id, link.productId), eq(products.tenantId, tenantId)),
      )
      .limit(1);
    if (!product) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Product not existing.",
      });
    }
    return product.id;
  }

  const normalizedName = requireNormalizedName(link.name);

  // A concurrent link from another list may create the same name: the unique
  // index settles it, and both end up on the product that won.
  await tx
    .insert(products)
    .values({
      id: uuidv7(),
      tenantId,
      name: link.name,
      normalizedName,
      categoryCode: link.categoryCode ?? null,
      origin: "user",
      createdBy: userId,
    })
    .onConflictDoNothing({
      target: [products.tenantId, products.normalizedName],
    });

  const [product] = await tx
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.tenantId, tenantId),
        eq(products.normalizedName, normalizedName),
      ),
    )
    .limit(1);
  if (!product) throw new Error("Product vanished after its upsert.");
  return product.id;
};

/**
 * Makes the item's text, without quantity and unit, lead to the product from
 * now on. A user correction overwrites whatever the alias said before, and is
 * never overwritten by an automatic resolution.
 */
export const learnAlias = async (
  tx: Executor,
  tenantId: string,
  rawText: string,
  productId: string,
): Promise<void> => {
  const normalizedText = normalizeText(parseItemText(rawText).name);
  if (!normalizedText) return;

  await tx
    .insert(productAliases)
    .values({
      tenantId,
      normalizedText,
      productId,
      source: "user_correction",
    })
    .onConflictDoUpdate({
      target: [productAliases.tenantId, productAliases.normalizedText],
      set: {
        productId,
        source: "user_correction",
        updatedAt: sql`now()`,
      },
    });
};

/** The normalized form of a product name; a name made of punctuation only is refused. */
export const requireNormalizedName = (name: string): string => {
  const normalizedName = normalizeText(name);
  if (!normalizedName) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A product name needs letters or digits.",
    });
  }
  return normalizedName;
};
