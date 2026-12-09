import { normalizeText } from "@pantry/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { productAliases } from "../../src/db/schema/product-aliases.js";
import { products } from "../../src/db/schema/products.js";
import { tenants } from "../../src/db/schema/tenants.js";
import {
  MAX_CANDIDATES,
  resolveItemText,
} from "../../src/services/items/resolve.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  OTHER_TENANT_ID,
  type Harness,
} from "../helpers/harness.js";

describe("item text resolution without ai", () => {
  let harness: Harness;

  const makeProduct = async (
    name: string,
    overrides: { tenantId?: string; useCount?: number } = {},
  ): Promise<string> => {
    const id = crypto.randomUUID();
    await harness.db.insert(products).values({
      id,
      tenantId: overrides.tenantId ?? MAIN_TENANT_ID,
      name,
      normalizedName: normalizeText(name),
      categoryCode: "other",
      origin: "user",
      useCount: overrides.useCount ?? 0,
    });
    return id;
  };

  const makeAlias = async (
    text: string,
    productId: string,
    tenantId = MAIN_TENANT_ID,
  ): Promise<void> => {
    await harness.db.insert(productAliases).values({
      tenantId,
      normalizedText: normalizeText(text),
      productId,
      source: "user_correction",
    });
  };

  const aliasesOf = (tenantId = MAIN_TENANT_ID) =>
    harness.db
      .select({
        normalizedText: productAliases.normalizedText,
        productId: productAliases.productId,
        source: productAliases.source,
      })
      .from(productAliases)
      .where(eq(productAliases.tenantId, tenantId));

  const resolve = (rawText: string, tenantId = MAIN_TENANT_ID) =>
    resolveItemText(harness.db, tenantId, rawText);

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
  });

  describe("by alias", () => {
    it("resolves a text already seen", async () => {
      const milk = await makeProduct("Latte parzialmente scremato");
      await makeAlias("latte ps", milk);

      expect(await resolve("Latte PS")).toEqual({
        status: "resolved",
        productId: milk,
        by: "alias",
      });
    });

    it("takes quantity and unit out of the text first", async () => {
      const apples = await makeProduct("Mele golden");
      await makeAlias("mele", apples);

      for (const text of ["2 kg mele", "mele 2kg", "mele x3", "6 mele"]) {
        expect(await resolve(text)).toMatchObject({ productId: apples });
      }
    });

    it("wins over a product named like the text", async () => {
      const corrected = await makeProduct("Uova biologiche");
      await makeProduct("Uova");
      await makeAlias("uova", corrected);

      expect(await resolve("uova")).toMatchObject({
        productId: corrected,
        by: "alias",
      });
    });

    it("ignores the aliases of another tenant", async () => {
      const theirs = await makeProduct("Latte", { tenantId: OTHER_TENANT_ID });
      await makeAlias("latte", theirs, OTHER_TENANT_ID);

      expect(await resolve("latte")).toEqual({
        status: "unresolved",
        candidates: [],
      });
    });
  });

  describe("by exact name", () => {
    it("resolves a text equal to a product name once normalized", async () => {
      const coffee = await makeProduct("Caffè macinato");

      expect(await resolve("1 caffe' MACINATO")).toEqual({
        status: "resolved",
        productId: coffee,
        by: "name",
      });
    });

    it("records the text as an exact alias, used from then on", async () => {
      const coffee = await makeProduct("Caffè macinato");

      await resolve("caffe macinato x2");

      expect(await aliasesOf()).toEqual([
        {
          normalizedText: "caffe macinato",
          productId: coffee,
          source: "exact",
        },
      ]);
      expect(await resolve("Caffè macinato")).toMatchObject({ by: "alias" });
    });

    it("ignores the products of another tenant", async () => {
      await makeProduct("Pane", { tenantId: OTHER_TENANT_ID });

      expect(await resolve("pane")).toMatchObject({ status: "unresolved" });
      expect(await aliasesOf()).toEqual([]);
    });
  });

  describe("by similarity", () => {
    it("takes a close and clearly best product", async () => {
      const ham = await makeProduct("Prosciutto crudo");
      await makeProduct("Prosciutto cotto");

      expect(await resolve("prosciuto crudo 2 etti")).toEqual({
        status: "resolved",
        productId: ham,
        by: "similar",
      });
    });

    it("does not record an alias for a match by similarity", async () => {
      await makeProduct("Prosciutto crudo");

      await resolve("prosciuto crudo");

      expect(await aliasesOf()).toEqual([]);
    });

    it("leaves unresolved a product that only looks alike", async () => {
      const cooked = await makeProduct("Prosciutto crudo");

      const resolution = await resolve("prosciutto cotto");

      expect(resolution).toMatchObject({
        status: "unresolved",
        candidates: [{ id: cooked, name: "Prosciutto crudo" }],
      });
    });

    it("leaves unresolved when the second candidate is as close", async () => {
      await makeProduct("Prosciutto crudo");
      await makeProduct("Prosciuto cruda");

      const resolution = await resolve("prosciuto crudo");

      expect(resolution.status).toBe("unresolved");
      if (resolution.status !== "unresolved") return;
      expect(resolution.candidates.map((c) => c.name)).toEqual([
        "Prosciutto crudo",
        "Prosciuto cruda",
      ]);
    });

    it("returns at most the closest candidates, best first", async () => {
      const names = Array.from(
        { length: MAX_CANDIDATES + 3 },
        (_, i) => `Pasta formato ${"x".repeat(i + 1)}`,
      );
      for (const name of names) await makeProduct(name);

      const resolution = await resolve("pasta formato");

      expect(resolution.status).toBe("unresolved");
      if (resolution.status !== "unresolved") return;
      expect(resolution.candidates).toHaveLength(MAX_CANDIDATES);
      const similarities = resolution.candidates.map((c) => c.similarity);
      expect(similarities).toEqual([...similarities].sort((a, b) => b - a));
      expect(resolution.candidates[0]?.name).toBe("Pasta formato x");
    });

    it("breaks ties by use count", async () => {
      await makeProduct("Mela verde", { useCount: 1 });
      const used = await makeProduct("Mela rossa", { useCount: 9 });

      const resolution = await resolve("mela");

      expect(resolution).toMatchObject({
        status: "unresolved",
        candidates: [{ id: used }, { name: "Mela verde" }],
      });
    });

    it("leaves out products too far from the text", async () => {
      await makeProduct("Detersivo lavatrice");

      expect(await resolve("zucchine")).toEqual({
        status: "unresolved",
        candidates: [],
      });
    });

    it("only looks at the tenant's own products", async () => {
      await makeProduct("Prosciutto crudo", { tenantId: OTHER_TENANT_ID });

      expect(await resolve("prosciuto crudo")).toEqual({
        status: "unresolved",
        candidates: [],
      });
    });
  });

  it("leaves unresolved a text with nothing to compare", async () => {
    await makeProduct("Pane");

    expect(await resolve("!!!")).toEqual({
      status: "unresolved",
      candidates: [],
    });
  });

  it("writes the alias inside the caller's transaction", async () => {
    await makeProduct("Pane");

    await harness.db
      .transaction(async (tx) => {
        await resolveItemText(tx, MAIN_TENANT_ID, "pane");
        tx.rollback();
      })
      .catch(() => undefined);

    expect(
      await harness.db
        .select()
        .from(productAliases)
        .where(
          and(
            eq(productAliases.tenantId, MAIN_TENANT_ID),
            eq(productAliases.normalizedText, "pane"),
          ),
        ),
    ).toEqual([]);
  });
});
