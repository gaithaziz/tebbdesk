import { z } from "zod";

/** Server env, validated once on first use. Add every new variable here (docs/ARCHITECTURE.md › Environments). */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** App connection: the `app_user` role, which is subject to row-level security. */
  DATABASE_URL: z.url(),
  /** Super-admin only: the platform_admin role (src/features/admin). Optional so clinic-only deployments still start. */
  DATABASE_URL_PLATFORM: z.url().optional(),
  /** Clinics live on <slug>.<APP_BASE_DOMAIN>; super-admin on admin.<APP_BASE_DOMAIN>. */
  APP_BASE_DOMAIN: z.string().min(1).default("localhost:3000"),
  /** Signs session cookies. 32+ random characters; different per environment. */
  BETTER_AUTH_SECRET: z.string().min(32),
  /** File storage through the S3 API (R2 in production, S3Mock locally). Optional so the app runs without files. */
  S3_ENDPOINT: z.url().optional(),
  S3_BUCKET: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** How many of our own proxies sit in front of the app (Render alone: 1; Cloudflare proxying in front of Render: 2). Rate limits read the visitor's address that many entries from the right of X-Forwarded-For. */
  CLIENT_IP_HOPS: z.coerce.number().int().min(1).max(5).default(1),
  /** 32 random bytes as base64 (`openssl rand -base64 32`): encrypts clinics' WhatsApp tokens (Phase 2). Needed only once WhatsApp is connected. */
  WHATSAPP_TOKEN_KEY: z.string().min(1).optional(),
  /** Lets the console pick the built-in fake provider (tests and local development only; refused in production). */
  WHATSAPP_FAKE_PROVIDER: z.enum(["1", "0"]).default("0"),
  /** Overrides Mersal's address. Outside production nothing is sent to Mersal unless this is set. */
  MERSAL_API_BASE_URL: z.url().optional(),
  /** Resend API key for staff invitations and password resets. Without it, email is printed to the console outside production and unavailable in production. */
  RESEND_API_KEY: z.string().min(1).optional(),
  /** The sender, e.g. `TebbDesk <no-reply@tebbdesk.com>` (the domain must be verified in Resend). Defaults to no-reply@<APP_BASE_DOMAIN>. */
  EMAIL_FROM: z.string().min(3).max(200).optional(),
  /** Sentry project address for server-side error reports (no patient data is ever sent: src/server/monitoring.ts). Off when unset. */
  SENTRY_DSN: z.url().optional(),
  /** Cloudflare Turnstile on the public booking page. Both set → required; neither → open only outside production. */
  TURNSTILE_SECRET: z.string().min(1).optional(),
  TURNSTILE_SITE_KEY: z.string().min(1).optional(),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function getEnv(): Env {
  if (cached) return cached;
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // Name the broken variables, never print their values.
    const fields = result.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid or missing environment variables: ${fields}`);
  }
  cached = result.data;
  return cached;
}
