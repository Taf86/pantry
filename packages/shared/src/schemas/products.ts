import * as z from "zod";

import { categoryCodeSchema, type CategoryCode } from "../catalog.js";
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
