import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Stripe from "stripe";
import { getPlatformProxy } from "wrangler";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { provisionTestDB } from "../../scripts/test-database.mjs";
import * as mail from "@/server/email-transport";
import type { Bindings } from "@/server/env";
import { deliverOrderEmail, retryOrderEmails } from "@/server/order-email";
import type { CheckoutGateway, SessionData } from "@/server/stripe";
import { processEvent } from "@/server/webhook";

let proxy: Awaited<ReturnType<typeof getPlatformProxy<Bindings>>>;
let env: Bindings;
let dir: string;
function openDatabase() {
  return getPlatformProxy<Bindings>({
    configPath: join(dir, "wrangler.json"), remoteBindings: false, persist: { path: dir },
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dejavu-mail-"));
  const configPath = join(dir, "wrangler.json");
  await writeFile(configPath, JSON.stringify({
    name: "order-email-tests", compatibility_date: "2026-11-01",
    d1_databases: [{ binding: "DB", database_name: "test", database_id: randomUUID() }],
  }));
  proxy = await openDatabase();
  env = { DB: proxy.env.DB, APP_ORIGIN: "http://127.0.0.1:3035" };
  await provisionTestDB(env.DB);
}, 45000);
afterAll(async () => { await proxy?.dispose(); });
afterEach(() => { vi.restoreAllMocks(); });

async function order(email: string | null = "cliente@example.org") {
  const ref = randomUUID();
  const session: SessionData = {
    id: "cs_test_" + ref, livemode: false, mode: "payment", client_reference_id: ref,
    metadata: { order_ref: ref }, amount_total: 1540, currency: "eur", url: null,
    payment_intent: "pi_" + ref, status: "complete", payment_status: "paid",
    customer_details: { email: "checkout@example.org" },
  };
  await env.DB.prepare(
    `INSERT INTO orders(ref,attempt,fingerprint,created,name,phone,address,zone_name,subtotal_cents,fee_cents,
      total_cents,session_id,email) VALUES(?,?,'test',1,'demo','600000001','demo','demo',1540,0,1540,?,?)`,
  ).bind(ref, randomUUID(), session.id, email).run();
  const gateway: CheckoutGateway = {
    configuration: () => ({ mode: "hosted" }), create: async () => session,
    retrieve: async () => session, refundedCents: async () => 0,
  };
  const event = (type = "checkout.session.completed") => ({
    id: "evt_" + randomUUID(), type, livemode: false, data: { object: { ...session } },
  }) as unknown as Stripe.Event;
  return { ref, session, gateway, event };
}
const job = (ref: string) => env.DB.prepare("SELECT * FROM order_email_outbox WHERE order_ref=?").bind(ref).first();

it("captures one tracking email for a verified payment across parallel events and replay", async () => {
  const { ref, session, gateway, event } = await order();
  const done = event();
  session.payment_status = "unpaid";
  await processEvent(env.DB, done, gateway, env);
  expect(await job(ref)).toBeNull();
  session.payment_status = "paid";
  await Promise.all([processEvent(env.DB, done, gateway, env), processEvent(env.DB, event(), gateway, env)]);
  expect(await processEvent(env.DB, done, gateway, env)).toBe(ref);
  await Promise.all([deliverOrderEmail(env, ref), deliverOrderEmail(env, ref)]);
  expect(await deliverOrderEmail(env, ref)).toBe("captured");
  const row = await job(ref);
  expect(row).toMatchObject({ status: "captured", mode: "preview", attempts: 1, recipient: "cliente@example.org" });
  expect(row?.text_body).toContain(env.APP_ORIGIN + "/pedido/resultado/" + ref);
  expect(row?.html_body).toContain(row?.tracking_url);
});

it("uses the retrieved Checkout address for an old order and skips undeliverable orders", async () => {
  const { ref, session, gateway, event } = await order(null);
  const signed = event();
  session.customer_details = { email: "correo-confirmado@example.org" };
  await processEvent(env.DB, signed, gateway, env);
  expect(await job(ref)).toMatchObject({ recipient: "correo-confirmado@example.org" });
  await env.DB.prepare("UPDATE orders SET stage='cancelled' WHERE ref=?").bind(ref).run();
  expect(await deliverOrderEmail(env, ref)).toBe("skipped");
  for (const kind of ["invalid address", "expired"] as const) {
    const other = await order(null);
    if (kind === "expired") {
      other.session.status = "expired";
      other.session.payment_status = "unpaid";
    } else other.session.customer_details = { email: "address without a domain" };
    await processEvent(env.DB, other.event(kind === "expired" ? "checkout.session.expired" : undefined), other.gateway, env);
    expect(await job(other.ref)).toBeNull();
  }
});

it("preserves payment, recipient, content and provider idempotency key through a failed delivery", async () => {
  const { ref, gateway, event } = await order();
  const liveMail: Bindings = { ...env, ORDER_EMAIL_MODE: "resend", ORDER_EMAIL_FROM: "pedidos@example.org",
    ORDER_TRACKING_ORIGIN: "https://pedidos.restaurante.es" };
  const done = event();
  await processEvent(env.DB, done, gateway, liveMail);
  const send = vi.spyOn(mail, "sendOrderEmail")
    .mockRejectedValueOnce(new mail.EmailDeliveryError("email_temporarily_unavailable", true))
    .mockResolvedValue({ status: "sent", providerId: "test-id" });
  expect(await deliverOrderEmail(liveMail, ref)).toBe("pending");
  expect(await env.DB.prepare("SELECT payment FROM orders WHERE ref=?").bind(ref).first("payment")).toBe("paid");
  expect(await processEvent(env.DB, done, gateway, liveMail)).toBe(ref);
  expect(await deliverOrderEmail(liveMail, ref)).toBe("pending");
  await proxy.dispose();
  proxy = await openDatabase();
  env.DB = proxy.env.DB;
  await env.DB.prepare("UPDATE order_email_outbox SET next_attempt_at=0 WHERE order_ref=?").bind(ref).run();
  await retryOrderEmails({ ...liveMail, DB: env.DB, ORDER_EMAIL_FROM: "otro@example.org" });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0].slice(1)).toEqual(send.mock.calls[1].slice(1));
  expect(await job(ref)).toMatchObject({ status: "sent", provider_id: "test-id" });
});

it("holds an uncertain send for review once the provider deduplication window has elapsed", async () => {
  const { ref, gateway, event } = await order();
  const external: Bindings = { ...env, ORDER_EMAIL_MODE: "resend" };
  await processEvent(env.DB, event(), gateway, external);
  await env.DB.prepare("UPDATE order_email_outbox SET first_send_at=? WHERE order_ref=?")
    .bind(Date.now() - 24 * 3600000, ref).run();
  const send = vi.spyOn(mail, "sendOrderEmail");
  expect(await deliverOrderEmail(external, ref)).toBe("review");
  expect(send).not.toHaveBeenCalled();
});
