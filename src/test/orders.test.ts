import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import type { D1Database } from "@cloudflare/workers-types";
import type Stripe from "stripe";
import { provisionTestDB } from "../../scripts/test-database.mjs";
import { readCatalog } from "@/server/catalog";
import { startCheckout, publicStatus } from "@/server/orders";
import { board, change, staffSession } from "@/server/staff";
import { processEvent, verifyEvent } from "@/server/webhook";
import { stripeTest, stripeGateway, type CheckoutGateway, type SessionData } from "@/server/stripe";
import { isOpen } from "@/server/quote";

const origin = "http://localhost:3000",
  now = new Date("2026-12-10T19:00:00Z");
const fakeSecret = "whsec_" + randomUUID();
const open = (path: string) =>
  getPlatformProxy<{ DB: D1Database }>({
    configPath: join(path, "wrangler.json"),
    remoteBindings: false,
    persist: { path },
  });
let path: string, proxy: Awaited<ReturnType<typeof open>>, db: D1Database;
beforeAll(async () => {
  path = await mkdtemp(join(tmpdir(), "dejavu-d1-"));
  await writeFile(
    join(path, "wrangler.json"),
    JSON.stringify({
      name: "order-tests",
      compatibility_date: "2026-11-01",
      d1_databases: [{ binding: "DB", database_name: "test", database_id: randomUUID() }],
    }),
  );
  proxy = await open(path);
  db = proxy.env.DB;
  await provisionTestDB(db);
}, 45000);
afterAll(async () => {
  await proxy?.dispose();
});
function payload() {
  return {
    attempt: randomUUID(),
    expectedTotalCents: 1790,
    items: [
      {
        productId: "turkish-specialties-kebab",
        quantity: 2,
        selections: { "kebab-protein": ["kebab-pollo"], "legacy-turkish-extras": ["legacy-extra-bread"] },
      },
    ],
    customer: {
      name: "Cliente Prueba",
      phone: "600000001",
      postcode: "28523",
      zoneId: "zona-1",
      street: "Calle de Prueba Rivas Centro",
      house: "1",
      unit: "2B",
    },
  };
}
function transport(mode: "embedded" | "hosted" = "hosted") {
  const sessions = new Map<string, SessionData>();
  const gateway: CheckoutGateway = {
    configuration: () => (mode === "embedded" ? { mode, publishableKey: "pk_test_example" } : { mode }),
    async create(ref, lines, fee, _origin, _expires, _number, checkoutUI) {
      const id = "cs_test_" + ref;
      if (!sessions.has(id))
        sessions.set(id, {
          id,
          livemode: false,
          mode: "payment",
          client_reference_id: ref,
          metadata: { order_ref: ref },
          amount_total: fee + lines.reduce((s, l) => s + l.unitCents * l.quantity, 0),
          currency: "eur",
          status: "open",
          payment_status: "unpaid",
          payment_intent: null,
          url: checkoutUI === "hosted" ? "https://checkout.stripe.com/c/pay/" + id : null,
          ui_mode: checkoutUI === "embedded" ? "embedded_page" : "hosted_page",
          client_secret: checkoutUI === "embedded" ? id + "_secret_example" : null,
        });
      return sessions.get(id)!;
    },
    async refundedCents() {
      return 0;
    },
    async retrieve(id) {
      return sessions.get(id)!;
    },
  };
  return { sessions, gateway };
}
function signedEvent(
  object: SessionData,
  type = "checkout.session.completed",
  id = "evt_" + randomUUID(),
): Stripe.Event {
  return {
    id,
    type,
    livemode: false,
    object: "event",
    data: { object: { ...object } },
  } as unknown as Stripe.Event;
}
function pay(s: SessionData) {
  s.status = "complete";
  s.payment_status = "paid";
  s.payment_intent = "pi_" + s.id;
}
describe("delivery and Stripe Test", () => {
  it("validates the tracking email before checkout and preserves the recipient on retries", async () => {
    const original = payload();
    const { gateway } = transport("embedded");
    const create = vi.fn(gateway.create);
    const submit = (email: string) =>
      startCheckout(
        db,
        { ...original, customer: { ...original.customer, email } },
        () => ({ ...gateway, create }),
        origin,
        now,
      );
    for (const invalid of [
      "",
      "correo-incompleto",
      "a@example.com\r\nBcc: other@example.com",
      "x".repeat(250) + "@example.com",
    ]) {
      await expect(submit(invalid)).rejects.toThrow();
    }
    expect(create).not.toHaveBeenCalled();
    expect(await db.prepare("SELECT ref FROM orders WHERE attempt=?").bind(original.attempt).first()).toBeNull();

    const receipt = await submit("  cliente+pedido@example.com  ");
    expect(create.mock.calls[0]?.[7]).toBe("cliente+pedido@example.com");
    expect(await submit("cliente+pedido@example.com")).toEqual(receipt);
    await expect(submit("otra@example.com")).rejects.toThrow(/otro carrito/);
    expect(create).toHaveBeenCalledTimes(1);
    const storedEmail = await db.prepare("SELECT email FROM orders WHERE ref=?").bind(receipt.ref).first("email");
    expect(storedEmail).toBe("cliente+pedido@example.com");
    expect(await publicStatus(db, receipt.ref)).toEqual({ payment: "pending" });
  });

  it("only sends the embedded form secret to its cart, reuses it on retry and waits for a verified webhook", async () => {
    const input = payload();
    const { gateway, sessions } = transport("embedded");
    const factory = () => gateway;
    const receipt = await startCheckout(db, input, factory, origin, now);
    const session = [...sessions.values()][0];
    expect(receipt).toEqual({
      ref: receipt.ref,
      clientSecret: session.client_secret,
      publishableKey: "pk_test_example",
    });
    expect(await startCheckout(db, input, factory, origin, now)).toEqual(receipt);
    expect(sessions.size).toBe(1);
    const row = await db.prepare("SELECT * FROM orders WHERE ref=?").bind(receipt.ref).first();
    expect(row).toMatchObject({ checkout_ui: "embedded", checkout_url: null, session_id: session.id });
    expect(JSON.stringify(row)).not.toContain(session.client_secret);
    expect(await publicStatus(db, receipt.ref)).toEqual({ payment: "pending" });
    await expect(
      startCheckout(
        db,
        { ...input, customer: { ...input.customer, phone: "600000008" } },
        factory,
        origin,
        now,
      ),
    ).rejects.toThrow(/otro carrito/);
    await expect(
      startCheckout(
        db,
        input,
        () => ({ ...gateway, retrieve: async () => ({ ...session, id: "cs_test_other" }) }),
        origin,
        now,
      ),
    ).rejects.toThrow();
    await expect(
      startCheckout(
        db,
        input,
        () => ({ ...gateway, retrieve: async () => ({ ...session, livemode: true }) }),
        origin,
        now,
      ),
    ).rejects.toThrow();
    pay(session);
    expect(await startCheckout(db, input, factory, origin, now)).toEqual({
      ref: receipt.ref,
      url: origin + "/pedido/resultado/" + receipt.ref,
    });
    expect(await publicStatus(db, receipt.ref)).toEqual({ payment: "pending" });
    await processEvent(db, signedEvent(session), gateway);
    expect(await publicStatus(db, receipt.ref)).toMatchObject({ payment: "paid", stage: "waiting" });
  });
  it("recovers a pre-migration hosted attempt using its original gateway parameters", async () => {
    const input = payload();
    const old = transport();
    await expect(
      startCheckout(
        db,
        input,
        () => ({
          ...old.gateway,
          create: async () => {
            throw Error("network");
          },
        }),
        origin,
        now,
      ),
    ).rejects.toThrow("network");
    const { gateway, sessions } = transport("embedded");
    const result = await startCheckout(db, input, () => gateway, origin, now);
    const session = [...sessions.values()][0];
    expect(session.ui_mode).toBe("hosted_page");
    expect(result).toEqual({ ref: result.ref, url: session.url });
    expect(await startCheckout(db, input, () => gateway, origin, now)).toEqual(result);
  });
  it("uses hosted Stripe when the public key is absent and rejects a wrong key before creating an order", async () => {
    const input = payload();
    const sandbox = { DB: db, STRIPE_SECRET_KEY: "sk_test_fromsandbox", STRIPE_WEBHOOK_SECRET: fakeSecret };
    for (const publishable of [undefined, "", "pk_test_REEMPLAZAR"]) {
      expect(stripeGateway({ ...sandbox, STRIPE_PUBLISHABLE_KEY: publishable }).configuration()).toEqual({
        mode: "hosted",
      });
    }
    for (const publishable of ["pk_live_example", "sk_test_example", "pk_test_REEMPLAZAR_extra"]) {
      const env = {
        DB: db,
        STRIPE_SECRET_KEY: "sk_test_fromsandbox",
        STRIPE_WEBHOOK_SECRET: fakeSecret,
        STRIPE_PUBLISHABLE_KEY: publishable,
      };
      await expect(startCheckout(db, input, () => stripeGateway(env), origin, now)).rejects.toThrow(
        /publicable/,
      );
    }
    expect(await db.prepare("SELECT 1 FROM orders WHERE attempt=?").bind(input.attempt).first()).toBeNull();
  });
  it("asks the Stripe SDK for embedded Checkout with a local return URL and keeps legacy requests identical", async () => {
    const params: URLSearchParams[] = [];
    const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      params.push(new URLSearchParams(String(init?.body)));
      return Response.json({ id: "cs_test_example" });
    });
    try {
      const gateway = stripeGateway({
        DB: db,
        STRIPE_SECRET_KEY: "sk_test_example",
        STRIPE_WEBHOOK_SECRET: fakeSecret,
        STRIPE_PUBLISHABLE_KEY: "pk_test_example",
      });
      expect(gateway.configuration()).toEqual({ mode: "embedded", publishableKey: "pk_test_example" });
      const ref = randomUUID();
      const expires = Math.floor(now.getTime() / 1000) + 3600;
      await gateway.create(ref, [], 250, origin, expires, 1, "embedded", "cliente@example.com");
      await gateway.create(ref, [], 250, origin, expires, 1, "hosted");
      expect(params[0].get("customer_email")).toBe("cliente@example.com");
      expect(params[1].has("customer_email")).toBe(false);
      expect(params[0].get("ui_mode")).toBe("embedded_page");
      expect(params[0].get("return_url")).toBe(origin + "/pedido/resultado/" + ref);
      expect(params[0].get("redirect_on_completion")).toBe("if_required");
      expect(params[0].has("success_url")).toBe(false);
      expect(params[0].has("cancel_url")).toBe(false);
      expect(params[1].get("success_url")).toBe(origin + "/pedido/resultado/" + ref);
      expect(params[1].has("ui_mode")).toBe(false);
      expect(params[1].has("return_url")).toBe(false);
    } finally {
      mock.mockRestore();
    }
  });
  it("persists one snapshot and one paid ticket through concurrent requests, replays and a D1 restart", async () => {
    const input = payload(),
      { gateway, sessions } = transport();
    const [a, b] = await Promise.all([
      startCheckout(db, input, () => gateway, origin, now),
      startCheckout(db, input, () => gateway, origin, now),
    ]);
    expect(a).toEqual(b);
    expect(sessions.size).toBe(1);
    expect(await publicStatus(db, a.ref)).toEqual({ payment: "pending" });
    const countBefore = (await board(db)).orders.length;
    const session = [...sessions.values()][0];
    await processEvent(db, signedEvent(session), gateway);
    expect((await board(db)).orders).toHaveLength(countBefore);
    pay(session);
    const event = signedEvent(session);
    await Promise.all([processEvent(db, event, gateway), processEvent(db, event, gateway)]);
    await processEvent(db, signedEvent(session), gateway);
    const status = await publicStatus(db, a.ref);
    expect(Object.keys(status).sort()).toEqual(["number", "payment", "stage"]);
    expect(status).toMatchObject({ payment: "paid", stage: "waiting" });
    await db.prepare("UPDATE products SET price_cents=710 WHERE id=?").bind(input.items[0].productId).run();
    const tickets = (await board(db)).orders;
    expect(tickets.length).toBe(countBefore + 1);
    const t = tickets.find((t) => t.number === status.number)!;
    expect(t).toMatchObject({ total_cents: 1790, fee_cents: 250, phone: input.customer.phone });
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toMatchObject({ baseCents: 700, unitCents: 770, quantity: 2 });
    expect(t.lines[0].extras.some((e) => e.cents === 70)).toBe(true);
    await db.prepare("UPDATE products SET price_cents=700 WHERE id=?").bind(input.items[0].productId).run();
    await expect(
      change(db, { type: "stage", number: t.number, from: "waiting", to: "delivered" }, "tablet"),
    ).rejects.toThrow();
    const accept = { type: "stage", number: t.number, from: "waiting", to: "accepted" };
    await expect(change(db, { ...accept, etaMinutes: 5 }, "tablet")).rejects.toThrow();
    const before = Date.now();
    await change(db, { ...accept, etaMinutes: 30 }, "tablet");
    const eta = (await publicStatus(db, a.ref)).etaAt!;
    expect(eta).toBeGreaterThanOrEqual(before + 30 * 60000);
    expect(eta).toBeLessThanOrEqual(Date.now() + 30 * 60000);
    await expect(change(db, { ...accept, etaMinutes: 60 }, "tablet")).rejects.toThrow();
    expect((await board(db)).orders.find((order) => order.number === t.number)?.etaAt).toBe(eta);
    for (const [from, to] of [
      ["accepted", "preparing"],
      ["preparing", "delivering"],
      ["delivering", "delivered"],
    ]) {
      await change(db, { type: "stage", number: t.number, from, to }, "tablet");
      expect((await publicStatus(db, a.ref)).etaAt).toBe(to === "delivered" ? undefined : eta);
    }
    await proxy.dispose();
    proxy = await open(path);
    db = proxy.env.DB;
    expect(await publicStatus(db, a.ref)).toMatchObject({
      number: t.number,
      stage: "delivered",
      payment: "paid",
    });
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM order_history WHERE order_ref=?").bind(a.ref).first("n"),
    ).toBe(4);
  }, 45000);
  it("refuses off-zone addresses, forged cents, unavailable items, bad options, closure and pause before opening Stripe", async () => {
    const factory = vi.fn(() => transport().gateway);
    const input = payload();
    const submit = (data: unknown, date = now) => startCheckout(db, data, factory, origin, date);
    await expect(
      submit({ ...input, customer: { ...input.customer, street: "Fuera del reparto" } }),
    ).rejects.toThrow(/zona/);
    await expect(submit({ ...input, customer: { ...input.customer, postcode: "99999" } })).rejects.toThrow(
      /zona/,
    );
    await expect(submit({ ...input, expectedTotalCents: 1 })).rejects.toThrow(/importe/);
    await expect(submit({ ...input, items: [{ ...input.items[0], quantity: 1 }] })).rejects.toThrow(
      /mínimo/,
    );
    await expect(submit({ ...input, items: [{ ...input.items[0], selections: {} }] })).rejects.toThrow(
      /opciones/,
    );
    await expect(
      submit({
        ...input,
        items: [{ ...input.items[0], selections: { "kebab-protein": ["kebab-pollo", "kebab-pollo"] } }],
      }),
    ).rejects.toThrow(/opciones/);
    await expect(submit(input, new Date("2026-12-07T12:00:00Z"))).rejects.toThrow(/cerrado/);
    await change(db, { type: "pause", paused: true }, "tablet");
    await expect(submit(input)).rejects.toThrow(/pausado/);
    await change(db, { type: "pause", paused: false }, "tablet");
    await change(
      db,
      { type: "availability", productId: input.items[0].productId, available: false },
      "tablet",
    );
    await expect(submit(input)).rejects.toThrow(/agotado/);
    await change(
      db,
      { type: "availability", productId: input.items[0].productId, available: true },
      "tablet",
    );
    expect(factory).not.toHaveBeenCalled();
    expect(await db.prepare("SELECT 1 FROM orders WHERE attempt=?").bind(input.attempt).first()).toBeNull();
    const catalog = await readCatalog(db);
    expect(isOpen(catalog, new Date("2026-07-02T10:15:00Z"))).toBe(true);
    expect(isOpen(catalog, new Date("2026-07-02T14:00:00Z"))).toBe(false);
  });
  it("reconciles an uncertain create with the same Stripe key and rejects changed retry payloads", async () => {
    const input = payload(),
      { gateway, sessions } = transport();
    const unstable = {
      ...gateway,
      create: vi.fn(gateway.create).mockImplementationOnce(async (...args) => {
        await gateway.create(...args);
        throw Error("network");
      }),
    };
    await expect(startCheckout(db, input, () => unstable, origin, now)).rejects.toThrow(/network/);
    const result = await startCheckout(db, input, () => unstable, origin, now);
    expect(sessions.size).toBe(1);
    expect(sessions.has("cs_test_" + result.ref)).toBe(true);
    await expect(
      startCheckout(
        db,
        { ...input, customer: { ...input.customer, name: "Otra persona" } },
        () => unstable,
        origin,
        now,
      ),
    ).rejects.toThrow(/otro carrito/);
  });
  it("keeps the order pending on early return, invalid events or mismatched Stripe data; expires without creating a ticket", async () => {
    const { gateway, sessions } = transport(),
      result = await startCheckout(db, payload(), () => gateway, origin, now),
      s = [...sessions.values()][0];
    expect(await publicStatus(db, result.ref)).toEqual({ payment: "pending" });
    const event = () => signedEvent({ ...s, status: "complete", payment_status: "paid" });
    for (const bad of [
      { currency: "usd" },
      { amount_total: 1 },
      { id: "cs_test_other" },
      { livemode: true },
      { client_reference_id: "other" },
    ]) {
      await expect(processEvent(db, signedEvent({ ...s, ...bad }), gateway)).rejects.toThrow();
    }
    await expect(processEvent(db, { ...event(), livemode: true }, gateway)).rejects.toThrow();
    await processEvent(db, event(), gateway);
    expect(await publicStatus(db, result.ref)).toEqual({ payment: "pending" });
    await expect(
      processEvent(db, event(), { ...gateway, retrieve: async () => ({ ...s, amount_total: 5 }) }),
    ).rejects.toThrow();
    s.status = "expired";
    await processEvent(db, signedEvent(s, "checkout.session.expired"), gateway);
    expect(await publicStatus(db, result.ref)).toEqual({ payment: "expired" });
  });
  it("does not reserve an order or contact Stripe when the signing secret is missing", async () => {
    const input = payload();
    const env = { DB: db, STRIPE_SECRET_KEY: "sk_test_localfixture" };
    await expect(startCheckout(db, input, () => stripeGateway(env), origin, now)).rejects.toThrow(
      /webhook/,
    );
    expect(
      await db.prepare("SELECT number FROM orders WHERE attempt=?").bind(input.attempt).first(),
    ).toBeNull();
  });
  it("rejects live credentials and verifies the signature against the original bytes", async () => {
    expect(() => stripeTest({ DB: db, STRIPE_SECRET_KEY: "sk_live_example" })).toThrow();
    const env = { DB: db, STRIPE_SECRET_KEY: "sk_test_fixture_key-1", STRIPE_WEBHOOK_SECRET: fakeSecret };
    const raw = JSON.stringify({
      id: "evt_fixture",
      object: "event",
      type: "checkout.session.completed",
      livemode: false,
      data: { object: {} },
    });
    const t = Math.floor(Date.now() / 1000),
      sign = (body: string) =>
        "t=" +
        t +
        ",v1=" +
        createHmac("sha256", fakeSecret)
          .update(t + "." + body)
          .digest("hex");
    expect((await verifyEvent(env, raw, sign(raw))).id).toBe("evt_fixture");
    await expect(verifyEvent(env, raw + " ", sign(raw))).rejects.toThrow(/Firma/);
    await expect(verifyEvent(env, raw, null)).rejects.toThrow();
    expect(await staffSession(db, randomUUID())).toBeNull();
  });
  it("distinguishes cancellation from a confirmed full test refund", async () => {
    const { gateway, sessions } = transport(),
      { ref } = await startCheckout(db, payload(), () => gateway, origin, now);
    const s = [...sessions.values()][0];
    pay(s);
    await processEvent(db, signedEvent(s), gateway);
    const { number } = await publicStatus(db, ref);
    await change(db, { type: "stage", number, from: "waiting", to: "cancelled" }, "tablet");
    expect(await publicStatus(db, ref)).toMatchObject({ stage: "cancelled", payment: "paid" });
    const refund = {
      id: "evt_" + randomUUID(),
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          livemode: false,
          currency: "eur",
          payment_intent: s.payment_intent,
          amount: s.amount_total,
          amount_refunded: s.amount_total,
          refunded: true,
        },
      },
    } as unknown as Stripe.Event;
    await processEvent(db, refund, gateway);
    expect((await publicStatus(db, ref)).payment).toBe("paid");
    const confirmed = { ...gateway, refundedCents: async () => s.amount_total! };
    await processEvent(db, refund, confirmed);
    await processEvent(db, refund, confirmed);
    expect(await publicStatus(db, ref)).toMatchObject({ stage: "cancelled", payment: "refunded" });
  });
});
