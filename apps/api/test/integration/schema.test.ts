import { MAX_QUANTITY } from "@pantry/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listItems } from "../../src/db/schema/list-items.js";
import { listMembers } from "../../src/db/schema/list-members.js";
import { lists } from "../../src/db/schema/lists.js";
import { productAliases } from "../../src/db/schema/product-aliases.js";
import { products } from "../../src/db/schema/products.js";
import { purchasedItems } from "../../src/db/schema/purchased-items.js";
import { shoppingSessions } from "../../src/db/schema/shopping-sessions.js";
import { tenants } from "../../src/db/schema/tenants.js";
import { users } from "../../src/db/schema/users.js";
import { violatedConstraint } from "../helpers/constraints.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  OTHER_TENANT_ID,
  makeUser,
  type Harness,
} from "../helpers/harness.js";

describe("the phase 2 schema", () => {
  let harness: Harness;
  let userId: string;
  let listId: string;

  const makeList = async (): Promise<string> => {
    const id = crypto.randomUUID();
    await harness.db.insert(lists).values({
      id,
      tenantId: MAIN_TENANT_ID,
      name: "Spesa",
      createdBy: userId,
    });
    return id;
  };

  beforeAll(async () => {
    harness = await createHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.reset();
    userId = await makeUser(harness, MAIN_TENANT_ID, { status: "active" });
    listId = await makeList();
  });

  describe("membership", () => {
    it("rejects a permission mask carrying an undefined bit", async () => {
      expect(
        await violatedConstraint(() =>
          harness.db.execute(
            sql`INSERT INTO list_members (list_id, user_id, tenant_id, permissions)
              VALUES (${listId}, ${userId}, ${MAIN_TENANT_ID}, ${1 | (1 << 6)})`,
          ),
        ),
      ).toBe("list_members_permissions_check");
    });

    it("rejects a permission mask without Read", async () => {
      expect(
        await violatedConstraint(() =>
          harness.db.execute(
            sql`INSERT INTO list_members (list_id, user_id, tenant_id, permissions)
              VALUES (${listId}, ${userId}, ${MAIN_TENANT_ID}, ${2 | 4 | 8})`,
          ),
        ),
      ).toBe("list_members_permissions_check");
    });

    it("rejects an empty permission mask", async () => {
      expect(
        await violatedConstraint(() =>
          harness.db.execute(
            sql`INSERT INTO list_members (list_id, user_id, tenant_id, permissions)
              VALUES (${listId}, ${userId}, ${MAIN_TENANT_ID}, 0)`,
          ),
        ),
      ).toBe("list_members_permissions_check");
    });
  });

  describe("tenants", () => {
    it("allows only one main tenant", async () => {
      expect(
        await violatedConstraint(() =>
          harness.db
            .insert(tenants)
            .values({ id: OTHER_TENANT_ID, name: "Other", main: true }),
        ),
      ).toBe("idx_tenants_main");
    });

    it("rejects a member from another tenant", async () => {
      await harness.db
        .insert(tenants)
        .values({ id: OTHER_TENANT_ID, name: "Other", main: false });
      const outsider = await makeUser(harness, OTHER_TENANT_ID, {
        status: "active",
      });

      expect(
        await violatedConstraint(() =>
          harness.db.insert(listMembers).values({
            listId,
            userId: outsider,
            tenantId: MAIN_TENANT_ID,
            permissions: 1,
          }),
        ),
      ).toBe("list_members_user_tenant_users_fkey");

      expect(
        await violatedConstraint(() =>
          harness.db.insert(listMembers).values({
            listId,
            userId: outsider,
            tenantId: OTHER_TENANT_ID,
            permissions: 1,
          }),
        ),
      ).toBe("list_members_list_tenant_lists_fkey");
    });

    it("rejects a list created by a user of another tenant", async () => {
      await harness.db
        .insert(tenants)
        .values({ id: OTHER_TENANT_ID, name: "Other", main: false });

      expect(
        await violatedConstraint(() =>
          harness.db.insert(lists).values({
            id: crypto.randomUUID(),
            tenantId: OTHER_TENANT_ID,
            name: "Spesa",
            createdBy: userId,
          }),
        ),
      ).toBe("lists_created_by_tenant_users_fkey");
    });
  });

  describe("products and items", () => {
    type NewProduct = typeof products.$inferInsert;
    type NewItem = typeof listItems.$inferInsert;

    const makeOtherTenant = () =>
      harness.db
        .insert(tenants)
        .values({ id: OTHER_TENANT_ID, name: "Other", main: false });

    const makeProduct = async (
      overrides: Partial<NewProduct> = {},
    ): Promise<string> => {
      const id = crypto.randomUUID();
      await harness.db.insert(products).values({
        id,
        tenantId: MAIN_TENANT_ID,
        name: "Latte",
        normalizedName: `latte ${id}`,
        origin: "user",
        createdBy: userId,
        ...overrides,
      });
      return id;
    };

    const insertProduct = (overrides: Partial<NewProduct>) =>
      violatedConstraint(() => makeProduct(overrides));

    const makeItem = async (
      overrides: Partial<NewItem> = {},
    ): Promise<string> => {
      const id = crypto.randomUUID();
      await harness.db.insert(listItems).values({
        id,
        tenantId: MAIN_TENANT_ID,
        listId,
        rawText: "latte",
        resolution: "pending",
        createdBy: userId,
        ...overrides,
      });
      return id;
    };

    const insertItem = (overrides: Partial<NewItem>) =>
      violatedConstraint(() => makeItem(overrides));

    describe("products", () => {
      it("keeps normalized names unique within a tenant only", async () => {
        await makeProduct({ normalizedName: "latte" });

        expect(await insertProduct({ normalizedName: "latte" })).toBe(
          "products_tenant_normalized_name_unique",
        );

        await makeOtherTenant();
        const outsider = await makeUser(harness, OTHER_TENANT_ID);
        expect(
          await insertProduct({
            tenantId: OTHER_TENANT_ID,
            normalizedName: "latte",
            createdBy: outsider,
          }),
        ).toBeNull();
      });

      it("rejects an unknown origin", async () => {
        expect(await insertProduct({ origin: "robot" as never })).toBe(
          "products_origin_check",
        );
      });

      it("rejects a last unit without a last quantity", async () => {
        expect(await insertProduct({ lastUnitCode: "kg" })).toBe(
          "products_last_unit_quantity_check",
        );
      });

      it("rejects a last quantity out of range", async () => {
        expect(await insertProduct({ lastQuantity: 0 })).toBe(
          "products_last_quantity_check",
        );
        expect(await insertProduct({ lastQuantity: MAX_QUANTITY + 1 })).toBe(
          "products_last_quantity_check",
        );
      });

      it("rejects an unknown category", async () => {
        expect(await insertProduct({ categoryCode: "toys" })).toBe(
          "products_category_code_categories_code_fkey",
        );
      });
    });

    describe("aliases", () => {
      it("maps a text to one product only", async () => {
        const first = await makeProduct();
        const second = await makeProduct();
        await harness.db.insert(productAliases).values({
          tenantId: MAIN_TENANT_ID,
          normalizedText: "latte",
          productId: first,
          source: "exact",
        });

        expect(
          await violatedConstraint(() =>
            harness.db.insert(productAliases).values({
              tenantId: MAIN_TENANT_ID,
              normalizedText: "latte",
              productId: second,
              source: "ai",
            }),
          ),
        ).toBe("product_aliases_pkey");
      });

      it("rejects a product of another tenant", async () => {
        const productId = await makeProduct();
        await makeOtherTenant();

        expect(
          await violatedConstraint(() =>
            harness.db.insert(productAliases).values({
              tenantId: OTHER_TENANT_ID,
              normalizedText: "latte",
              productId,
              source: "exact",
            }),
          ),
        ).toBe("product_aliases_product_tenant_products_fkey");
      });

      it("rejects an unknown source", async () => {
        const productId = await makeProduct();

        expect(
          await violatedConstraint(() =>
            harness.db.insert(productAliases).values({
              tenantId: MAIN_TENANT_ID,
              normalizedText: "latte",
              productId,
              source: "guess" as never,
            }),
          ),
        ).toBe("product_aliases_source_check");
      });

      it("goes away with its product", async () => {
        const productId = await makeProduct();
        await harness.db.insert(productAliases).values({
          tenantId: MAIN_TENANT_ID,
          normalizedText: "latte",
          productId,
          source: "exact",
        });

        await harness.db.delete(products).where(eq(products.id, productId));

        expect(await harness.db.select().from(productAliases)).toEqual([]);
      });
    });

    describe("list items", () => {
      it("rejects a quantity out of range", async () => {
        expect(await insertItem({ quantity: 0 })).toBe(
          "list_items_quantity_check",
        );
        expect(await insertItem({ quantity: MAX_QUANTITY + 1 })).toBe(
          "list_items_quantity_check",
        );
      });

      it("rejects a unit without a quantity", async () => {
        expect(await insertItem({ unitCode: "kg" })).toBe(
          "list_items_unit_quantity_check",
        );
      });

      it("rejects an unknown unit", async () => {
        expect(await insertItem({ quantity: 2, unitCode: "cup" })).toBe(
          "list_items_unit_code_units_code_fkey",
        );
      });

      it("rejects an unknown resolution", async () => {
        expect(await insertItem({ resolution: "maybe" as never })).toBe(
          "list_items_resolution_check",
        );
      });

      it("ties the product to the resolution", async () => {
        const productId = await makeProduct();

        expect(await insertItem({ resolution: "resolved" })).toBe(
          "list_items_resolution_product_check",
        );
        expect(await insertItem({ resolution: "manual" })).toBe(
          "list_items_resolution_product_check",
        );
        expect(await insertItem({ resolution: "pending", productId })).toBe(
          "list_items_resolution_product_check",
        );
        expect(await insertItem({ resolution: "failed", productId })).toBe(
          "list_items_resolution_product_check",
        );
        expect(await insertItem({ resolution: "resolved", productId })).toBe(
          null,
        );
      });

      it("rejects a product of another tenant", async () => {
        await makeOtherTenant();
        const outsider = await makeUser(harness, OTHER_TENANT_ID);
        const productId = await makeProduct({
          tenantId: OTHER_TENANT_ID,
          createdBy: outsider,
        });

        expect(await insertItem({ resolution: "resolved", productId })).toBe(
          "list_items_product_tenant_products_fkey",
        );
      });

      it("goes away with its list", async () => {
        await makeItem();

        await harness.db.delete(lists).where(eq(lists.id, listId));

        expect(await harness.db.select().from(listItems)).toEqual([]);
      });

      it("outlives its creator, as the product does", async () => {
        const owner = await makeUser(harness, MAIN_TENANT_ID);
        await harness.db
          .update(lists)
          .set({ createdBy: owner })
          .where(eq(lists.id, listId));
        const productId = await makeProduct();
        const itemId = await makeItem({ resolution: "resolved", productId });

        await harness.db.delete(users).where(eq(users.id, userId));

        const [item] = await harness.db
          .select()
          .from(listItems)
          .where(eq(listItems.id, itemId));
        const [product] = await harness.db
          .select()
          .from(products)
          .where(eq(products.id, productId));
        expect(item?.createdBy).toBeNull();
        expect(product?.createdBy).toBeNull();
      });

      it("reads decimal quantities back as numbers", async () => {
        const itemId = await makeItem({ quantity: 1.5, unitCode: "kg" });

        const [item] = await harness.db
          .select({ quantity: listItems.quantity })
          .from(listItems)
          .where(eq(listItems.id, itemId));
        expect(item?.quantity).toBe(1.5);
      });
    });

    describe("purchased items", () => {
      const insertPurchase = async (
        overrides: Partial<typeof purchasedItems.$inferInsert>,
      ) => {
        const sessionId = crypto.randomUUID();
        await harness.db.insert(shoppingSessions).values({
          id: sessionId,
          tenantId: MAIN_TENANT_ID,
          listId,
          userId,
          endedAt: new Date(),
          endReason: "completed",
        });
        return violatedConstraint(() =>
          harness.db.insert(purchasedItems).values({
            id: crypto.randomUUID(),
            tenantId: MAIN_TENANT_ID,
            sessionId,
            listId,
            name: "Latte",
            purchasedAt: new Date(),
            ...overrides,
          }),
        );
      };

      it("rejects a quantity out of range", async () => {
        expect(await insertPurchase({ quantity: 0 })).toBe(
          "purchased_items_quantity_check",
        );
      });

      it("rejects a unit without a quantity", async () => {
        expect(await insertPurchase({ unitCode: "kg" })).toBe(
          "purchased_items_unit_quantity_check",
        );
      });

      it("rejects a list of another tenant", async () => {
        await makeOtherTenant();

        expect(await insertPurchase({ tenantId: OTHER_TENANT_ID })).toBe(
          "purchased_items_list_tenant_lists_fkey",
        );
      });
    });
  });
});
