import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHmac, pbkdf2Sync, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { getPlatformProxy } from "wrangler";
import { provisionTestDB } from "./test-database.mjs";

const manual = process.argv.includes("--manual");
const root = manual
  ? path.resolve(".local/ensayo")
  : await fs.mkdtemp(path.join(os.tmpdir(), "dejavu-browser-"));
await fs.mkdir(root, { recursive: true, mode: 0o700 });
const configPath = path.join(root, "wrangler.json");
const origin = "http://127.0.0.1:4175";
const provider = "http://127.0.0.1:4186";
const control = manual ? randomUUID() : process.env.DEJAVU_E2E_TOKEN;
if (!control) throw new Error("Run this server with Playwright.");

async function createOnce(file, contents) {
  try {
    await fs.writeFile(file, contents, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return fs.readFile(file, "utf8");
}
const config = {
  name: "dejavu-browser-fixture",
  compatibility_date: "2026-11-01",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: [{ binding: "DB", database_name: "fixture", database_id: randomUUID() }],
  vars: {
    STRIPE_SECRET_KEY: "sk_test_localfixture",
    STRIPE_WEBHOOK_SECRET: "whsec_" + randomUUID(),
    APP_ORIGIN: origin,
    ORDER_EMAIL_MODE: "preview",
    ORDER_TRACKING_ORIGIN: manual ? "http://127.0.0.1:4195" : origin,
  },
};
const saved = JSON.parse(await createOnce(configPath, JSON.stringify(config)));
// Old rehearsal databases keep their account and order data when upgrading the fixture.
if (saved.vars.ORDER_TRACKING_ORIGIN !== config.vars.ORDER_TRACKING_ORIGIN || saved.vars.ORDER_EMAIL_MODE !== "preview") {
  saved.vars.ORDER_TRACKING_ORIGIN = config.vars.ORDER_TRACKING_ORIGIN;
  saved.vars.ORDER_EMAIL_MODE = "preview";
  await fs.writeFile(configPath, JSON.stringify(saved), { mode: 0o600 });
}
const secret = saved.vars.STRIPE_WEBHOOK_SECRET;
const password = manual
  ? (await createOnce(path.join(root, "tablet.txt"), "tablet\n" + randomUUID() + "\n"))
      .trimEnd()
      .split(/\r?\n/)[1]
  : control;
const proxy = await getPlatformProxy({ configPath, persist: { path: root }, remoteBindings: false });
const db = proxy.env.DB;
try {
  await provisionTestDB(db);
  await db
    .prepare("UPDATE opening_hours SET windows='[[0,1440]]', display='24 horas (ensayo local)'")
    .run();
  const salt = randomUUID(),
    verifier = pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("hex");
  await db
    .prepare("INSERT INTO staff VALUES(?,?,?,'staff') ON CONFLICT(username) DO NOTHING")
    .bind("tablet", salt, verifier)
    .run();
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS fixture_sessions (id TEXT PRIMARY KEY, attempt TEXT UNIQUE NOT NULL, document TEXT NOT NULL)",
    )
    .run();
} catch (error) {
  await proxy.dispose();
  throw error;
}
async function sessionForAttempt(key) {
  const data = await db
    .prepare("SELECT document FROM fixture_sessions WHERE attempt=?")
    .bind(key)
    .first("document");
  return data ? JSON.parse(data) : null;
}
async function webhook(session) {
  const payload = JSON.stringify({
    id: "evt_" + session.id,
    object: "event",
    livemode: false,
    type: "checkout.session.completed",
    data: { object: session },
  });
  const t = Math.floor(Date.now() / 1000),
    sig = createHmac("sha256", secret)
      .update(t + "." + payload)
      .digest("hex");
  return fetch(origin + "/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": "t=" + t + ",v1=" + sig, "content-type": "application/json" },
    body: payload,
  });
}
// Only this separate test process serves the payment provider double.
const fixture = http.createServer(async (req, res) => {
  const reply = (code, data) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  try {
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, "http://127.0.0.1:4186");
    if (url.pathname === "/v1/checkout/sessions" && req.method === "GET") {
      if (req.headers.authorization !== "Bearer sk_test_localfixture") return reply(403, {});
      const params = url.searchParams;
      const limit = Number(params.get("limit") ?? 10);
      const from = Number(params.get("created[gte]") ?? 0);
      const to = Number(params.get("created[lte]") ?? Math.floor(Date.now() / 1000));
      const status = params.get("status");
      const after = params.get("starting_after");
      if (![from, to, limit].every(Number.isSafeInteger) || limit < 1 || limit > 100 || from > to)
        return reply(400, { error: { message: "Invalid session list parameters" } });
      const cursor = after && await db.prepare("SELECT rowid AS position FROM fixture_sessions WHERE id=?")
        .bind(after).first("position");
      if (after && cursor == null) return reply(400, { error: { message: "Invalid session cursor" } });
      // Older rehearsal sessions predate document.created. Their order supplies the timestamp.
      const { results } = await db.prepare(`SELECT f.document FROM fixture_sessions f
        LEFT JOIN orders o ON o.ref=json_extract(f.document,'$.client_reference_id')
        WHERE COALESCE(json_extract(f.document,'$.created'),CAST(o.created/1000 AS INTEGER)) BETWEEN ? AND ?
          AND (? IS NULL OR json_extract(f.document,'$.status')=?)
          AND (? IS NULL OR f.rowid<?) ORDER BY f.rowid DESC LIMIT ?`)
        .bind(from, to, status, status, cursor, cursor, limit + 1).all();
      return reply(200, {
        object: "list", url: url.pathname, has_more: results.length > limit,
        data: results.slice(0, limit).map(row => JSON.parse(row.document)),
      });
    }
    if (url.pathname === "/v1/checkout/sessions" && req.method === "POST") {
      if (req.headers.authorization !== "Bearer sk_test_localfixture") return reply(403, {});
      const p = new URLSearchParams(body),
        key = req.headers["idempotency-key"];
      if (!key || p.get("allowed_payment_method_types[0]") !== "card")
        return reply(400, { error: { message: "Missing idempotency key or card filter." } });
      const previous = await sessionForAttempt(key);
      if (previous) return reply(200, previous);
      let total = 0;
      for (let i = 0; p.has("line_items[" + i + "][quantity]"); i++) {
        const prefix = "line_items[" + i + "]";
        if (p.get(prefix + "[price_data][currency]") !== "eur") return reply(400, {});
        total += Number(p.get(prefix + "[quantity]")) * Number(p.get(prefix + "[price_data][unit_amount]"));
      }
      const id = "cs_test_" + randomUUID();
      const session = {
        id,
        created: Math.floor(Date.now() / 1000),
        object: "checkout.session",
        livemode: false,
        mode: p.get("mode"),
        client_reference_id: p.get("client_reference_id"),
        customer_email: p.get("customer_email"),
        metadata: { order_ref: p.get("metadata[order_ref]") },
        amount_total: total,
        currency: "eur",
        status: "open",
        payment_status: "unpaid",
        payment_intent: null,
        url: "https://checkout.stripe.com/c/pay/" + id,
        success_url: p.get("success_url"),
        cancel_url: p.get("cancel_url"),
      };
      await db
        .prepare("INSERT INTO fixture_sessions VALUES(?,?,?) ON CONFLICT(attempt) DO NOTHING")
        .bind(id, key, JSON.stringify(session))
        .run();
      return reply(200, await sessionForAttempt(key));
    }
    const document = await db
      .prepare("SELECT document FROM fixture_sessions WHERE id=?")
      .bind(url.pathname.split("/").pop())
      .first("document");
    const session = document && JSON.parse(document);
    if (!session) return reply(404, {});
    if (
      url.pathname.startsWith("/v1/checkout/sessions/") &&
      req.headers.authorization === "Bearer sk_test_localfixture"
    )
      return reply(200, session);
    if (req.headers["x-fixture-token"] !== control) return reply(403, {});
    if (url.pathname.startsWith("/confirm/") && req.method === "POST") {
      session.status = "complete";
      session.payment_status = "paid";
      session.payment_intent = "pi_" + session.id;
      await db
        .prepare("UPDATE fixture_sessions SET document=? WHERE id=?")
        .bind(JSON.stringify(session), session.id)
        .run();
      const response = await webhook(session);
      return reply(response.status, await response.json());
    }
    if (url.pathname.startsWith("/session/")) return reply(200, session);
    reply(404, {});
  } catch {
    reply(500, { error: "Fixture error" });
  }
});
await new Promise((resolve, reject) => fixture.once("error", reject).listen(4186, "127.0.0.1", resolve));
const front = manual
  ? await (await import("./demo-proxy.mjs")).startDemoProxy({ control, origin, provider, port: 4195 })
  : null;
if (manual) {
  console.log("Pedido de ensayo: http://127.0.0.1:4195/pedido-online");
  console.log("Panel: http://127.0.0.1:4195/gestion · Acceso en .local/ensayo/tablet.txt");
}
const child = spawn(
  process.execPath,
  ["scripts/dev.mjs", "--port", "4175"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      DEJAVU_DEV_CONFIG: configPath,
      DEJAVU_TEST_DB: root,
      NODE_OPTIONS:
        (process.env.NODE_OPTIONS || "") +
        ' --require "' +
        path.resolve("e2e/support/stripe-transport.cjs").split(path.sep).join("/") +
        '"',
    },
  },
);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
child.once("exit", async (code) => {
  fixture.close();
  front?.close();
  await proxy.dispose();
  process.exit(code ?? 0);
});
