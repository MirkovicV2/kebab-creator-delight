import Stripe from "stripe";
import type { Bindings } from "./env";
import type { LineSnapshot } from "@/features/orders/types";
import { Problem } from "./http";

export function stripeTest(env: Bindings) {
  if (
    !/^sk_test_[A-Za-z0-9_-]+$/.test(env.STRIPE_SECRET_KEY ?? "") ||
    env.STRIPE_SECRET_KEY?.includes("REEMPLAZAR")
  ) {
    throw new Problem(503, "Falta configurar Stripe en modo prueba en el servidor.");
  }
  const httpClient = Stripe.createFetchHttpClient((url, init) => {
    const headers = new Headers(init?.headers);
    // The fetch runtime sets the length for the encoded body it sends.
    headers.delete("content-length");
    return fetch(url, { ...init, headers, cache: "no-store" });
  });
  return new Stripe(env.STRIPE_SECRET_KEY!, { httpClient, maxNetworkRetries: 2 });
}
export function webhookSigningSecret(env: Bindings) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret?.startsWith("whsec_") || secret.length <= 6 || secret.includes("REEMPLAZAR"))
    throw new Problem(503, "Falta el secreto del webhook de prueba.");
  return secret;
}
export function returnOrigin(env: Bindings, request: Request) {
  const url = new URL(env.APP_ORIGIN || request.url);
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !["http:", "https:"].includes(url.protocol)
  ) {
    throw new Problem(503, "Configura APP_ORIGIN con el origen local de prueba.");
  }
  return url.origin;
}
export interface SessionData {
  id: string;
  livemode: boolean;
  client_reference_id: string | null;
  metadata: Record<string, string> | null;
  amount_total: number | null;
  currency: string | null;
  payment_status: string;
  status: string | null;
  mode: string;
  payment_intent: string | { id: string } | null;
  url: string | null;
  ui_mode?: string | null;
  client_secret?: string | null;
  customer_details?: { email: string | null } | null;
  customer_email?: string | null;
}
export type CheckoutConfiguration = { mode: "hosted" } | { mode: "embedded"; publishableKey: string };
export interface CheckoutGateway {
  configuration(): CheckoutConfiguration;
  create(
    ref: string,
    lines: LineSnapshot[],
    fee: number,
    origin: string,
    expires: number,
    number: number,
    checkoutUI: CheckoutConfiguration["mode"],
    email?: string,
  ): Promise<SessionData>;
  retrieve(sessionId: string): Promise<SessionData>;
  refundedCents(intent: string): Promise<number>;
}
export function stripeGateway(env: Bindings): CheckoutGateway {
  const stripe = stripeTest(env);
  webhookSigningSecret(env);
  return {
    configuration() {
      if (env.STRIPE_SECRET_KEY === "sk_test_localfixture") return { mode: "hosted" };
      const key = env.STRIPE_PUBLISHABLE_KEY;
      if (!key || key === "pk_test_REEMPLAZAR") return { mode: "hosted" };
      if (!/^pk_test_[A-Za-z0-9_-]+$/.test(key) || key.includes("REEMPLAZAR"))
        throw new Problem(503, "La clave publicable debe pertenecer al sandbox de Stripe.");
      return { mode: "embedded", publishableKey: key };
    },
    create(ref, lines, fee, origin, expires, number, checkoutUI, email) {
      const resultUrl = origin + "/pedido/resultado/" + ref;
      const item = (name: string, amount: number, quantity: number) => ({
        quantity,
        price_data: { currency: "eur", unit_amount: amount, product_data: { name } },
      });
      return stripe.checkout.sessions.create(
        {
          mode: "payment",
          allowed_payment_method_types: ["card"],
          client_reference_id: ref,
          ...(email ? { customer_email: email } : {}),
          metadata: { order_ref: ref, order_number: String(number) },
          payment_intent_data: { metadata: { order_ref: ref, order_number: String(number) } },
          line_items: [
            ...lines.map((l) =>
              item(
                l.name + (l.extras.length ? " · " + l.extras.map((e) => e.name).join(", ") : ""),
                l.unitCents,
                l.quantity,
              ),
            ),
            ...(fee ? [item("Reparto", fee, 1)] : []),
          ],
          ...(checkoutUI === "embedded"
            ? {
                ui_mode: "embedded_page" as const,
                locale: "es" as const,
                return_url: resultUrl,
                redirect_on_completion: "if_required" as const,
              }
            : { success_url: resultUrl, cancel_url: resultUrl + "?cancelado=1" }),
          expires_at: expires,
        },
        { idempotencyKey: "dejavu-checkout-" + ref },
      );
    },
    retrieve: (id) => stripe.checkout.sessions.retrieve(id),
    async refundedCents(intent) {
      let total = 0;
      for await (const refund of stripe.refunds.list({ payment_intent: intent, limit: 100 })) {
        if (refund.payment_intent === intent && refund.status === "succeeded" && refund.currency === "eur")
          total += refund.amount;
      }
      return total;
    },
  };
}
