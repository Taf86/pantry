import z from "zod";
import { buildDbUrl, rawDbEnvSchema } from "./db.js";
import { parseEnvOrThrow } from "./parse-env.js";

const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

const optionalUrl = optionalText.refine(
  (value) => value === undefined || URL.canParse(value),
  { message: "must be a URL" },
);

const AI_ROLES = ["PRIMARY", "FALLBACK"] as const;
type AiRole = (typeof AI_ROLES)[number];
const aiKeys = (role: AiRole) =>
  [`AI_${role}_BASE_URL`, `AI_${role}_API_KEY`, `AI_${role}_MODEL`] as const;

const envSchema = rawDbEnvSchema
  .safeExtend({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3002),
    HOST: z.string().default("0.0.0.0"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),

    DOMAIN: z.string().min(1),

    BETTER_AUTH_SECRET: z.string().min(16),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

    EXTRA_ORIGINS: z.string().optional(),

    VAPID_PUBLIC_KEY: optionalText,
    VAPID_PRIVATE_KEY: optionalText,
    VAPID_SUBJECT: optionalText.refine(
      (value) =>
        value === undefined ||
        value.startsWith("mailto:") ||
        value.startsWith("https://"),
      { message: "must be a mailto: address or an https: URL" },
    ),

    AI_PRIMARY_BASE_URL: optionalUrl,
    AI_PRIMARY_API_KEY: optionalText,
    AI_PRIMARY_MODEL: optionalText,
    AI_FALLBACK_BASE_URL: optionalUrl,
    AI_FALLBACK_API_KEY: optionalText,
    AI_FALLBACK_MODEL: optionalText,
  })
  .check((ctx) => {
    for (const role of AI_ROLES) {
      const keys = aiKeys(role);
      const missing = keys.filter((key) => ctx.value[key] === undefined);
      if (missing.length === 0 || missing.length === keys.length) continue;
      for (const key of missing) {
        ctx.issues.push({
          code: "custom",
          input: ctx.value,
          path: [key],
          message: `the ${role.toLowerCase()} AI provider needs base URL, key and model, or none of them`,
        });
      }
    }
    if (
      ctx.value.AI_FALLBACK_BASE_URL !== undefined &&
      ctx.value.AI_PRIMARY_BASE_URL === undefined
    ) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        path: ["AI_PRIMARY_BASE_URL"],
        message: "a fallback AI provider needs a primary one",
      });
    }
  })
  .check((ctx) => {
    const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: key } = ctx.value;
    if ((pub === undefined) !== (key === undefined)) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        path: [pub === undefined ? "VAPID_PUBLIC_KEY" : "VAPID_PRIVATE_KEY"],
        message: "both VAPID keys are required, or neither",
      });
      return;
    }
    if (pub === undefined || key === undefined) return;

    const publicBytes = Buffer.from(pub, "base64url");
    if (publicBytes.length !== 65 || publicBytes[0] !== 0x04) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        path: ["VAPID_PUBLIC_KEY"],
        message: "must be a base64url uncompressed P-256 point (65 bytes)",
      });
    }
    if (Buffer.from(key, "base64url").length !== 32) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        path: ["VAPID_PRIVATE_KEY"],
        message: "must be a base64url P-256 scalar (32 bytes)",
      });
    }
  });

export type RawEnv = z.infer<typeof envSchema>;
export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** An OpenAI-compatible chat completions endpoint. */
export interface AiProvider {
  /** For the logs: role and host, never the key. */
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** The providers in the order they are tried. */
export interface AiConfig {
  providers: AiProvider[];
}

export interface AppConfig extends RawEnv {
  databaseUrl: string;
  appUrl: string;
  trustedOrigins: string[];
  push: PushConfig | null;
  /** Null when no provider is configured: unresolved texts end up `failed`. */
  ai: AiConfig | null;
  isProduction: boolean;
  isTest: boolean;
}

export const loadConfig = (
  source: NodeJS.ProcessEnv = process.env,
): AppConfig => {
  const env = parseEnvOrThrow(envSchema, source);
  const isProduction = env.NODE_ENV === "production";
  const scheme = isProduction ? "https" : "http";
  const appUrl = `${scheme}://${env.DOMAIN}`;

  const extra = (env.EXTRA_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const push: PushConfig | null =
    env.VAPID_PUBLIC_KEY !== undefined && env.VAPID_PRIVATE_KEY !== undefined
      ? {
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY,
          subject: env.VAPID_SUBJECT ?? `mailto:admin@${env.DOMAIN}`,
        }
      : null;

  const providers = AI_ROLES.flatMap((role): AiProvider[] => {
    const [baseUrlKey, apiKeyKey, modelKey] = aiKeys(role);
    const baseUrl = env[baseUrlKey];
    const apiKey = env[apiKeyKey];
    const model = env[modelKey];
    if (baseUrl === undefined || apiKey === undefined || model === undefined) {
      return [];
    }
    return [
      {
        name: `${role.toLowerCase()}:${new URL(baseUrl).host}`,
        baseUrl: baseUrl.replace(/\/+$/, ""),
        apiKey,
        model,
      },
    ];
  });

  return {
    ...env,
    databaseUrl: buildDbUrl(env),
    push,
    ai: providers.length > 0 ? { providers } : null,
    appUrl,
    trustedOrigins: [appUrl, ...extra],
    isProduction,
    isTest: env.NODE_ENV === "test",
  };
};
