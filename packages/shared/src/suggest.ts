import type { UnitCode } from "./catalog.js";
import { normalizeText, parseItemText } from "./item-text.js";
import type { CatalogAlias, CatalogProduct } from "./schemas/products.js";

/**
 * Suggestions while typing an item (docs/list-items.md §5.2): computed on the
 * client, from the catalog it keeps, at every key and without network.
 */

/** Suggestions shown at most. */
export const MAX_SUGGESTIONS = 6;

/**
 * How well a text of the product matches what was typed, best first:
 * - `exact`: the same text;
 * - `start`: the text starts with what was typed ("lat" → "latte intero");
 * - `words`: every word typed starts a word of the text, in any order
 *   ("crudo prosc" → "prosciutto crudo");
 * - `inside`: what was typed is somewhere in the text ("scremato").
 */
export const MatchKinds = ["exact", "start", "words", "inside"] as const;
export type MatchKind = (typeof MatchKinds)[number];

const MATCH_RANK: Readonly<Record<MatchKind, number>> = {
  exact: 0,
  start: 1,
  words: 2,
  inside: 3,
};

export type Suggestion = {
  product: CatalogProduct;
  match: MatchKind;
  /** What was typed, else the product's last one. */
  quantity: number | null;
  unitCode: UnitCode | null;
};

type IndexedText = { text: string; words: string[] };

type IndexedProduct = { product: CatalogProduct; texts: IndexedText[] };

/** The catalog prepared once for many lookups. */
export type SuggestionIndex = readonly IndexedProduct[];

const indexText = (text: string): IndexedText => ({
  text,
  words: text.split(" "),
});

/**
 * Indexes every product under its name and the texts of its aliases. An alias
 * of a product the catalog does not have (yet) is skipped.
 */
export const buildSuggestionIndex = (
  products: readonly CatalogProduct[],
  aliases: readonly CatalogAlias[],
): SuggestionIndex => {
  const byId = new Map<string, IndexedProduct>();
  for (const product of products) {
    byId.set(product.id, {
      product,
      texts: [indexText(product.normalizedName)],
    });
  }
  for (const alias of aliases) {
    const entry = byId.get(alias.productId);
    if (entry && alias.normalizedText !== entry.product.normalizedName) {
      entry.texts.push(indexText(alias.normalizedText));
    }
  }
  return [...byId.values()];
};

/** Every word typed starts a different word of the text. */
const wordsMatch = (typed: readonly string[], words: readonly string[]) => {
  const free = [...words];
  return typed.every((word) => {
    const at = free.findIndex((candidate) => candidate.startsWith(word));
    if (at === -1) return false;
    free.splice(at, 1);
    return true;
  });
};

const matchText = (
  query: string,
  queryWords: readonly string[],
  { text, words }: IndexedText,
): MatchKind | undefined => {
  if (text === query) return "exact";
  if (text.startsWith(query)) return "start";
  if (wordsMatch(queryWords, words)) return "words";
  if (text.includes(query)) return "inside";
  return undefined;
};

const bestMatch = (
  query: string,
  queryWords: readonly string[],
  texts: readonly IndexedText[],
): MatchKind | undefined => {
  let best: MatchKind | undefined;
  for (const text of texts) {
    const kind = matchText(query, queryWords, text);
    if (kind && (best === undefined || MATCH_RANK[kind] < MATCH_RANK[best])) {
      best = kind;
    }
  }
  return best;
};

/** Better match first, then the most used, the latest used, by name. */
const compareSuggestions = (a: Suggestion, b: Suggestion): number =>
  MATCH_RANK[a.match] - MATCH_RANK[b.match] ||
  b.product.useCount - a.product.useCount ||
  (b.product.lastUsedAt ?? "").localeCompare(a.product.lastUsedAt ?? "") ||
  a.product.name.localeCompare(b.product.name, undefined, {
    sensitivity: "base",
  }) ||
  (a.product.id < b.product.id ? -1 : 1);

/**
 * The products that match the text as typed. Quantity and unit are taken out
 * first, so "2 kg me" suggests "Mele" with 2 kg; without a typed quantity the
 * product's last one is proposed.
 */
export const suggestProducts = (
  index: SuggestionIndex,
  text: string,
  limit = MAX_SUGGESTIONS,
): Suggestion[] => {
  const parsed = parseItemText(text);
  const query = normalizeText(parsed.name);
  if (!query) return [];
  const queryWords = query.split(" ");

  const found: Suggestion[] = [];
  for (const { product, texts } of index) {
    const match = bestMatch(query, queryWords, texts);
    if (!match) continue;
    const typed = parsed.quantity !== undefined;
    found.push({
      product,
      match,
      quantity: typed ? (parsed.quantity ?? null) : product.lastQuantity,
      unitCode: typed ? (parsed.unitCode ?? null) : product.lastUnitCode,
    });
  }
  return found.sort(compareSuggestions).slice(0, limit);
};
