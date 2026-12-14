import { AI_TIMEOUT_MS } from "@pantry/shared";
import type { Logger } from "pino";

import type { AiProvider } from "../../config/env.js";
import { readAnswers } from "./answer.js";
import { buildUserPrompt, SYSTEM_PROMPT } from "./prompt.js";
import type { AiAnswer, AiRequestItem, ItemResolver } from "./types.js";

/** How long a provider is skipped after a 429 that does not say. */
const DEFAULT_COOLDOWN_MS = 60_000;
/** Longest skip a `Retry-After` may impose. */
const MAX_COOLDOWN_MS = 60 * 60_000;

export interface ChatResolverDeps {
  providers: readonly AiProvider[];
  logger: Logger;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  timeoutMs?: number;
}

type Attempt =
  | { ok: true; answers: Map<string, AiAnswer> }
  | { ok: false; reason: string; cooldownMs?: number };

/**
 * An `ItemResolver` over OpenAI-compatible chat completions, trying the
 * providers in order (docs/list-items.md §6.1). A provider is passed over on a
 * network error, a timeout, a 429, a 5xx, or an answer that is not the JSON
 * asked for; after a 429 it is skipped for as long as `Retry-After` says.
 *
 * Only item texts and candidate names are sent. The logs carry provider,
 * duration, outcome and token usage, never the content.
 */
export const createChatResolver = (deps: ChatResolverDeps): ItemResolver => {
  const fetch = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? AI_TIMEOUT_MS;
  const skipUntil = new Map<string, number>();

  const attempt = async (
    provider: AiProvider,
    items: readonly AiRequestItem[],
  ): Promise<Attempt> => {
    let response: Response;
    try {
      response = await fetch(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: buildUserPrompt(items) },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      return {
        ok: false,
        reason: name === "TimeoutError" ? "timeout" : "network",
      };
    }

    if (response.status === 429) {
      await response.body?.cancel();
      return {
        ok: false,
        reason: "rate_limited",
        cooldownMs: retryAfterMs(response.headers.get("retry-after"), now()),
      };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, reason: `http_${response.status}` };
    }

    let content: unknown;
    let usage: unknown;
    try {
      const body = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
        usage?: unknown;
      };
      content = body.choices?.[0]?.message?.content;
      usage = body.usage;
    } catch {
      return { ok: false, reason: "bad_body" };
    }
    if (typeof content !== "string") return { ok: false, reason: "bad_body" };

    const answers = readAnswers(content, items);
    if (!answers) return { ok: false, reason: "bad_json" };

    deps.logger.info(
      {
        provider: provider.name,
        items: items.length,
        answered: answers.size,
        usage,
      },
      "AI resolution answered.",
    );
    return { ok: true, answers };
  };

  return {
    resolve: async (items) => {
      if (items.length === 0) return new Map();

      for (const provider of deps.providers) {
        const until = skipUntil.get(provider.name);
        if (until !== undefined && until > now()) continue;

        const started = now();
        const result = await attempt(provider, items);
        if (result.ok) {
          skipUntil.delete(provider.name);
          deps.logger.debug(
            { provider: provider.name, ms: now() - started },
            "AI call done.",
          );
          return result.answers;
        }

        if (result.cooldownMs !== undefined) {
          skipUntil.set(provider.name, now() + result.cooldownMs);
        }
        deps.logger.warn(
          {
            provider: provider.name,
            reason: result.reason,
            ms: now() - started,
            items: items.length,
          },
          "AI provider failed.",
        );
      }
      return null;
    },
  };
};

/** `Retry-After` in seconds or as an HTTP date, bounded. */
export const retryAfterMs = (header: string | null, now: number): number => {
  if (header === null) return DEFAULT_COOLDOWN_MS;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(header) - now;
  if (!Number.isFinite(ms) || ms <= 0) return DEFAULT_COOLDOWN_MS;
  return Math.min(ms, MAX_COOLDOWN_MS);
};
