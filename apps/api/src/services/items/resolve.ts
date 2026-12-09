import {
  normalizeText,
  parseItemText,
  type CategoryCode,
} from "@pantry/shared";
import { and, desc, eq, sql } from "drizzle-orm";

import type { Executor } from "../../db/client.js";
import { productAliases } from "../../db/schema/product-aliases.js";
import { products } from "../../db/schema/products.js";

/**
 * Trigram similarity below which a product is not even a candidate. It must
 * not be lower than `pg_trgm.similarity_threshold` (0.3 by default): the `%`
 * operator that lets the GIN index prefilter uses that setting.
 */
export const MIN_CANDIDATE_SIMILARITY = 0.3;

/**
 * Similarity from which the best candidate is taken without asking anyone.
 * High on purpose: a wrong product is worse than an unresolved item. It accepts
 * typos in longer names ("prosciuto crudo", 0.83) and keeps apart products
 * that only look alike ("fagioli" / "fagiolini", 0.64; "prosciutto cotto" /
 * "prosciutto crudo", 0.60). Plurals ("limone" / "limoni", 0.56) are left to
 * the AI.
 */
export const ACCEPT_SIMILARITY = 0.8;

/** How far the best candidate must be ahead of the second to be taken. */
export const ACCEPT_MARGIN = 0.1;

/** Candidates kept, and handed to the AI once it exists. */
export const MAX_CANDIDATES = 8;

export type ResolutionCandidate = {
  id: string;
  name: string;
  categoryCode: CategoryCode | null;
  similarity: number;
};

export type TextResolution =
  | { status: "resolved"; productId: string; by: "alias" | "name" | "similar" }
  | { status: "unresolved"; candidates: ResolutionCandidate[] };

/**
 * Steps 1–3 of the resolution of a free text (docs/list-items.md §5.3): the
 * alias of the text, then a product with that exact name, then the only close
 * enough product by trigram similarity. Quantity and unit are taken out of the
 * text first, so "2 kg mele" and "mele" lead to the same product. Run it in the
 * transaction that writes the item: a match by name records its alias.
 */
export const resolveItemText = async (
  tx: Executor,
  tenantId: string,
  rawText: string,
): Promise<TextResolution> => {
  const text = normalizeText(parseItemText(rawText).name);
  if (!text) return { status: "unresolved", candidates: [] };

  const [alias] = await tx
    .select({ productId: productAliases.productId })
    .from(productAliases)
    .where(
      and(
        eq(productAliases.tenantId, tenantId),
        eq(productAliases.normalizedText, text),
      ),
    )
    .limit(1);
  if (alias) {
    return { status: "resolved", productId: alias.productId, by: "alias" };
  }

  const [named] = await tx
    .select({ id: products.id })
    .from(products)
    .where(
      and(eq(products.tenantId, tenantId), eq(products.normalizedName, text)),
    )
    .limit(1);
  if (named) {
    // A concurrent resolution may have written the same alias: either way
    // it points at this product.
    await tx
      .insert(productAliases)
      .values({
        tenantId,
        normalizedText: text,
        productId: named.id,
        source: "exact",
      })
      .onConflictDoNothing();
    return { status: "resolved", productId: named.id, by: "name" };
  }

  const candidates = await findCandidates(tx, tenantId, text);
  const [best, second] = candidates;
  if (
    best &&
    best.similarity >= ACCEPT_SIMILARITY &&
    best.similarity - (second?.similarity ?? 0) >= ACCEPT_MARGIN
  ) {
    return { status: "resolved", productId: best.id, by: "similar" };
  }

  return { status: "unresolved", candidates };
};

const findCandidates = async (
  tx: Executor,
  tenantId: string,
  text: string,
): Promise<ResolutionCandidate[]> => {
  const similarity = sql<number>`similarity(${products.normalizedName}, ${text})`;

  const rows = await tx
    .select({
      id: products.id,
      name: products.name,
      categoryCode: products.categoryCode,
      similarity,
    })
    .from(products)
    .where(
      and(
        eq(products.tenantId, tenantId),
        sql`${products.normalizedName} % ${text}`,
        sql`${similarity} >= ${MIN_CANDIDATE_SIMILARITY}`,
      ),
    )
    .orderBy(desc(similarity), desc(products.useCount), products.id)
    .limit(MAX_CANDIDATES);

  return rows.map((row) => ({
    ...row,
    categoryCode: row.categoryCode as CategoryCode | null,
    similarity: Number(row.similarity),
  }));
};
