import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { D1Database } from "@cloudflare/workers-types";
import { provisionTestDB } from "../../scripts/test-database.mjs";
import { readOpsStatus, runOpsMonitor } from "@/server/ops-monitor";
import { notifyOpenIncidents, staffAlertChannel } from "@/server/ops-notifications";
import type { SessionData } from "@/server/stripe";

const minute = 60_000, now = Date.now();
let proxy: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>, db: D1Database;
beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), "dejavu-ops-"));
  const configPath = join(dir, "wrangler.json");
  await writeFile(configPath, JSON.stringify({
    name: "ops-test", compatibility_date: "2026-11-01",
    d1_databases: [{ binding: "DB", database_name: "test", database_id: randomUUID() }],
  }));
  proxy = await getPlatformProxy({ configPath, remoteBindings: false, persist: { path: dir } });
  db = proxy.env.DB;
  await provisionTestDB(db);
}, 45_000);
afterAll(async () => { await proxy?.dispose(); });
beforeEach(async () => {
  await db.batch([
    ...["ops_notifications", "ops_incidents", "ops_stage_observations", "ops_checkout_checks", "order_history", "orders"]
      .map(t => db.prepare("DELETE FROM " + t)),
    db.prepare("UPDATE ops_monitor_state SET error=NULL,last_run_at=NULL,last_successful_at=NULL,lease_token=NULL,lease_until=0"),
  ]);
});
async function order(payment = "pending", stage = "waiting", linked = true, paidAt: number | null = null) {
  const ref = randomUUID();
  await db.prepare(`INSERT INTO orders(ref,attempt,fingerprint,created,name,phone,address,zone_name,subtotal_cents,fee_cents,total_cents,payment,stage,session_id,paid_at)
    VALUES(?,?,'fixture',?,'Private name','Private phone','Private street','Zone',1200,250,1450,?,?,?,?)`)
    .bind(ref, ref, now - 60 * minute, payment, stage, linked ? "cs_test_" + ref : null, paidAt).run();
  return ref;
}
function session(ref: string, changes: Partial<SessionData> = {}): SessionData {
  return {
    id: "cs_test_" + ref, client_reference_id: ref, metadata: { order_ref: ref }, mode: "payment",
    status: "complete", payment_status: "paid", payment_intent: "pi_" + ref, livemode: false,
    amount_total: 1450, currency: "eur", url: null, ...changes,
  };
}
function reader() {
  return {
    retrieve: vi.fn(async (id: string) => session(id.slice("cs_test_".length))),
    list: vi.fn(async (_created: { gte: number; lte: number }, _after: string | null): Promise<{data: SessionData[]; has_more: boolean}> =>
      ({ data: [], has_more: false })),
  };
}
describe("operational reconciliation in local D1", () => {
  it("captures one private backup per incident and retries an ambiguous provider response with the same key", async () => {
    const ref = await order("paid", "waiting", true, now - 4 * minute);
    const local = { DB: db, APP_ORIGIN: "http://localhost:3000" };
    await runOpsMonitor(local, { now, reader: reader() });
    await Promise.all([notifyOpenIncidents(local), notifyOpenIncidents(local)]);
    const preview = await db.prepare("SELECT status,message,attempts FROM ops_notifications").all<{status:string;message:string;attempts:number}>();
    expect(preview.results).toHaveLength(1);
    expect(preview.results[0]).toMatchObject({ status: "captured", attempts: 1 });
    expect(preview.results[0].message).toContain("/gestion/incidencias");
    expect(preview.results[0].message).not.toContain("Private");
    expect(staffAlertChannel({ ...local, OPS_ALERT_MODE: "resend" })).toBe("unconfigured");
    const liveTransport = { ...local, OPS_ALERT_MODE: "resend", OPS_ALERT_EMAIL: "staff@example.org",
      ORDER_EMAIL_FROM: "pedidos@example.org", RESEND_API_KEY: "re_fixture", ORDER_TRACKING_ORIGIN: "https://pedidos.example.org" };
    const keys: string[] = [];
    const original = globalThis.fetch;
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) !== "https://api.resend.com/emails") return original(input, init);
      keys.push(new Headers(init?.headers).get("Idempotency-Key")!);
      return Response.json(keys.length === 1 ? {} : { id: "fake" }, { status: keys.length === 1 ? 503 : 200 });
    });
    try {
      await notifyOpenIncidents(liveTransport);
      expect(await db.prepare("SELECT status FROM ops_notifications WHERE mode='resend'").first("status")).toBe("pending");
      await db.prepare("UPDATE ops_notifications SET retry_at=0 WHERE mode='resend'").run();
      await Promise.all([notifyOpenIncidents(liveTransport), notifyOpenIncidents(liveTransport)]);
      expect(keys).toEqual([`ops-${ref}-unattended`, `ops-${ref}-unattended`]);
      expect(await db.prepare("SELECT status FROM ops_notifications WHERE mode='resend'").first("status")).toBe("sent");
    } finally { fetch.mockRestore(); }
  });
  it("uses the time of payment and cancellation, keeps a single incident and closes it atomically", async () => {
    const waiting = await order("paid", "waiting", true, now - 3 * minute);
    const fresh = await order("paid", "waiting", true, now - minute);
    const cancelled = await order("paid", "cancelled", true, now - 60 * minute);
    await db.prepare("INSERT INTO order_history(order_ref,stage,actor,changed) VALUES(?,'cancelled','fixture',?)")
      .bind(cancelled, now - 14 * minute).run();
    const gateway = reader();
    await runOpsMonitor({ DB: db }, { now, reader: gateway });
    expect((await readOpsStatus(db)).open.map(i => i.kind)).toEqual(["unattended"]);
    await runOpsMonitor({ DB: db }, { now: now + minute, reader: gateway });
    await runOpsMonitor({ DB: db }, { now: now + minute, reader: gateway });
    const status = await readOpsStatus(db);
    expect(status.open.map(i => i.kind)).toEqual(["unattended", "refund_overdue"]);
    expect(status.openCount).toBe(2);
    expect(JSON.stringify(status)).not.toMatch(/Private|cs_test_|pi_/);
    expect(JSON.stringify(status)).not.toContain(fresh);
    await db.batch([
      db.prepare("UPDATE orders SET stage='accepted' WHERE ref=?").bind(waiting),
      db.prepare("UPDATE orders SET payment='refunded' WHERE ref=?").bind(cancelled),
    ]);
    expect((await readOpsStatus(db)).openCount).toBe(0);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM ops_incidents WHERE resolved_at IS NOT NULL").first("n")).toBe(2);
  });
  it("identifies a confirmed linked payment without marking it paid or creating a duplicate notification", async () => {
    const ref = await order();
    const gateway = reader();
    await Promise.all(Array.from({ length: 3 }, () => runOpsMonitor({ DB: db }, { reader: gateway, now })));
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + 2 * minute });
    expect(gateway.retrieve).toHaveBeenCalledTimes(1);
    expect((await readOpsStatus(db)).open.map(i => i.kind)).toEqual(["unrecorded_payment"]);
    expect(await db.prepare("SELECT payment FROM orders WHERE ref=?").bind(ref).first("payment")).toBe("pending");
    await db.prepare("UPDATE orders SET payment='paid',paid_at=? WHERE ref=?").bind(now, ref).run();
    expect((await readOpsStatus(db)).open).toEqual([]);
  });
  it("observes historical orders without reliable timestamps for a full grace period", async () => {
    const waiting = await order("paid", "waiting", true, null);
    await order("paid", "cancelled", true, null);
    const gateway = reader();
    await runOpsMonitor({ DB: db }, { reader: gateway, now });
    expect((await readOpsStatus(db)).openCount).toBe(0);
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + 3 * minute });
    expect((await readOpsStatus(db)).open.map(i => i.kind)).toEqual(["unattended"]);
    await db.prepare("UPDATE orders SET stage='accepted' WHERE ref=?").bind(waiting).run();
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + 15 * minute });
    expect((await readOpsStatus(db)).open.map(i => i.kind)).toEqual(["refund_overdue"]);
  });
  it("resumes a filtered session listing at the durable cursor and recovers a missing local association", async () => {
    const ref = await order("pending", "waiting", false);
    const gateway = reader();
    const foreign = session("other-restaurant");
    gateway.list.mockResolvedValueOnce({ data: [foreign], has_more: true })
      .mockResolvedValueOnce({ data: [session(ref)], has_more: false });
    await runOpsMonitor({ DB: db }, { reader: gateway, now });
    expect((await readOpsStatus(db)).openCount).toBe(0);
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + minute });
    expect(gateway.list.mock.calls.map(args => args[1])).toEqual([null, foreign.id]);
    expect(gateway.retrieve).not.toHaveBeenCalled();
    expect((await readOpsStatus(db)).open.map(i => i.kind)).toEqual(["unrecorded_payment"]);
    expect(await db.prepare("SELECT session_id,payment FROM orders WHERE ref=?").bind(ref).first()).toEqual({ session_id: null, payment: "pending" });
  });
  it("rejects foreign, live, unpaid, wrong amount, currency, session ID and reference", async () => {
    const ref = await order("pending", "waiting", false);
    const linked = await order();
    const gateway = reader();
    gateway.retrieve.mockResolvedValue(session(linked, { id: "cs_test_different" }));
    gateway.list.mockResolvedValue({ has_more: false, data: [
      session(ref, { livemode: true }), session(ref, { currency: "usd" }), session(ref, { amount_total: 1449 }),
      session(ref, { metadata: { order_ref: "foreign" } }), session(ref, { client_reference_id: "foreign" }),
      session(ref, { status: "open" }), session(ref, { payment_status: "unpaid" }), session(ref, { mode: "subscription" }),
      session(ref, { id: "cs_live_other" }), session(ref, { payment_intent: null }),
    ] });
    await runOpsMonitor({ DB: db }, { reader: gateway, now });
    expect((await readOpsStatus(db)).open).toEqual([]);
  });
  it("checks local incidents without Stripe, reports permissions and recovers on a later pass", async () => {
    await order("paid", "waiting", true, now - 4 * minute);
    await order();
    const gateway = reader();
    await runOpsMonitor({ DB: db }, { now });
    expect(await readOpsStatus(db)).toMatchObject({ error: "stripe_unconfigured", openCount: 1, lastSuccessfulAt: null });
    gateway.retrieve.mockRejectedValueOnce({ statusCode: 403, message: "private provider message" });
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + minute });
    expect(await readOpsStatus(db)).toMatchObject({ error: "stripe_forbidden", openCount: 1, lastSuccessfulAt: null });
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + 2 * minute });
    expect(await readOpsStatus(db)).toMatchObject({ error: null, openCount: 2, lastSuccessfulAt: now + 2 * minute });
  });
  it("limits the batch, tolerates a stale sandbox session and revisits a timed out check", async () => {
    for (let i=0; i<10; i++) await order();
    const gateway = reader();
    gateway.retrieve.mockRejectedValueOnce({ statusCode: 404 }).mockRejectedValueOnce(new Error("timeout"));
    await runOpsMonitor({ DB: db }, { reader: gateway, now });
    expect(await readOpsStatus(db)).toMatchObject({ error: "stripe_unavailable", openCount: 0 });
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + minute });
    expect(await readOpsStatus(db)).toMatchObject({ error: "stripe_session_missing", openCount: 8 });
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + 2 * minute });
    expect(await readOpsStatus(db)).toMatchObject({ error: "stripe_session_missing", openCount: 9, lastSuccessfulAt: null });
    await runOpsMonitor({ DB: db }, { reader: gateway, now: now + 15 * minute });
    expect(await readOpsStatus(db)).toMatchObject({ error: null, openCount: 10, lastSuccessfulAt: now + 15 * minute });
  });
  it("recovers an unlinked payment when a sandbox change invalidates a saved page cursor", async () => {
    const ref = await order("pending", "waiting", false);
    const gateway = reader();
    const foreign = session("other-sandbox");
    gateway.list.mockResolvedValueOnce({ data: [foreign], has_more: true })
      .mockRejectedValueOnce({ statusCode: 400 })
      .mockResolvedValueOnce({ data: [session(ref)], has_more: false });
    for (let tick = 0; tick < 3; tick++) await runOpsMonitor({ DB: db }, { reader: gateway, now: now + tick * minute });
    expect(gateway.list.mock.calls.map(args => args[1])).toEqual([null, foreign.id, null]);
    expect(await readOpsStatus(db)).toMatchObject({ error: null, open: [{ kind: "unrecorded_payment" }] });
  });
  it("does not create a payment incident if the signed webhook updates D1 during the Stripe read", async () => {
    const ref = await order();
    const gateway = reader();
    gateway.retrieve.mockImplementationOnce(async () => {
      await db.prepare("UPDATE orders SET payment='paid',paid_at=? WHERE ref=?").bind(now, ref).run();
      return session(ref);
    });
    await runOpsMonitor({ DB: db }, { reader: gateway, now });
    expect((await readOpsStatus(db)).openCount).toBe(0);
  });
});
