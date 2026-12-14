import {
  categoryCodeSchema,
  findUnit,
  MAX_NAME_LENGTH,
  MAX_QUANTITY,
  normalizeText,
  unitCodeSchema,
} from "@pantry/shared";
import * as z from "zod";

import { candidateRef } from "./prompt.js";
import type { AiAnswer, AiRequestItem } from "./types.js";

/** The envelope: anything else means the provider did not do its job. */
const envelopeSchema = z.object({ items: z.array(z.unknown()) });

/** One answer, checked on its own: a bad one costs only its item. */
const answerSchema = z.object({
  ref: z.union([z.string(), z.number()]).transform(String),
  productId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  categoryCode: categoryCodeSchema,
  quantity: z
    .number()
    .positive()
    .max(MAX_QUANTITY)
    .transform((quantity) => Math.round(quantity * 1000) / 1000)
    .nullable()
    .optional(),
  unitCode: unitCodeSchema.nullable().optional(),
});

/**
 * Reads the content of a completion. Null when it is not the JSON asked for,
 * which sends the batch to the next provider; otherwise the valid answers by
 * ref, the invalid ones left out.
 *
 * An answer is valid when its ref is one of the batch, its product one of that
 * item's candidates, its codes known, its name not blank once normalized, and
 * its quantity fits its unit.
 */
export const readAnswers = (
  content: string,
  items: readonly AiRequestItem[],
): Map<string, AiAnswer> | null => {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return null;
  }
  const envelope = envelopeSchema.safeParse(json);
  if (!envelope.success) return null;

  const byRef = new Map(items.map((item) => [item.ref, item]));
  const answers = new Map<string, AiAnswer>();

  for (const raw of envelope.data.items) {
    const parsed = answerSchema.safeParse(raw);
    if (!parsed.success) continue;
    const answer = parsed.data;

    const item = byRef.get(answer.ref);
    if (!item || answers.has(answer.ref)) continue;
    if (!normalizeText(answer.name)) continue;

    let productId: string | null = null;
    if (answer.productId != null) {
      const index = item.candidates.findIndex(
        (_, i) => candidateRef(i) === answer.productId,
      );
      const candidate = item.candidates[index];
      if (!candidate) continue;
      productId = candidate.id;
    }

    const quantity = answer.quantity ?? null;
    const unitCode = answer.unitCode ?? null;
    if (quantity !== null && quantity <= 0) continue; // rounded to nothing
    if (unitCode !== null && quantity === null) continue;
    if (
      unitCode !== null &&
      quantity !== null &&
      !Number.isInteger(quantity) &&
      !findUnit(unitCode).allowsDecimal
    ) {
      continue;
    }

    answers.set(answer.ref, {
      productId,
      name: answer.name,
      categoryCode: answer.categoryCode,
      quantity,
      unitCode,
    });
  }

  return answers;
};
