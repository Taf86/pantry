import * as z from "zod";

import {
  categoryCodeSchema,
  type CategoryCode,
  type UnitCode,
} from "../catalog.js";
import { entityIdSchema, mutationSchema, nameSchema } from "./common.js";

/** Where a product was first created from. */
export const ProductOrigins = ["user", "ai"] as const;
export type ProductOrigin = (typeof ProductOrigins)[number];

/**
 * How an alias came to point at its product. A `user_correction` wins over the
 * others and is never overwritten by an automatic resolution.
 */
export const AliasSources = ["exact", "ai", "user_correction"] as const;
export type AliasSource = (typeof AliasSources)[number];

/** A product as shown next to an item. */
export const productRefSchema = z.object({
  id: entityIdSchema,
  name: z.string(),
  categoryCode: categoryCodeSchema.nullable(),
});
export type ProductRef = {
  id: string;
  name: string;
  categoryCode: CategoryCode | null;
};

/** Renames or files a product: the change applies to the whole tenant. */
export const updateProductInputSchema = mutationSchema
  .extend({
    productId: entityIdSchema,
    name: nameSchema.optional(),
    categoryCode: categoryCodeSchema.nullable().optional(),
  })
  .refine(
    (input) => input.name !== undefined || input.categoryCode !== undefined,
    {
      error: "Nothing to update",
    },
  );
export type UpdateProductInput = z.infer<typeof updateProductInputSchema>;

/** A product of the tenant's catalog, as the client keeps it to suggest. */
export type CatalogProduct = {
  id: string;
  name: string;
  normalizedName: string;
  categoryCode: CategoryCode | null;
  lastQuantity: number | null;
  lastUnitCode: UnitCode | null;
  useCount: number;
  lastUsedAt: string | null;
  updatedAt: string;
};

/** A text, without quantity and unit, that leads to a product. */
export type CatalogAlias = {
  normalizedText: string;
  productId: string;
  updatedAt: string;
};

/**
 * Without `since`, the whole catalog; with it, what changed from then on. The
 * catalog only grows or changes: a product leaves it only with its tenant, and
 * an alias only with its product, so there is nothing to delete.
 */
export const syncCatalogInputSchema = z.object({
  since: z.iso.datetime({ offset: true }).optional(),
});
export type SyncCatalogInput = z.infer<typeof syncCatalogInputSchema>;

export type CatalogSync = {
  products: CatalogProduct[];
  aliases: CatalogAlias[];
  /** To send as `since` next time; null while the catalog is empty. */
  cursor: string | null;
};
