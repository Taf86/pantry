import { describe, expect, it } from "vitest";

import type { AiProvider } from "../../src/config/env.js";
import { loadConfig } from "../../src/config/env.js";
import { readAnswers } from "../../src/services/ai/answer.js";
import {
  createChatResolver,
  retryAfterMs,
} from "../../src/services/ai/resolver.js";
import type { AiRequestItem } from "../../src/services/ai/types.js";
import { silentLogger } from "../helpers/harness.js";

const primary: AiProvider = {
  name: "primary:groq.test",
  baseUrl: "https://groq.test/v1",
  apiKey: "key-primary",
  model: "model-a",
};
const fallback: AiProvider = {
  name: "fallback:gemini.test",
  baseUrl: "https://gemini.test/v1",
  apiKey: "key-fallback",
  model: "model-b",
};

const MILK_ID = "0190a000-0000-7000-8000-000000000001";

const items: AiRequestItem[] = [
  {
    ref: "1",
    text: "latte ps",
    quantity: null,
    unitCode: null,
    candidates: [
      {
        id: MILK_ID,
        name: "Latte parzialmente scremato",
        categoryCode: "dairy",
      },
    ],
  },
  {
    ref: "2",
    text: "confezioni di biscotti",
    quantity: 2,
    unitCode: null,
    candidates: [],
  },
];

const goodContent = JSON.stringify({
  items: [
    {
      ref: "1",
      productId: "p1",
      name: "Latte parzialmente scremato",
      categoryCode: "dairy",
      quantity: null,
      unitCode: null,
    },
    {
      ref: "2",
      productId: null,
      name: "Biscotti",
      categoryCode: "breakfast",
      quantity: 2,
      unitCode: "pc",
    },
  ],
});

const completion = (content: string, status = 200, headers = {}) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { total_tokens: 42 },
    }),
    { status, headers: { "content-type": "application/json", ...headers } },
  );

type Call = { url: string; body: Record<string, unknown>; auth: string };

