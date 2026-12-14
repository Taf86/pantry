import { describe, expect, it } from "vitest";

import { MAX_ITEMS_PER_CREATE } from "../src/constants.js";
import { serverEventSchema } from "../src/events.js";
import {
  createItemsInputSchema,
  newItemSchema,
  updateItemInputSchema,
} from "../src/schemas/items.js";
import { updateProductInputSchema } from "../src/schemas/products.js";

const ID = "0199a0d0-0000-7000-8000-000000000001";
const LIST = "0199a0d0-0000-7000-8000-000000000002";
const MUTATION = "0199a0d0-0000-7000-8000-000000000003";

const item = (fields: Record<string, unknown> = {}) => ({
  id: ID,
  rawText: "mele",
  ...fields,
});

describe("newItemSchema", () => {
  it("accepts a bare text", () => {
    expect(newItemSchema.parse(item())).toEqual(item());
  });

  it("trims the text and refuses an empty one", () => {
    expect(newItemSchema.parse(item({ rawText: "  mele " })).rawText).toBe(
      "mele",
    );
    expect(newItemSchema.safeParse(item({ rawText: "   " })).success).toBe(
      false,
    );
  });

  it("accepts a quantity with or without a unit", () => {
    expect(newItemSchema.safeParse(item({ quantity: 6 })).success).toBe(true);
    expect(
      newItemSchema.safeParse(item({ quantity: 1.5, unitCode: "kg" })).success,
    ).toBe(true);
  });

  it("refuses a unit without a quantity", () => {
    const result = newItemSchema.safeParse(item({ unitCode: "kg" }));
    expect(result.error?.issues[0]?.path).toEqual(["unitCode"]);
  });

  it("refuses decimals for a unit that counts whole pieces", () => {
    const result = newItemSchema.safeParse(
      item({ quantity: 1.5, unitCode: "pc" }),
    );
    expect(result.error?.issues[0]?.path).toEqual(["quantity"]);
  });

  it.each([0, -1, 2_000_000, 0.0001])("refuses the quantity %d", (q) => {
    expect(newItemSchema.safeParse(item({ quantity: q })).success).toBe(false);
  });

  it("turns a blank note into no note", () => {
    expect(newItemSchema.parse(item({ note: "  " })).note).toBeNull();
  });
});

describe("createItemsInputSchema", () => {
  const input = (count: number) => ({
    mutationId: MUTATION,
    listId: LIST,
    items: Array.from({ length: count }, () => item()),
  });

  it("caps the batch", () => {
    expect(createItemsInputSchema.safeParse(input(1)).success).toBe(true);
    expect(createItemsInputSchema.safeParse(input(0)).success).toBe(false);
    expect(
      createItemsInputSchema.safeParse(input(MAX_ITEMS_PER_CREATE + 1)).success,
    ).toBe(false);
  });
});

describe("updateItemInputSchema", () => {
  const update = (fields: Record<string, unknown>) => ({
    mutationId: MUTATION,
    listId: LIST,
    itemId: ID,
    ...fields,
  });

  it("requires quantity and unit together", () => {
    expect(
      updateItemInputSchema.safeParse(update({ quantity: 2 })).success,
    ).toBe(false);
    expect(
      updateItemInputSchema.safeParse(update({ quantity: 2, unitCode: null }))
        .success,
    ).toBe(true);
    expect(
      updateItemInputSchema.safeParse(
        update({ quantity: null, unitCode: null }),
      ).success,
    ).toBe(true);
  });

  it("checks the measure like a new item", () => {
    expect(
      updateItemInputSchema.safeParse(
        update({ quantity: null, unitCode: "kg" }),
      ).success,
    ).toBe(false);
  });

  it("links to an existing product or to a new one", () => {
    expect(
      updateItemInputSchema.safeParse(update({ product: { productId: ID } }))
        .success,
    ).toBe(true);
    expect(
      updateItemInputSchema.safeParse(
        update({ product: { name: "Mele", categoryCode: "produce" } }),
      ).success,
    ).toBe(true);
    expect(
      updateItemInputSchema.safeParse(update({ product: { name: " " } }))
        .success,
    ).toBe(false);
  });
});

describe("updateProductInputSchema", () => {
  it("needs something to change", () => {
    const base = { mutationId: MUTATION, productId: ID };
    expect(updateProductInputSchema.safeParse(base).success).toBe(false);
    expect(
      updateProductInputSchema.safeParse({ ...base, categoryCode: null })
        .success,
    ).toBe(true);
    expect(
      updateProductInputSchema.safeParse({ ...base, categoryCode: "aisle_9" })
        .success,
    ).toBe(false);
  });
});

describe("item.upserted event", () => {
  it("carries the item", () => {
    const event = {
      type: "item.upserted",
      listId: LIST,
      item: {
        id: ID,
        listId: LIST,
        rawText: "2 kg mele",
        product: { id: ID, name: "Mele", categoryCode: "produce" },
        quantity: 2,
        unitCode: "kg",
        note: null,
        resolution: "resolved",
        checkedAt: null,
        checkedBy: null,
        createdBy: "anna",
        createdAt: "2026-12-09T10:00:00.000Z",
        updatedAt: "2026-12-09T10:00:00.000Z",
      },
    };
    expect(serverEventSchema.safeParse(event).success).toBe(true);
    expect(
      serverEventSchema.safeParse({ type: "item.upserted", listId: LIST })
        .success,
    ).toBe(false);
  });
});
