import Stripe from "stripe";
import type { D1Database } from "@cloudflare/workers-types";
import { Problem } from "./http";
import { type Order, sessionMatches } from "./orders";
import type { Bindings } from "./env";
import { type CheckoutGateway, type SessionData, stripeTest, webhookSigningSecret } from "./stripe";
import { enqueueOrderEmail, validOrderEmail } from "./order-email";

export async function verifyEvent(env: Bindings, raw: string, signature: string | null) {
  const stripe = stripeTest(env);
  const secret = webhookSigningSecret(env);
  if (!signature) throw new Problem(400, "Falta la firma.");
  try {
    return await stripe.webhooks.constructEventAsync(
      raw,
      signature,
      secret,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    throw new Problem(400, "Firma no válida.");
  }
}
const completed = "checkout.session.completed";
const asyncPaid = "checkout.session.async_payment_succeeded";

export async function processEvent(
  db: D1Database,
  event: Stripe.Event,
  gateway: CheckoutGateway,
  env: Bindings = { DB: db },
) {
  if (event.livemode !== false) throw new Problem(400, "Solo se admiten eventos de prueba.");
  const processed = await db.prepare("SELECT order_ref,kind FROM stripe_events WHERE id=?")
    .bind(event.id).first<{ order_ref: string; kind: string }>();
  if (processed) {
    return processed.kind === completed || processed.kind === asyncPaid ? processed.order_ref : undefined;
  }
  if (
    event.type === "charge.refunded" ||
    event.type === "refund.created" ||
    event.type === "refund.updated"
  ) {
    const object = event.data.object;
    if (object.currency !== "eur" || typeof object.payment_intent !== "string") return;
    if ("livemode" in object && object.livemode !== false)
      throw new Problem(400, "Solo se admiten reembolsos de prueba.");
    const intent = object.payment_intent;
    const order = await db.prepare("SELECT * FROM orders WHERE intent=?").bind(intent).first<Order>();
    if (!order) throw new Problem(503, "Pago pendiente de conciliación.");
    if ((await gateway.refundedCents(intent)) !== order.total_cents) return;
    await db.batch([
      db.prepare("UPDATE orders SET payment='refunded' WHERE ref=? AND payment='paid'").bind(order.ref),
      db.prepare("INSERT OR IGNORE INTO stripe_events VALUES(?,?,?)").bind(event.id, order.ref, event.type),
    ]);
    return;
  }
  if (event.type !== completed && event.type !== asyncPaid && event.type !== "checkout.session.expired") return;
  const signed: SessionData = event.data.object;
  const ref = signed.metadata?.order_ref;
  if (!ref) return; // Other sandbox integrations may share the account.
  const order = await db.prepare("SELECT * FROM orders WHERE ref=?").bind(ref).first<Order>();
  if (!order) return;
  if (!order.session_id) throw new Problem(503, "La asociación del pedido está en curso.");
  if (signed.id !== order.session_id || !sessionMatches(order, signed))
    throw new Problem(400, "La sesión no coincide con el pedido.");
  const current = await gateway.retrieve(order.session_id);
  if (current.id !== order.session_id || !sessionMatches(order, current))
    throw new Problem(400, "Stripe no ha verificado el importe o la referencia.");
  const expired = event.type === "checkout.session.expired";
  if (
    expired &&
    (current.status !== "expired" || current.payment_status === "paid" || signed.status !== "expired")
  )
    return;
  if (
    !expired &&
    (signed.status !== "complete" ||
      signed.payment_status !== "paid" ||
      current.payment_status !== "paid" ||
      current.status !== "complete")
  )
    return;
  const intent =
    typeof current.payment_intent === "string" ? current.payment_intent : current.payment_intent?.id;
  if (!expired && !intent) throw new Problem(503, "Pago pendiente de conciliación.");
  const to = validOrderEmail(order.email)
    ?? validOrderEmail(current.customer_details?.email)
    ?? validOrderEmail(current.customer_email);
  await db.batch([
    ...(!expired && to ? [enqueueOrderEmail(env, ref, to)] : []),
    expired
      ? db.prepare("UPDATE orders SET payment='expired' WHERE ref=? AND payment='pending'").bind(ref)
      : db
          .prepare("UPDATE orders SET payment='paid',paid_at=?,intent=? WHERE ref=? AND payment='pending'")
          .bind(Date.now(), intent!, ref),
    db.prepare("INSERT OR IGNORE INTO stripe_events VALUES(?,?,?)").bind(event.id, ref, event.type),
  ]);
  if (!expired) return ref;
}
