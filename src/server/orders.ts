import type { D1Database } from "@cloudflare/workers-types";
import type { LineSnapshot, Payment, PublicStatus, Stage } from "@/features/orders/types";
import { readCatalog } from "./catalog";
import { digest, Problem } from "./http";
import { checkoutInput, quote } from "./quote";
import type { CheckoutConfiguration, CheckoutGateway, SessionData } from "./stripe";

export interface Order {
  ref: string;
  number: number;
  email: string | null;
  fingerprint: string;
  created: number;
  total_cents: number;
  fee_cents: number;
  payment: Payment;
  stage: Stage;
  session_id: string | null;
  checkout_url: string | null;
  checkout_ui: CheckoutConfiguration["mode"];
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
export function sessionMatches(order: Pick<Order, "ref" | "total_cents">, session: SessionData) {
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
  gateway: () => CheckoutGateway,
  origin: string,
  now = new Date(),
) {
  const input = checkoutInput.parse(raw);
  let checkout: CheckoutGateway | undefined;
  let configuration: CheckoutConfiguration | undefined;
  const hash = await digest(JSON.stringify(input));
  const find = () => db.prepare("SELECT * FROM orders WHERE attempt=?").bind(input.attempt).first<Order>();
  let order = await find();
  const retrying = !!order;
  if (!order) {
    const catalog = await readCatalog(db);
    const q = quote(catalog, input, now);
    checkout = gateway();
    configuration = checkout.configuration();
    const ref = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          `INSERT INTO orders(ref,attempt,fingerprint,created,name,phone,address,zone_name,subtotal_cents,fee_cents,total_cents,checkout_ui,email)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? FROM catalog_revision WHERE id=1 AND revision=? ON CONFLICT(attempt) DO NOTHING`,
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
          configuration.mode,
          input.customer.email ?? null,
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
  if (order.checkout_ui === "hosted" && order.session_id && order.checkout_url)
    return { ref: order.ref, url: order.checkout_url };
  checkout ??= gateway();
  if (order.checkout_ui === "embedded") {
    configuration ??= checkout.configuration();
    if (configuration.mode !== "embedded") throw new Problem(503, "El entorno de pago ha cambiado.");
  }
  let session: SessionData;
  if (order.session_id) {
    // Retrieve the original session. Client secrets stay out of D1.
    session = await checkout.retrieve(order.session_id);
  } else {
    // Stripe requires at least 30 minutes remaining. Never issue a new key after a network failure.
    if (age >= 28 * 60000)
      throw new Problem(
        409,
        "El intento de pago no se puede recuperar todavía. Consulta el estado del pedido.",
      );
    const lines = await db
      .prepare("SELECT * FROM order_lines WHERE order_ref=? ORDER BY sort")
      .bind(order.ref)
      .all<LineRow>();
    session = await checkout.create(
      order.ref,
      lines.results.map(lineSnapshot),
      order.fee_cents,
      origin,
      Math.floor(order.created / 1000) + 3600,
      order.number,
      order.checkout_ui,
      order.email ?? undefined,
    );
  }
  if (!sessionMatches(order, session) || (order.session_id && order.session_id !== session.id))
    throw new Problem(502, "Stripe no ha devuelto una sesión de prueba válida.");
  if (order.checkout_ui === "embedded" && session.ui_mode !== "embedded_page")
    throw new Problem(502, "Stripe no ha devuelto el formulario solicitado.");
  if (
    order.checkout_ui === "hosted" &&
    (!session.url || new URL(session.url).origin !== "https://checkout.stripe.com")
  )
    throw new Problem(502, "Stripe no ha devuelto el enlace de pago solicitado.");
  if (!order.session_id) {
    const linked = await db
      .prepare(
        "UPDATE orders SET session_id=?,checkout_url=? WHERE ref=? AND (session_id IS NULL OR session_id=?)",
      )
      .bind(session.id, order.checkout_ui === "hosted" ? session.url : null, order.ref, session.id)
      .run();
    if (!linked.meta.changes) throw new Problem(409, "La sesión de pago ha cambiado.");
  }
  if (session.status === "expired") throw new Problem(410, "El intento de pago ha caducado.");
  // The result page waits for a verified webhook even when Stripe.js has already finished.
  if (session.status === "complete") return { ref: order.ref, url: result };
  if (order.checkout_ui === "hosted") return { ref: order.ref, url: session.url! };
  if (session.status !== "open" || !session.client_secret || configuration?.mode !== "embedded")
    throw new Problem(502, "El formulario de pago no está disponible.");
  return {
    ref: order.ref,
    clientSecret: session.client_secret,
    publishableKey: configuration.publishableKey,
  };
}
export async function publicStatus(db: D1Database, ref: string): Promise<PublicStatus> {
  const order = await db
    .prepare("SELECT number,payment,stage,eta_at AS etaAt FROM orders WHERE ref=?")
    .bind(ref)
    .first<Pick<Order, "number" | "payment" | "stage"> & { etaAt: number | null }>();
  if (!order) throw new Problem(404, "Pedido no encontrado.");
  if (order.payment !== "paid" && order.payment !== "refunded") return { payment: order.payment };
  const status: PublicStatus = { payment: order.payment, number: order.number, stage: order.stage };
  if (order.payment === "paid" && order.etaAt && ["accepted", "preparing", "delivering"].includes(order.stage)) {
    status.etaAt = order.etaAt;
  }
  return status;
}
