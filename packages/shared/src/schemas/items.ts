import * as z from "zod";

import {
  categoryCodeSchema,
  findUnit,
  unitCodeSchema,
  type UnitCode,
} from "../catalog.js";
import {
  MAX_ITEMS_PER_CREATE,
  MAX_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_QUANTITY,
} from "../constants.js";
import {
  entityIdSchema,
  mutationSchema,
  nameSchema,
  userIdSchema,
} from "./common.js";
import { productRefSchema, type ProductRef } from "./products.js";

/**
 * - `pending`: waiting for the server to find its product;
 * - `resolved`: linked to a product automatically or from a suggestion;
 * - `failed`: nothing matched; the item shows its raw text under "other";
 * - `manual`: the user picked or created the product by hand.
 */
export const ItemResolutions = [
  "pending",
  "resolved",
  "failed",
  "manual",
] as const;
export type ItemResolution = (typeof ItemResolutions)[number];
export const itemResolutionSchema = z.enum(ItemResolutions);

export const rawTextSchema = z.string().trim().min(1).max(MAX_NAME_LENGTH);

/** Up to three decimals, as stored. */
export const quantitySchema = z
  .number()
  .positive()
  .max(MAX_QUANTITY)
  .multipleOf(0.001);

/** A blank note is no note. */
export const noteSchema = z
  .string()
  .trim()
  .max(MAX_NOTE_LENGTH)
  .transform((note) => (note === "" ? null : note))
  .nullable();

type Measure = {
  quantity?: number | null | undefined;
  unitCode?: UnitCode | null | undefined;
};

/** A unit needs a quantity. */
const unitHasQuantity = (m: Measure): boolean =>
  m.unitCode == null || m.quantity != null;

/** The quantity is whole unless the unit allows decimals. */
const quantityFitsUnit = (m: Measure): boolean =>
  m.unitCode == null ||
  m.quantity == null ||
  Number.isInteger(m.quantity) ||
  findUnit(m.unitCode).allowsDecimal;

const UNIT_NEEDS_QUANTITY = {
  path: ["unitCode"],
  error: "A unit needs a quantity",
};
const WHOLE_QUANTITY = {
  path: ["quantity"],
  error: "This unit takes whole quantities only",
};

export const listItemSchema = z.object({
  id: entityIdSchema,
  listId: entityIdSchema,
  rawText: z.string(),
  product: productRefSchema.nullable(),
  quantity: z.number().nullable(),
  unitCode: unitCodeSchema.nullable(),
  note: z.string().nullable(),
  resolution: itemResolutionSchema,
  checkedAt: z.string().nullable(),
  checkedBy: userIdSchema.nullable(),
  createdBy: userIdSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ListItem = {
  id: string;
  listId: string;
  rawText: string;
  product: ProductRef | null;
  quantity: number | null;
  unitCode: UnitCode | null;
  note: string | null;
  resolution: ItemResolution;
  /**
   * Set while the item is in the cart of the list's shopping session: a
   * checked item lives only as long as that session (docs/list-items.md §4.3).
   */
  checkedAt: string | null;
  /** Null once that user is deleted. */
  checkedBy: string | null;
  /** Null once its creator is deleted. */
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export const newItemSchema = z
  .object({
    id: entityIdSchema,
    rawText: rawTextSchema,
    /** Set when the user picked a suggestion: the item is created resolved. */
    productId: entityIdSchema.optional(),
    quantity: quantitySchema.nullable().optional(),
    unitCode: unitCodeSchema.nullable().optional(),
    note: noteSchema.optional(),
  })
  .refine(unitHasQuantity, UNIT_NEEDS_QUANTITY)
  .refine(quantityFitsUnit, WHOLE_QUANTITY);
export type NewItem = z.infer<typeof newItemSchema>;

/** One or more items, the latter when text with several lines is pasted. */
export const createItemsInputSchema = mutationSchema.extend({
  listId: entityIdSchema,
  items: z.array(newItemSchema).min(1).max(MAX_ITEMS_PER_CREATE),
});
export type CreateItemsInput = z.infer<typeof createItemsInputSchema>;

/**
 * Links the item to another product: an existing one, or a new one created
 * from `name`. Either way the item's text learns the choice.
 */
export const itemProductLinkSchema = z.union([
  z.object({ productId: entityIdSchema }),
  z.object({
    name: nameSchema,
    categoryCode: categoryCodeSchema.nullable().optional(),
  }),
]);
export type ItemProductLink = z.infer<typeof itemProductLinkSchema>;

/**
 * Only the fields present are written. Quantity and unit travel together, so
 * that the pair is always checked as a whole.
 */
export const updateItemInputSchema = mutationSchema
  .extend({
    listId: entityIdSchema,
    itemId: entityIdSchema,
    quantity: quantitySchema.nullable().optional(),
    unitCode: unitCodeSchema.nullable().optional(),
    note: noteSchema.optional(),
    product: itemProductLinkSchema.optional(),
  })
  .refine(
    (input) =>
      (input.quantity === undefined) === (input.unitCode === undefined),
    { path: ["unitCode"], error: "Quantity and unit are updated together" },
  )
  .refine(unitHasQuantity, UNIT_NEEDS_QUANTITY)
  .refine(quantityFitsUnit, WHOLE_QUANTITY);
export type UpdateItemInput = z.infer<typeof updateItemInputSchema>;

export const deleteItemInputSchema = mutationSchema.extend({
  listId: entityIdSchema,
  itemId: entityIdSchema,
});
export type DeleteItemInput = z.infer<typeof deleteItemInputSchema>;
