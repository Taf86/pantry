import {
  FALLBACK_CATEGORY,
  type CategoryCode,
  type ListItem,
  type UnitCode,
} from "@pantry/shared";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

/** Quantities are stored with up to three decimals. */
const MAX_FRACTION_DIGITS = 3;

/** "2 kg", "1,5 l", "6" (a count without a unit), or "" without a quantity. */
export const useFormatMeasure = () => {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  return useCallback(
    (quantity: number | null, unitCode: UnitCode | null): string => {
      if (quantity === null) return "";
      const amount = quantity.toLocaleString(language, {
        maximumFractionDigits: MAX_FRACTION_DIGITS,
      });
      return unitCode ? `${amount} ${t(`unit.${unitCode}`)}` : amount;
    },
    [t, language],
  );
};

/** A quantity as typed, with either decimal separator; NaN when it is not one. */
export const parseQuantity = (text: string): number =>
  /^\d+(?:[.,]\d+)?$/.test(text.trim())
    ? Number(text.trim().replace(",", "."))
    : Number.NaN;

/** A quantity as it is edited: in the user's language, without grouping. */
export const quantityText = (
  quantity: number | null,
  language: string | undefined,
): string =>
  quantity === null
    ? ""
    : quantity.toLocaleString(language, {
        maximumFractionDigits: MAX_FRACTION_DIGITS,
        useGrouping: false,
      });

export type CategoryGroup = { code: CategoryCode; items: ListItem[] };

/** Items come sorted by aisle, so a group ends where the category changes. */
export const groupByCategory = (
  items: readonly ListItem[],
): CategoryGroup[] => {
  const groups: CategoryGroup[] = [];
  for (const item of items) {
    const code = item.product?.categoryCode ?? FALLBACK_CATEGORY;
    const last = groups.at(-1);
    if (last?.code === code) last.items.push(item);
    else groups.push({ code, items: [item] });
  }
  return groups;
};