const fakeFetch = (
  responses: Array<Response | Error | ((call: Call) => Response)>,
) => {
  const calls: Call[] = [];
  const fetch = ((url: string, init: RequestInit) => {
    const call = {
      url,
      body: JSON.parse(init.body as string) as Record<string, unknown>,
      auth: new Headers(init.headers).get("authorization") ?? "",
    };
    calls.push(call);
    const next = responses.shift();
    if (!next) return Promise.reject(new Error("unexpected call"));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(typeof next === "function" ? next(call) : next);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
};

describe("chat resolver", () => {
  it("asks the primary and maps candidate refs back to product ids", async () => {
    const { fetch, calls } = fakeFetch([completion(goodContent)]);
    const resolver = createChatResolver({
      providers: [primary, fallback],
      logger: silentLogger(),
      fetch,
    });

    const answers = await resolver.resolve(items);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://groq.test/v1/chat/completions");
    expect(calls[0]?.auth).toBe("Bearer key-primary");
    expect(calls[0]?.body).toMatchObject({
      model: "model-a",
      response_format: { type: "json_object" },
    });
    expect(answers?.get("1")).toEqual({
      productId: MILK_ID,
      name: "Latte parzialmente scremato",
      categoryCode: "dairy",
      quantity: null,
      unitCode: null,
    });
    expect(answers?.get("2")).toMatchObject({
      productId: null,
      name: "Biscotti",
      quantity: 2,
      unitCode: "pc",
    });
  });

  it("sends texts and candidate names only, never product ids", async () => {
    const { fetch, calls } = fakeFetch([completion(goodContent)]);
    const resolver = createChatResolver({
      providers: [primary],
      logger: silentLogger(),
      fetch,
    });

    await resolver.resolve(items);

    const sent = JSON.stringify(calls[0]?.body);
    expect(sent).not.toContain(MILK_ID);
    const messages = calls[0]?.body["messages"] as Array<{ content: string }>;
    expect(JSON.parse(messages[1]?.content ?? "")).toEqual({
      items: [
        {
          ref: "1",
          text: "latte ps",
          candidates: [
            {
              id: "p1",
              name: "Latte parzialmente scremato",
              category: "dairy",
            },
          ],
        },
        {
          ref: "2",
          text: "confezioni di biscotti",
          quantity: 2,
          candidates: [],
        },
      ],
    });
  });

  it.each([
    ["a 500", () => completion("", 500)],
    ["a network error", () => new TypeError("fetch failed")],
    ["a timeout", () => new DOMException("timed out", "TimeoutError")],
    ["content that is not JSON", () => completion("sure! here it is")],
    ["JSON of another shape", () => completion(JSON.stringify({ ok: true }))],
  ])("falls back on %s", async (_, failure) => {
    const { fetch, calls } = fakeFetch([failure(), completion(goodContent)]);
    const resolver = createChatResolver({
      providers: [primary, fallback],
      logger: silentLogger(),
      fetch,
    });

    const answers = await resolver.resolve(items);

    expect(calls.map((call) => call.url)).toEqual([
      "https://groq.test/v1/chat/completions",
      "https://gemini.test/v1/chat/completions",
    ]);
    expect(answers?.size).toBe(2);
  });

  it("skips a rate-limited primary for as long as Retry-After says", async () => {
    let now = 1_000_000;
    const { fetch, calls } = fakeFetch([
      completion("", 429, { "retry-after": "30" }),
      completion(goodContent),
      completion(goodContent),
      completion(goodContent),
    ]);
    const resolver = createChatResolver({
      providers: [primary, fallback],
      logger: silentLogger(),
      fetch,
      now: () => now,
    });

    await resolver.resolve(items);
    now += 29_000;
    await resolver.resolve(items);
    now += 2_000;
    await resolver.resolve(items);

    expect(calls.map((call) => call.url.split("/")[2])).toEqual([
      "groq.test",
      "gemini.test",
      "gemini.test",
      "groq.test",
    ]);
  });

  it("answers null when every provider fails", async () => {
    const { fetch } = fakeFetch([completion("", 503), completion("", 502)]);
    const resolver = createChatResolver({
      providers: [primary, fallback],
      logger: silentLogger(),
      fetch,
    });

    expect(await resolver.resolve(items)).toBeNull();
  });
});

describe("reading answers", () => {
  const read = (answers: unknown[]) =>
    readAnswers(JSON.stringify({ items: answers }), items);
  const valid = {
    ref: "2",
    productId: null,
    name: "Biscotti",
    categoryCode: "breakfast",
    quantity: 2,
    unitCode: "pc",
  };

  it("keeps the valid answers when others are not", () => {
    const answers = read([
      { ...valid, ref: "1", productId: "p9" }, // not a candidate
      valid,
    ]);
    expect([...(answers?.keys() ?? [])]).toEqual(["2"]);
  });

  it.each([
    ["an unknown ref", { ...valid, ref: "7" }],
    ["an unknown category", { ...valid, categoryCode: "spices" }],
    ["an unknown unit", { ...valid, unitCode: "bottle" }],
    ["a unit without quantity", { ...valid, quantity: null }],
    ["a decimal count", { ...valid, quantity: 1.5 }],
    ["a blank name", { ...valid, name: " ... " }],
    ["a negative quantity", { ...valid, quantity: -1 }],
    ["a product id that is a real id", { ...valid, productId: MILK_ID }],
  ])("drops %s", (_, answer) => {
    expect(read([answer])?.size).toBe(0);
  });

  it("keeps the first answer of a ref given twice", () => {
    const answers = read([valid, { ...valid, name: "Frollini" }]);
    expect(answers?.get("2")?.name).toBe("Biscotti");
  });

  it("rounds quantities to the three decimals stored", () => {
    const answers = read([{ ...valid, quantity: 0.12345, unitCode: "kg" }]);
    expect(answers?.get("2")?.quantity).toBe(0.123);
  });
});

describe("retry-after", () => {
  it("reads seconds and dates, and falls back to a minute", () => {
    const now = Date.parse("2026-12-12T10:00:00Z");
    expect(retryAfterMs("5", now)).toBe(5_000);
    expect(retryAfterMs("Sat, 12 Dec 2026 10:00:20 GMT", now)).toBe(20_000);
    expect(retryAfterMs(null, now)).toBe(60_000);
    expect(retryAfterMs("soon", now)).toBe(60_000);
    expect(retryAfterMs("999999", now)).toBe(3_600_000);
  });
});

describe("ai config", () => {
  const base = {
    POSTGRES_HOST: "db",
    POSTGRES_PORT: "5432",
    POSTGRES_USER: "pantry",
    POSTGRES_DB: "pantry",
    POSTGRES_PASSWORD: "verysecret",
    DOMAIN: "pantry.example.com",
    BETTER_AUTH_SECRET: "test-secret-not-a-real-value",
  };
  const groq = {
    AI_PRIMARY_BASE_URL: "https://api.groq.com/openai/v1/",
    AI_PRIMARY_API_KEY: "gsk_test",
    AI_PRIMARY_MODEL: "llama",
  };

  it("is off without a primary provider", () => {
    expect(loadConfig(base).ai).toBeNull();
  });

  it("lists the providers in order, without trailing slash", () => {
    const config = loadConfig({
      ...base,
      ...groq,
      AI_FALLBACK_BASE_URL:
        "https://generativelanguage.googleapis.com/v1beta/openai",
      AI_FALLBACK_API_KEY: "g_test",
      AI_FALLBACK_MODEL: "flash-lite",
    });
    expect(config.ai?.providers.map((p) => [p.name, p.baseUrl])).toEqual([
      ["primary:api.groq.com", "https://api.groq.com/openai/v1"],
      [
        "fallback:generativelanguage.googleapis.com",
        "https://generativelanguage.googleapis.com/v1beta/openai",
      ],
    ]);
  });

  it("refuses half a provider", () => {
    expect(() =>
      loadConfig({ ...base, ...groq, AI_PRIMARY_MODEL: "" }),
    ).toThrow(/AI_PRIMARY_MODEL/);
  });

  it("refuses a fallback without a primary", () => {
    expect(() =>
      loadConfig({
        ...base,
        AI_FALLBACK_BASE_URL: "https://x.test",
        AI_FALLBACK_API_KEY: "k",
        AI_FALLBACK_MODEL: "m",
      }),
    ).toThrow(/AI_PRIMARY_BASE_URL/);
  });
});
