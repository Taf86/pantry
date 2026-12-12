import { describe, expect, it } from "vitest";

import { normalizeText } from "../src/item-text.js";
import type { CatalogAlias, CatalogProduct } from "../src/schemas/products.js";
import {
  buildSuggestionIndex,
  MAX_SUGGESTIONS,
  suggestProducts,
} from "../src/suggest.js";

let nextId = 0;

const product = (
  name: string,
  extra: Partial<CatalogProduct> = {},
): CatalogProduct => ({
  id: `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}`,
  name,
  normalizedName: normalizeText(name),
  categoryCode: "other",
  lastQuantity: null,
  lastUnitCode: null,
  useCount: 0,
  lastUsedAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...extra,
});

const alias = (text: string, of: CatalogProduct): CatalogAlias => ({
  normalizedText: normalizeText(text),
  productId: of.id,
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const names = (
  products: CatalogProduct[],
  aliases: CatalogAlias[],
  text: string,
) =>
  suggestProducts(buildSuggestionIndex(products, aliases), text).map(
    (s) => s.product.name,
  );

describe("suggestProducts", () => {
  it("ranks exact, then start, then words, then inside", () => {
    const products = [
      product("Latte di soia"),
      product("Latte"),
      product("Cioccolato al latte"),
      product("Pane"),
      product("Fiocchi di latte"),
    ];
    expect(names(products, [], "latte")).toEqual([
      "Latte",
      "Latte di soia",
      "Cioccolato al latte",
      "Fiocchi di latte",
    ]);
  });

  it("matches words in any order, by their start", () => {
    const products = [product("Prosciutto crudo"), product("Prosciutto cotto")];
    expect(names(products, [], "crudo prosc")).toEqual(["Prosciutto crudo"]);
  });

  it("ignores case, accents and punctuation", () => {
    expect(names([product("Caffè macinato")], [], "CAFFE'")).toEqual([
      "Caffè macinato",
    ]);
  });

  it("finds a product by its aliases, once", () => {
    const milk = product("Latte parzialmente scremato");
    const products = [milk];
    const aliases = [alias("latte ps", milk), alias("latte", milk)];
    const found = suggestProducts(
      buildSuggestionIndex(products, aliases),
      "latte",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.match).toBe("exact");
  });

  it("skips aliases of products it does not know", () => {
    const ghost = product("Fantasma");
    expect(names([], [alias("fantasma", ghost)], "fant")).toEqual([]);
  });

  it("breaks ties by use, then by last use", () => {
    const products = [
      product("Mele rosse", { useCount: 1, lastUsedAt: "2026-12-05T00:00Z" }),
      product("Mele gialle", { useCount: 4 }),
      product("Mele verdi", { useCount: 1, lastUsedAt: "2026-12-08T00:00Z" }),
    ];
    expect(names(products, [], "mele")).toEqual([
      "Mele gialle",
      "Mele verdi",
      "Mele rosse",
    ]);
  });

  it("proposes the typed measure, else the product's last one", () => {
    const index = buildSuggestionIndex(
      [product("Mele", { lastQuantity: 1, lastUnitCode: "kg" })],
      [],
    );
    expect(suggestProducts(index, "me")[0]).toMatchObject({
      quantity: 1,
      unitCode: "kg",
    });
    expect(suggestProducts(index, "2 kg me")[0]).toMatchObject({
      quantity: 2,
      unitCode: "kg",
    });
    expect(suggestProducts(index, "6 me")[0]).toMatchObject({
      quantity: 6,
      unitCode: null,
    });
  });

  it("suggests nothing for blank text or no match", () => {
    const products = [product("Pane")];
    expect(names(products, [], "  ")).toEqual([]);
    expect(names(products, [], "...")).toEqual([]);
    expect(names(products, [], "zucchero")).toEqual([]);
  });

  it("returns at most the limit", () => {
    const products = Array.from({ length: 10 }, (_, i) =>
      product(`Pasta ${i}`),
    );
    expect(names(products, [], "pasta")).toHaveLength(MAX_SUGGESTIONS);
  });
});
