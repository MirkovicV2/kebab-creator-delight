import type { D1Database } from "@cloudflare/workers-types";
import type { LineSnapshot, Payment, PublicStatus, Stage } from "@/features/orders/types";
import { readCatalog } from "./catalog";
import { digest, Problem } from "./http";
import { checkoutInput, quote } from "./quote";
import type { HostedCheckout, SessionData } from "./stripe";

export interface Order {
  ref: string;
  number: number;
  fingerprint: string;
  created: number;
  total_cents: number;
  fee_cents: number;
  payment: Payment;
  stage: Stage;
  session_id: string | null;
  checkout_url: string | null;
  intent: string | null;
}
export interface LineRow {
  product_id: string;
  name: string;
  quantity: number;
  base_cents: number;
  extras: string;
  unit_cents: number;
}
export function lineSnapshot(row: LineRow): LineSnapshot {
  return {
    productId: row.product_id,
    name: row.name,
    quantity: row.quantity,
    baseCents: row.base_cents,
    extras: JSON.parse(row.extras),
    unitCents: row.unit_cents,
  };
}
export function sessionMatches(order: Order, session: SessionData) {
  return (
    session.livemode === false &&
    session.mode === "payment" &&
    session.id.startsWith("cs_test_") &&
    session.client_reference_id === order.ref &&
    session.metadata?.order_ref === order.ref &&
    session.amount_total === order.total_cents &&
    session.currency === "eur"
  );
}
export async function startCheckout(
  db: D1Database,
  raw: unknown,
  gateway: () => HostedCheckout,
  origin: string,
  now = new Date(),
) {
  const input = checkoutInput.parse(raw);
  let checkout: HostedCheckout | undefined;
  const hash = await digest(JSON.stringify(input));
  const find = () => db.prepare("SELECT * FROM orders WHERE attempt=?").bind(input.attempt).first<Order>();
  let order = await find();
  const retrying = !!order;
  if (!order) {
    const catalog = await readCatalog(db);
    const q = quote(catalog, input, now);
    checkout = gateway(); // Verify payment and signing configuration before reserving an order number.
    const ref = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO orders(ref,attempt,fingerprint,created,name,phone,address,zone_name,subtotal_cents,fee_cents,total_cents)
        SELECT ?,?,?,?,?,?,?,?,?,?,? FROM catalog_revision WHERE id=1 AND revision=? ON CONFLICT(attempt) DO NOTHING`,
        )
        .bind(
          ref,
          input.attempt,
          hash,
          now.getTime(),
          input.customer.name,
          input.customer.phone,
          q.address,
          q.zone,
          q.subtotalCents,
          q.feeCents,
          q.totalCents,
          catalog.revision,
        ),
      ...q.lines.map((l, index) =>
        db
          .prepare(
            `INSERT INTO order_lines(order_ref,sort,product_id,name,quantity,base_cents,extras,unit_cents)
        SELECT ref,?,?,?,?,?,?,? FROM orders WHERE ref=?`,
          )
          .bind(
            index,
            l.productId,
            l.name,
            l.quantity,
            l.baseCents,
            JSON.stringify(l.extras),
            l.unitCents,
            ref,
          ),
      ),
    ]);
    order = await find();
    if (!order) throw new Problem(409, "La carta acaba de cambiar. Revisa el pedido.");
  }
  if (order.fingerprint !== hash) throw new Problem(409, "Este intento pertenece a otro carrito.");
  const result = origin + "/pedido/resultado/" + order.ref;
  if (order.payment === "paid" || order.payment === "refunded") return { ref: order.ref, url: result };
  const age = now.getTime() - order.created;
  if (order.payment === "expired" || age >= 3600000)
    throw new Problem(410, "El intento de pago ha caducado. Inicia otro pedido.");
  if (retrying) quote(await readCatalog(db), input, now);
  // A signed webhook is the only source of payment confirmation. Reuse an existing hosted session on retry.
  if (order.session_id && order.checkout_url) return { ref: order.ref, url: order.checkout_url };
  // Stripe requires at least 30 minutes remaining. Never issue a new key after a network failure.
  if (age >= 28 * 60000)
    throw new Problem(
      409,
      "El enlace pendiente no se puede recuperar todavía. Consulta el estado del pedido.",
    );
  const lines = await db
    .prepare("SELECT * FROM order_lines WHERE order_ref=? ORDER BY sort")
    .bind(order.ref)
    .all<LineRow>();
  const session = await (checkout ?? gateway()).create(
    order.ref,
    lines.results.map(lineSnapshot),
    order.fee_cents,
    origin,
    Math.floor(order.created / 1000) + 3600,
    order.number,
  );
  if (
    !sessionMatches(order, session) ||
    !session.url ||
    new URL(session.url).origin !== "https://checkout.stripe.com"
  )
    throw new Problem(502, "Stripe no ha devuelto una sesión de prueba válida.");
  const linked = await db
    .prepare(
      "UPDATE orders SET session_id=?,checkout_url=? WHERE ref=? AND (session_id IS NULL OR session_id=?)",
    )
    .bind(session.id, session.url, order.ref, session.id)
    .run();
  if (!linked.meta.changes) throw new Problem(409, "La sesión de pago ha cambiado.");
  return { ref: order.ref, url: session.url };
}
export async function publicStatus(db: D1Database, ref: string): Promise<PublicStatus> {
  const order = await db
    .prepare("SELECT number,payment,stage FROM orders WHERE ref=?")
    .bind(ref)
    .first<Order>();
  if (!order) throw new Problem(404, "Pedido no encontrado.");
  return order.payment === "paid" || order.payment === "refunded"
    ? { payment: order.payment, number: order.number, stage: order.stage }
    : { payment: order.payment };
}
