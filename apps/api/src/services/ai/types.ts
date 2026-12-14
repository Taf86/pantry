import type { CategoryCode, UnitCode } from "@pantry/shared";

/** A product the text may already be. */
export type AiCandidate = {
  id: string;
  name: string;
  categoryCode: CategoryCode | null;
};

/** An item text to structure, with what the local parser found in it. */
export type AiRequestItem = {
  /** Unique within the batch: the answer is matched back by it. */
  ref: string;
  /** The text without quantity and unit. */
  text: string;
  quantity: number | null;
  unitCode: UnitCode | null;
  candidates: AiCandidate[];
};

/** What the AI made of one text, already validated. */
export type AiAnswer = {
  /** One of the item's candidates, or null for a new product. */
  productId: string | null;
  name: string;
  categoryCode: CategoryCode;
  quantity: number | null;
  unitCode: UnitCode | null;
};

export interface ItemResolver {
  /**
   * Answers by ref, leaving out the items whose answer was not valid; null
   * when no provider could be reached.
   */
  resolve(
    items: readonly AiRequestItem[],
  ): Promise<Map<string, AiAnswer> | null>;
}
