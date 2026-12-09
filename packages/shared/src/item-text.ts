import { findUnit, UNIT_ALIASES, type UnitCode } from "./catalog.js";
import { MAX_NAME_LENGTH, MAX_QUANTITY } from "./constants.js";

/**
 * Text helpers for list items, used identically by client and server: the
 * client to suggest and to fill in quantities offline, the server to resolve
 * the same text to a product.
 */

/**
 * The form texts are compared in: lower case, no accents, every run of
 * punctuation or whitespace folded into a single space.
 */
export const normalizeText = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export type ParsedItemText = {
  /** What is left once quantity and unit are taken out, as typed. */
  name: string;
  quantity?: number;
  unitCode?: UnitCode;
};

/**
 * Splits "2 kg mele", "mele 2kg", "latte x2", "prosciutto 2 etti" into name,
 * quantity and unit. Quantities are recognised only at the start or at the end
 * of the text. Container words ("confezioni", "bottiglia") are not units and
 * stay in the name. Anything not understood is returned whole as the name.
 */
export const parseItemText = (text: string): ParsedItemText => {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const tokens = trimmed.split(" ");
  const whole: ParsedItemText = { name: trimmed };

  const match = matchLeading(tokens) ?? matchTrailing(tokens);
  if (!match) return whole;

  const name = match.rest.join(" ").trim();
  const quantity = Math.round(match.quantity * 1000) / 1000;

  if (!name || quantity <= 0 || quantity > MAX_QUANTITY) return whole;
  if (match.unitCode) {
    if (!Number.isInteger(quantity) && !findUnit(match.unitCode).allowsDecimal)
      return whole;
    return { name, quantity, unitCode: match.unitCode };
  }
  return { name, quantity };
};

/**
 * Splits pasted text into one entry per item: on new lines, semicolons and
 * commas, except a comma between two digits ("1,5 l latte").
 */
export const splitItemTexts = (text: string): string[] =>
  text
    .split(/\r?\n|;|(?<!\d),|,(?!\d)/)
    .map((entry) =>
      entry
        .trim()
        .replace(/^[-*•]\s*/, "")
        .slice(0, MAX_NAME_LENGTH)
        .trim(),
    )
    .filter((entry) => entry.length > 0);

type Match = {
  quantity: number;
  unitCode?: UnitCode;
  rest: string[];
};

const NUMBER = /^\d+(?:[.,]\d+)?$/;
const GLUED_UNIT = /^(\d+(?:[.,]\d+)?)(\p{L}+\.?)$/u;
const TIMES = /^(?:x(\d+)|(\d+)x)$/i;

/** Number words that count on their own: "due mele". */
const WORD_NUMBERS: Readonly<Record<string, number>> = {
  due: 2,
  tre: 3,
  quattro: 4,
  cinque: 5,
  sei: 6,
  sette: 7,
  otto: 8,
  nove: 9,
  dieci: 10,
};

/**
 * Number words that count only before a unit, so that "una mela" stays a name
 * while "un etto" and "mezzo kg" are quantities.
 */
const UNIT_WORD_NUMBERS: Readonly<Record<string, number>> = {
  ...WORD_NUMBERS,
  un: 1,
  uno: 1,
  una: 1,
  mezzo: 0.5,
  mezza: 0.5,
};

const toNumber = (token: string): number | undefined =>
  NUMBER.test(token) ? Number(token.replace(",", ".")) : undefined;

const toUnit = (token: string): UnitCode | undefined => {
  const key = normalizeText(token.replace(/\.$/, ""));
  return Object.hasOwn(UNIT_ALIASES, key) ? UNIT_ALIASES[key] : undefined;
};

const wordNumber = (token: string, beforeUnit: boolean): number | undefined => {
  const key = normalizeText(token);
  const words = beforeUnit ? UNIT_WORD_NUMBERS : WORD_NUMBERS;
  return Object.hasOwn(words, key) ? words[key] : undefined;
};

/** A single token carrying a quantity: "2kg", "x2", "2x". */
const singleToken = (
  token: string,
): { quantity: number; unitCode?: UnitCode } | undefined => {
  const glued = GLUED_UNIT.exec(token);
  if (glued) {
    const unitCode = toUnit(glued[2] ?? "");
    if (unitCode) return { quantity: toNumber(glued[1] ?? "") ?? 0, unitCode };
  }
  const times = TIMES.exec(token);
  if (times) return { quantity: Number(times[1] ?? times[2]) };
  return undefined;
};

/** A number followed by a unit: "2 kg", "mezzo kg", "due etti". */
const pairOf = (
  first: string | undefined,
  second: string | undefined,
): { quantity: number; unitCode: UnitCode } | undefined => {
  if (first === undefined || second === undefined) return undefined;
  const unitCode = toUnit(second);
  if (!unitCode) return undefined;
  const quantity = toNumber(first) ?? wordNumber(first, true);
  return quantity === undefined ? undefined : { quantity, unitCode };
};

const bareNumber = (token: string | undefined): number | undefined =>
  token === undefined
    ? undefined
    : (toNumber(token) ?? wordNumber(token, false));

const matchLeading = (tokens: string[]): Match | undefined => {
  const pair = pairOf(tokens[0], tokens[1]);
  if (pair) return { ...pair, rest: dropConnector(tokens.slice(2)) };

  const single = tokens[0] === undefined ? undefined : singleToken(tokens[0]);
  if (single) {
    const rest = tokens.slice(1);
    return { ...single, rest: single.unitCode ? dropConnector(rest) : rest };
  }

  const quantity = bareNumber(tokens[0]);
  return quantity === undefined
    ? undefined
    : { quantity, rest: tokens.slice(1) };
};

const matchTrailing = (tokens: string[]): Match | undefined => {
  const n = tokens.length;
  if (n < 2) return undefined;

  const pair = pairOf(tokens[n - 2], tokens[n - 1]);
  if (pair) return { ...pair, rest: tokens.slice(0, n - 2) };

  const single = singleToken(tokens[n - 1] as string);
  if (single) return { ...single, rest: tokens.slice(0, n - 1) };

  if (tokens[n - 2]?.toLowerCase() === "x") {
    const quantity = toNumber(tokens[n - 1] as string);
    if (quantity !== undefined)
      return { quantity, rest: tokens.slice(0, n - 2) };
  }

  const quantity = bareNumber(tokens[n - 1]);
  return quantity === undefined
    ? undefined
    : { quantity, rest: tokens.slice(0, n - 1) };
};

/** "2 kg di mele" → "mele", "1 l d'acqua" → "acqua". */
const dropConnector = (rest: string[]): string[] => {
  const [first, ...others] = rest;
  if (first === undefined) return rest;
  if (first.toLowerCase() === "di") return others;
  const elided = /^d['’](.+)$/i.exec(first);
  return elided ? [elided[1] as string, ...others] : rest;
};
