import { CategoryCodes, UnitCodes } from "@pantry/shared";
import { describe, expect, it } from "vitest";

import en from "@/lib/i18next/locales/en.json";
import it_ from "@/lib/i18next/locales/it.json";

describe.each([
  ["en", en],
  ["it", it_],
])("%s lookups translations", (_, locale) => {
  it("covers exactly the categories", () => {
    expect(Object.keys(locale.category).sort()).toEqual(
      [...CategoryCodes].sort(),
    );
  });

  it("covers exactly the units", () => {
    expect(Object.keys(locale.unit).sort()).toEqual([...UnitCodes].sort());
  });
});
