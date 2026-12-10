import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@cloudflare/workers-types";

export interface Bindings {
  DB: D1Database;
  STRIPE_SECRET_KEY?: string;
  STRIPE_PUBLISHABLE_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  APP_ORIGIN?: string;
  ORDER_EMAIL_MODE?: string;
  ORDER_EMAIL_FROM?: string;
  ORDER_TRACKING_ORIGIN?: string;
  RESEND_API_KEY?: string;
  OPS_ALERT_MODE?: string;
  OPS_ALERT_EMAIL?: string;
}

export async function bindings(): Promise<Bindings> {
  const { env } = await getCloudflareContext({ async: true });
  return env as unknown as Bindings;
}
