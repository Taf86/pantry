import { normalizeText, Role, type ListItem } from "@pantry/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listItems } from "../../src/db/schema/list-items.js";
import { listMembers } from "../../src/db/schema/list-members.js";
import { productAliases } from "../../src/db/schema/product-aliases.js";
import { products } from "../../src/db/schema/products.js";
import { tenants } from "../../src/db/schema/tenants.js";
import {
  createRecordingEventBus,
  type RecordingEventBus,
} from "../../src/realtime/events.js";
import {
  createItems,
  deleteItem,
  getItems,
  updateItem,
} from "../../src/services/items/items.service.js";
import { createList } from "../../src/services/lists/lists.service.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  makeUser,
  OTHER_TENANT_ID,
  type Harness,
} from "../helpers/harness.js";

describe("list items", () => {
  let harness: Harness;
  let events: RecordingEventBus;
  let owner: string;
  let listId: string;

  const deps = () => ({ db: harness.db, events });
  const mutation = () => ({ mutationId: crypto.randomUUID() });

  const newList = async (userId = owner): Promise<string> => {
    const id = crypto.randomUUID();
    await createList(deps(), userId, { ...mutation(), id, name: "Spesa" });
    return id;
  };

  const member = async (permissions: number): Promise<string> => {
    const userId = await makeUser(harness, MAIN_TENANT_ID);
    await harness.db.insert(listMembers).values({
      listId,
      userId,
      tenantId: MAIN_TENANT_ID,
      permissions,
    });
    return userId;
  };

  const makeProduct = async (
    name: string,
    overrides: {
      tenantId?: string;
      categoryCode?: string | null;
      lastQuantity?: number;
      lastUnitCode?: string;
    } = {},
  ): Promise<string> => {
    const id = crypto.randomUUID();
    await harness.db.insert(products).values({
      id,
      tenantId: overrides.tenantId ?? MAIN_TENANT_ID,
      name,
      normalizedName: normalizeText(name),
      categoryCode:
        overrides.categoryCode === undefined ? "other" : overrides.categoryCode,
      origin: "user",
      lastQuantity: overrides.lastQuantity,
      lastUnitCode: overrides.lastUnitCode,
    });
    return id;
  };

  const productRow = async (id: string) => {
    const [row] = await harness.db
      .select()
      .from(products)
      .where(eq(products.id, id));
    return row;
  };

  const add = async (
    rawText: string,
    extra: Partial<Parameters<typeof createItems>[2]["items"][number]> = {},
    userId = owner,
  ): Promise<ListItem> => {
    const [item] = await createItems(deps(), userId, {
      ...mutation(),
      listId,
      items: [{ id: crypto.randomUUID(), rawText, ...extra }],
    });
    if (!item) throw new Error("no item created");
    events.reset();
    return item;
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
    events.reset();
  });

  describe("creating", () => {
    it("links a text the catalog knows to its product", async () => {
      const apples = await makeProduct("Mele", { categoryCode: "produce" });

      const item = await add("2 kg mele");

      expect(item).toMatchObject({
        listId,
        rawText: "2 kg mele",
        product: { id: apples, name: "Mele", categoryCode: "produce" },
        quantity: 2,
        unitCode: "kg",
        resolution: "resolved",
        createdBy: owner,
      });
    });

    it("marks a text nothing matches as failed", async () => {
      const item = await add("prosciutto 2 etti");

      expect(item).toMatchObject({
        product: null,
        quantity: 2,
        unitCode: "hg",
        resolution: "failed",
      });
    });

    it("takes the product of a picked suggestion", async () => {
      const milk = await makeProduct("Latte");

      const item = await add("lat", { productId: milk });

      expect(item).toMatchObject({
        product: { id: milk },
        resolution: "resolved",
      });
    });

    it("refuses a product of another tenant", async () => {
      const theirs = await makeProduct("Latte", { tenantId: OTHER_TENANT_ID });

      await expect(add("latte", { productId: theirs })).rejects.toThrow(
        /product not existing/i,
      );
      expect(await getItems(deps(), owner, listId)).toEqual([]);
    });

    it("keeps the client's quantity over the parser's", async () => {
      expect(
        await add("2 kg mele", { quantity: 1.5, unitCode: "kg" }),
      ).toMatchObject({ quantity: 1.5, unitCode: "kg" });
      expect(await add("2 kg pere", { quantity: null })).toMatchObject({
        quantity: null,
        unitCode: null,
      });
    });

    it("keeps note and raw text as sent", async () => {
      expect(
        await add("Latte  PS", { note: "quello in offerta" }),
      ).toMatchObject({ rawText: "Latte  PS", note: "quello in offerta" });
    });

    it("adds every entry of a pasted text and publishes each", async () => {
      const ids = [crypto.randomUUID(), crypto.randomUUID()];

      const items = await createItems(deps(), owner, {
        ...mutation(),
        listId,
        items: [
          { id: ids[0]!, rawText: "pane" },
          { id: ids[1]!, rawText: "1,5 l latte" },
        ],
      });

      expect(items.map((i) => i.id).sort()).toEqual([...ids].sort());
      expect(events.events).toHaveLength(2);
      expect(events.events.map((e) => e.type)).toEqual([
        "item.upserted",
        "item.upserted",
      ]);
    });

    it("stores the item under the list's tenant", async () => {
      const item = await add("pane");

      const [row] = await harness.db
        .select({ tenantId: listItems.tenantId })
        .from(listItems)
        .where(eq(listItems.id, item.id));
      expect(row?.tenantId).toBe(MAIN_TENANT_ID);
    });

    it("answers a replay with the stored items, adding and publishing nothing", async () => {
      const input = {
        ...mutation(),
        listId,
        items: [{ id: crypto.randomUUID(), rawText: "pane" }],
      };
      await createItems(deps(), owner, input);
      events.reset();

      const replayed = await createItems(deps(), owner, input);

      expect(replayed).toHaveLength(1);
      expect(await getItems(deps(), owner, listId)).toHaveLength(1);
      expect(events.events).toEqual([]);
    });

    it("skips an id already in the list, as sent twice", async () => {
      const item = await add("pane");

      await createItems(deps(), owner, {
        ...mutation(),
        listId,
        items: [{ id: item.id, rawText: "latte" }],
      });

      expect(await getItems(deps(), owner, listId)).toMatchObject([
        { id: item.id, rawText: "pane" },
      ]);
      expect(events.events).toEqual([]);
    });

    it("refuses an id taken by an item of another list", async () => {
      const item = await add("pane");
      const other = await newList();

      await expect(
        createItems(deps(), owner, {
          ...mutation(),
          listId: other,
          items: [{ id: item.id, rawText: "pane" }],
        }),
      ).rejects.toThrow(/taken/i);
    });

    it("counts the use of the product and remembers its measure", async () => {
      const milk = await makeProduct("Latte");

      await add("latte 2 l");
      await add("latte");

      expect(await productRow(milk)).toMatchObject({
        useCount: 2,
        lastQuantity: 2,
        lastUnitCode: "l",
      });
      expect((await productRow(milk))?.lastUsedAt).toBeInstanceOf(Date);
    });

    it("learns the alias of a text matched by product name", async () => {
      await makeProduct("Latte");

      await add("2 l latte");

      expect(
        await harness.db
          .select({ text: productAliases.normalizedText })
          .from(productAliases),
      ).toEqual([{ text: "latte" }]);
    });

    it("is refused to Viewer and Shopper, granted to Editor", async () => {
      const viewer = await member(Role.Viewer);
      const shopper = await member(Role.Shopper);
      const editor = await member(Role.Editor);

      await expect(add("pane", {}, viewer)).rejects.toThrow(/forbidden/i);
      await expect(add("pane", {}, shopper)).rejects.toThrow(/forbidden/i);
      expect(await add("pane", {}, editor)).toMatchObject({
        createdBy: editor,
      });
    });

    it("is refused on a list that does not exist", async () => {
      await expect(
        createItems(deps(), owner, {
          ...mutation(),
          listId: crypto.randomUUID(),
          items: [{ id: crypto.randomUUID(), rawText: "pane" }],
        }),
      ).rejects.toThrow(/forbidden/i);
    });
  });

  describe("listing", () => {
    it("orders by aisle, items without a product under other, then by name", async () => {
      await makeProduct("Zucchine", { categoryCode: "produce" });
      await makeProduct("Mele", { categoryCode: "produce" });
      await makeProduct("Latte", { categoryCode: "dairy" });
      await makeProduct("Spugne", { categoryCode: null });

      for (const text of ["latte", "zzz sconosciuto", "spugne", "zucchine"]) {
        await add(text);
      }
      await add("mele");
      await add("aaa sconosciuto");

      const names = (await getItems(deps(), owner, listId)).map(
        (item) => item.product?.name ?? item.rawText,
      );
      expect(names).toEqual([
        "Mele",
        "Zucchine",
        "Latte",
        "aaa sconosciuto",
        "Spugne",
        "zzz sconosciuto",
      ]);
    });

    it("is open to a Viewer, closed to a non-member", async () => {
      await add("pane");
      const viewer = await member(Role.Viewer);
      const stranger = await makeUser(harness, MAIN_TENANT_ID);

      expect(await getItems(deps(), viewer, listId)).toHaveLength(1);
      await expect(getItems(deps(), stranger, listId)).rejects.toThrow(
        /forbidden/i,
      );
    });

    it("shows a replayed mutation's items only to who can still read the list", async () => {
      const input = {
        ...mutation(),
        listId,
        items: [{ id: crypto.randomUUID(), rawText: "pane" }],
      };
      await createItems(deps(), owner, input);
      const stranger = await makeUser(harness, MAIN_TENANT_ID);

      await expect(createItems(deps(), stranger, input)).rejects.toThrow(
        /forbidden/i,
      );
    });
  });

  describe("updating", () => {
    it("writes quantity, unit and note, and publishes the item", async () => {
      const item = await add("mele");

      const updated = await updateItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId: item.id,
        quantity: 1.5,
        unitCode: "kg",
        note: "golden",
      });

      expect(updated).toMatchObject({
        quantity: 1.5,
        unitCode: "kg",
        note: "golden",
      });
      expect(updated!.updatedAt > item.updatedAt).toBe(true);
      expect(events.events).toEqual([
        { type: "item.upserted", listId, item: updated },
      ]);
    });

    it("leaves untouched the fields not sent", async () => {
      const item = await add("2 kg mele", { note: "golden" });

      const updated = await updateItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId: item.id,
        note: null,
      });

      expect(updated).toMatchObject({
        quantity: 2,
        unitCode: "kg",
        note: null,
      });
    });

    it("remembers the corrected measure on the product", async () => {
      const milk = await makeProduct("Latte");
      const item = await add("latte");

      await updateItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId: item.id,
        quantity: 3,
        unitCode: "l",
      });

      expect(await productRow(milk)).toMatchObject({
        useCount: 1,
        lastQuantity: 3,
        lastUnitCode: "l",
      });
    });

    it("is a silent no-op on an item that no longer exists", async () => {
      expect(
        await updateItem(deps(), owner, {
          ...mutation(),
          listId,
          itemId: crypto.randomUUID(),
          note: "x",
        }),
      ).toBeNull();
      expect(events.events).toEqual([]);
    });

    it("does not reach an item through another list", async () => {
      const item = await add("pane");
      const other = await newList();

      expect(
        await updateItem(deps(), owner, {
          ...mutation(),
          listId: other,
          itemId: item.id,
          note: "x",
        }),
      ).toBeNull();
      expect((await getItems(deps(), owner, listId))[0]?.note).toBeNull();
    });

    it("publishes nothing on a replay", async () => {
      const item = await add("pane");
      const input = { ...mutation(), listId, itemId: item.id, note: "x" };
      await updateItem(deps(), owner, input);
      events.reset();

      expect(await updateItem(deps(), owner, input)).toMatchObject({
        note: "x",
      });
      expect(events.events).toEqual([]);
    });

    it("is refused to a Shopper", async () => {
      const item = await add("pane");
      const shopper = await member(Role.Shopper);

      await expect(
        updateItem(deps(), shopper, {
          ...mutation(),
          listId,
          itemId: item.id,
          note: "x",
        }),
      ).rejects.toThrow(/forbidden/i);
    });
  });

  describe("correcting the product", () => {
    const link = (
      itemId: string,
      product: NonNullable<Parameters<typeof updateItem>[2]["product"]>,
      extra: { quantity?: number; unitCode?: "kg" } = {},
    ) =>
      updateItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId,
        product,
        ...extra,
      });

    const aliases = () =>
      harness.db
        .select({
          text: productAliases.normalizedText,
          productId: productAliases.productId,
          source: productAliases.source,
        })
        .from(productAliases);

    it("links an existing product and marks the item manual", async () => {
      const milk = await makeProduct("Latte parzialmente scremato");
      const item = await add("latte ps");

      const updated = await link(item.id, { productId: milk });

      expect(updated).toMatchObject({
        rawText: "latte ps",
        product: { id: milk, name: "Latte parzialmente scremato" },
        resolution: "manual",
      });
      expect(events.events).toEqual([
        { type: "item.upserted", listId, item: updated },
        {
          type: "product.upserted",
          tenantId: MAIN_TENANT_ID,
          productIds: [milk],
        },
      ]);
    });

    it("teaches the text, without its quantity, to the whole tenant", async () => {
      const milk = await makeProduct("Latte parzialmente scremato");
      const item = await add("2 l Latte PS");

      await link(item.id, { productId: milk });

      expect(await aliases()).toEqual([
        { text: "latte ps", productId: milk, source: "user_correction" },
      ]);
      const other = await newList();
      const [next] = await createItems(deps(), owner, {
        ...mutation(),
        listId: other,
        items: [{ id: crypto.randomUUID(), rawText: "latte ps x2" }],
      });
      expect(next).toMatchObject({
        product: { id: milk },
        resolution: "resolved",
      });
    });

    it("overwrites what the text led to before", async () => {
      await makeProduct("Uova");
      const organic = await makeProduct("Uova biologiche");
      const item = await add("uova");

      await link(item.id, { productId: organic });

      expect(await aliases()).toEqual([
        { text: "uova", productId: organic, source: "user_correction" },
      ]);
    });

    it("creates the product named by the user", async () => {
      const item = await add("2 kg roba strana");

      const updated = await link(item.id, {
        name: "Patate novelle",
        categoryCode: "produce",
      });

      expect(updated).toMatchObject({
        product: { name: "Patate novelle", categoryCode: "produce" },
        resolution: "manual",
      });
      expect(await productRow(updated!.product!.id)).toMatchObject({
        normalizedName: "patate novelle",
        origin: "user",
        createdBy: owner,
        useCount: 1,
        lastQuantity: 2,
        lastUnitCode: "kg",
      });
    });

    it("takes the product a new name already belongs to, as it is", async () => {
      const potatoes = await makeProduct("Patate", { categoryCode: "produce" });
      const item = await add("tuberi");

      const updated = await link(item.id, {
        name: "PATATE",
        categoryCode: "other",
      });

      expect(updated?.product).toEqual({
        id: potatoes,
        name: "Patate",
        categoryCode: "produce",
      });
      expect(await harness.db.select().from(products)).toHaveLength(1);
    });

    it("counts the use of the linked product with the item's measure", async () => {
      const apples = await makeProduct("Mele");
      const item = await add("frutta");

      await link(
        item.id,
        { productId: apples },
        { quantity: 3, unitCode: "kg" },
      );

      expect(await productRow(apples)).toMatchObject({
        useCount: 1,
        lastQuantity: 3,
        lastUnitCode: "kg",
      });
    });

    it("refuses a product of another tenant and changes nothing", async () => {
      const theirs = await makeProduct("Latte", { tenantId: OTHER_TENANT_ID });
      const item = await add("latte");

      await expect(link(item.id, { productId: theirs })).rejects.toThrow(
        /product not existing/i,
      );
      expect((await getItems(deps(), owner, listId))[0]).toEqual(item);
      expect(await aliases()).toEqual([]);
    });

    it("refuses a name with nothing to normalize", async () => {
      const item = await add("latte");

      await expect(link(item.id, { name: "!!!" })).rejects.toThrow(
        /letters or digits/i,
      );
    });

    it("creates nothing for an item that no longer exists", async () => {
      expect(
        await link(crypto.randomUUID(), { name: "Patate novelle" }),
      ).toBeNull();
      expect(await harness.db.select().from(products)).toEqual([]);
    });
  });

  describe("deleting", () => {
    it("removes the item and publishes it", async () => {
      const item = await add("pane");

      await deleteItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId: item.id,
      });

      expect(await getItems(deps(), owner, listId)).toEqual([]);
      expect(events.events).toEqual([
        { type: "item.deleted", listId, itemId: item.id },
      ]);
    });

    it("is a silent no-op on an item that no longer exists", async () => {
      await deleteItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId: crypto.randomUUID(),
      });

      expect(events.events).toEqual([]);
    });

    it("is refused to a Viewer", async () => {
      const item = await add("pane");
      const viewer = await member(Role.Viewer);

      await expect(
        deleteItem(deps(), viewer, { ...mutation(), listId, itemId: item.id }),
      ).rejects.toThrow(/forbidden/i);
      expect(await getItems(deps(), owner, listId)).toHaveLength(1);
    });
  });
});
