import { normalizeText, Role } from "@pantry/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listMembers } from "../../src/db/schema/list-members.js";
import { products } from "../../src/db/schema/products.js";
import { tenants } from "../../src/db/schema/tenants.js";
import {
  createRecordingEventBus,
  type RecordingEventBus,
} from "../../src/realtime/events.js";
import { updateProduct } from "../../src/services/catalog/products.service.js";
import { createItems } from "../../src/services/items/items.service.js";
import { createList } from "../../src/services/lists/lists.service.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  makeUser,
  OTHER_TENANT_ID,
  type Harness,
} from "../helpers/harness.js";

describe("catalog products", () => {
  let harness: Harness;
  let events: RecordingEventBus;
  let owner: string;
  let listId: string;

  const deps = () => ({ db: harness.db, events });
  const mutation = () => ({ mutationId: crypto.randomUUID() });

  const newList = async (): Promise<string> => {
    const id = crypto.randomUUID();
    await createList(deps(), owner, { ...mutation(), id, name: "Spesa" });
    return id;
  };

  const makeProduct = async (
    name: string,
    tenantId = MAIN_TENANT_ID,
  ): Promise<string> => {
    const id = crypto.randomUUID();
    await harness.db.insert(products).values({
      id,
      tenantId,
      name,
      normalizedName: normalizeText(name),
      categoryCode: "other",
      origin: "user",
    });
    return id;
  };

  const addItem = async (list: string, rawText: string) => {
    await createItems(deps(), owner, {
      ...mutation(),
      listId: list,
      items: [{ id: crypto.randomUUID(), rawText }],
    });
  };

  const memberOf = async (list: string, permissions: number) => {
    const userId = await makeUser(harness, MAIN_TENANT_ID);
    await harness.db.insert(listMembers).values({
      listId: list,
      userId,
      tenantId: MAIN_TENANT_ID,
      permissions,
    });
    return userId;
  };

  beforeAll(async () => {
    harness = await createHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.db
      .insert(tenants)
      .values({ id: OTHER_TENANT_ID, name: "Other", main: false });
    events = createRecordingEventBus();
    owner = await makeUser(harness, MAIN_TENANT_ID);
    listId = await newList();
  });

  it("renames a product and republishes its items in every list", async () => {
    const milk = await makeProduct("Latte");
    const other = await newList();
    await addItem(listId, "latte");
    await addItem(other, "2 l latte");
    await addItem(listId, "pane");
    events.reset();

    const updated = await updateProduct(deps(), owner, {
      ...mutation(),
      productId: milk,
      name: "Latte intero",
    });

    expect(updated).toEqual({
      id: milk,
      name: "Latte intero",
      categoryCode: "other",
    });
    const [row] = await harness.db
      .select()
      .from(products)
      .where(eq(products.id, milk));
    expect(row?.normalizedName).toBe("latte intero");
    expect(
      events.events.map((e) =>
        e.type === "item.upserted" ? [e.listId, e.item.product?.name] : null,
      ),
    ).toEqual(
      expect.arrayContaining([
        [listId, "Latte intero"],
        [other, "Latte intero"],
      ]),
    );
    expect(events.events).toHaveLength(2);
  });

  it("files a product under another category", async () => {
    const eggs = await makeProduct("Uova");

    expect(
      await updateProduct(deps(), owner, {
        ...mutation(),
        productId: eggs,
        categoryCode: "dairy",
      }),
    ).toEqual({ id: eggs, name: "Uova", categoryCode: "dairy" });
  });

  it("allows a new spelling of its own name", async () => {
    const coffee = await makeProduct("caffe");

    expect(
      await updateProduct(deps(), owner, {
        ...mutation(),
        productId: coffee,
        name: "Caffè",
      }),
    ).toMatchObject({ name: "Caffè" });
  });

  it("refuses the name of another product", async () => {
    await makeProduct("Latte intero");
    const milk = await makeProduct("Latte");

    await expect(
      updateProduct(deps(), owner, {
        ...mutation(),
        productId: milk,
        name: "latte  INTERO",
      }),
    ).rejects.toThrow(/another product/i);
  });

  it("hides the products of another tenant", async () => {
    const theirs = await makeProduct("Latte", OTHER_TENANT_ID);

    await expect(
      updateProduct(deps(), owner, {
        ...mutation(),
        productId: theirs,
        name: "Mio",
      }),
    ).rejects.toThrow(/product not existing/i);
    await expect(
      updateProduct(deps(), owner, {
        ...mutation(),
        productId: crypto.randomUUID(),
        name: "Mio",
      }),
    ).rejects.toThrow(/product not existing/i);
  });

  it("needs Write on at least one list of the tenant", async () => {
    const milk = await makeProduct("Latte");
    const viewer = await memberOf(listId, Role.Viewer);
    const shopper = await memberOf(listId, Role.Shopper);
    const editor = await memberOf(listId, Role.Editor);

    for (const userId of [viewer, shopper]) {
      await expect(
        updateProduct(deps(), userId, {
          ...mutation(),
          productId: milk,
          name: "Latte intero",
        }),
      ).rejects.toThrow(/forbidden/i);
    }
    expect(
      await updateProduct(deps(), editor, {
        ...mutation(),
        productId: milk,
        name: "Latte intero",
      }),
    ).toMatchObject({ name: "Latte intero" });
  });

  it("answers a replay with the product, publishing nothing", async () => {
    const milk = await makeProduct("Latte");
    await addItem(listId, "latte");
    const input = { ...mutation(), productId: milk, name: "Latte intero" };
    await updateProduct(deps(), owner, input);
    events.reset();

    expect(await updateProduct(deps(), owner, input)).toMatchObject({
      name: "Latte intero",
    });
    expect(events.events).toEqual([]);
  });
});
