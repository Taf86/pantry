import { describe, expect, it } from "vitest";

import { MAX_NAME_LENGTH } from "../src/constants.js";
import {
  normalizeText,
  parseItemText,
  splitItemTexts,
} from "../src/item-text.js";

describe("normalizeText", () => {
  it.each([
    ["Latte  Parz. Scremato", "latte parz scremato"],
    ["Bottiglia d'acqua", "bottiglia d acqua"],
    ["Caffè", "caffe"],
    ["  PANE, integrale!  ", "pane integrale"],
    ["", ""],
  ])("%j → %j", (input, expected) => {
    expect(normalizeText(input)).toBe(expected);
  });
});

describe("parseItemText", () => {
  it.each([
    // leading quantity
    ["2 kg mele", { name: "mele", quantity: 2, unitCode: "kg" }],
    ["1,5 l latte", { name: "latte", quantity: 1.5, unitCode: "l" }],
    ["1.5 l latte", { name: "latte", quantity: 1.5, unitCode: "l" }],
    ["6 uova", { name: "uova", quantity: 6 }],
    ["2kg mele", { name: "mele", quantity: 2, unitCode: "kg" }],
    ["500g farina", { name: "farina", quantity: 500, unitCode: "g" }],
    ["2x latte", { name: "latte", quantity: 2 }],
    ["mezzo kg pane", { name: "pane", quantity: 0.5, unitCode: "kg" }],
    ["due mele", { name: "mele", quantity: 2 }],
    ["2 kg di mele", { name: "mele", quantity: 2, unitCode: "kg" }],
    ["1 l d'acqua", { name: "acqua", quantity: 1, unitCode: "l" }],
    [
      "un etto di prosciutto",
      { name: "prosciutto", quantity: 1, unitCode: "hg" },
    ],
    [
      "200 gr. Parmigiano",
      { name: "Parmigiano", quantity: 200, unitCode: "g" },
    ],
    // trailing quantity
    ["mele 2kg", { name: "mele", quantity: 2, unitCode: "kg" }],
    ["mele 2 kg", { name: "mele", quantity: 2, unitCode: "kg" }],
    ["prosciutto 2 etti", { name: "prosciutto", quantity: 2, unitCode: "hg" }],
    [
      "prosciutto due etti",
      { name: "prosciutto", quantity: 2, unitCode: "hg" },
    ],
    ["latte x2", { name: "latte", quantity: 2 }],
    ["latte x 2", { name: "latte", quantity: 2 }],
    ["latte 2", { name: "latte", quantity: 2 }],
    ["Coca Cola 1,5 lt", { name: "Coca Cola", quantity: 1.5, unitCode: "l" }],
    // containers are not units
    [
      "2 confezioni di biscotti",
      { name: "confezioni di biscotti", quantity: 2 },
    ],
    ["bottiglia d'acqua", { name: "bottiglia d'acqua" }],
    // not understood: returned whole
    ["latte", { name: "latte" }],
    ["una mela", { name: "una mela" }],
    ["1,5 pz uova", { name: "1,5 pz uova" }],
    ["latte 0", { name: "latte 0" }],
    ["2", { name: "2" }],
    ["2 kg", { name: "2 kg" }],
    ["vitamina b12", { name: "vitamina b12" }],
    [
      "latte 2 parzialmente scremato",
      { name: "latte 2 parzialmente scremato" },
    ],
    ["  pane   integrale ", { name: "pane integrale" }],
    ["", { name: "" }],
  ])("%j", (input, expected) => {
    expect(parseItemText(input)).toEqual(expected);
  });

  it("rejects quantities above the cap", () => {
    expect(parseItemText("2000000 g farina")).toEqual({
      name: "2000000 g farina",
    });
  });

  it("rounds to three decimals", () => {
    expect(parseItemText("1,23456 kg mele").quantity).toBe(1.235);
  });
});

describe("splitItemTexts", () => {
  it("splits on lines, semicolons and commas", () => {
    expect(splitItemTexts("latte\npane, uova;burro\r\nmele")).toEqual([
      "latte",
      "pane",
      "uova",
      "burro",
      "mele",
    ]);
  });

  it("keeps a decimal comma", () => {
    expect(splitItemTexts("1,5 l latte, pane")).toEqual([
      "1,5 l latte",
      "pane",
    ]);
  });

  it("drops bullets and empty entries", () => {
    expect(splitItemTexts("- latte\n* pane\n• uova\n\n  ,  ")).toEqual([
      "latte",
      "pane",
      "uova",
    ]);
  });

  it("caps each entry at the name length", () => {
    const [entry] = splitItemTexts("a".repeat(MAX_NAME_LENGTH + 10));
    expect(entry).toHaveLength(MAX_NAME_LENGTH);
  });
});
