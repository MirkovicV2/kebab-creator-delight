import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHmac, pbkdf2Sync, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { getPlatformProxy } from "wrangler";
import { provisionTestDB } from "./test-database.mjs";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "dejavu-browser-"));
const configPath = path.join(root, "wrangler.json");
const origin = "http://127.0.0.1:4175";
const secret = "whsec_" + randomUUID();
const control = process.env.DEJAVU_E2E_TOKEN;
if (!control) throw new Error("Run this server with Playwright.");
const config = {
  name: "dejavu-browser-fixture",
  compatibility_date: "2026-11-01",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: [{ binding: "DB", database_name: "fixture", database_id: randomUUID() }],
  vars: { STRIPE_SECRET_KEY: "sk_test_localfixture", STRIPE_WEBHOOK_SECRET: secret, APP_ORIGIN: origin },
};
await fs.writeFile(configPath, JSON.stringify(config));
const proxy = await getPlatformProxy({ configPath, persist: { path: root }, remoteBindings: false });
try {
  const db = proxy.env.DB;
  await provisionTestDB(db);
  await db.prepare("UPDATE opening_hours SET windows='[[0,1440]]'").run();
  const salt = randomUUID(),
    verifier = pbkdf2Sync(control, salt, 100000, 32, "sha256").toString("hex");
  await db.prepare("INSERT INTO staff VALUES(?,?,?,'staff')").bind("tablet", salt, verifier).run();
} finally {
  await proxy.dispose();
}
const sessions = new Map(),
  byKey = new Map();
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
    if (url.pathname === "/v1/checkout/sessions" && req.method === "POST") {
      if (req.headers.authorization !== "Bearer sk_test_localfixture") return reply(403, {});
      const p = new URLSearchParams(body),
        key = req.headers["idempotency-key"];
      if (!key || p.get("allowed_payment_method_types[0]") !== "card")
        return reply(400, { error: { message: "Missing idempotency key or card filter." } });
      if (byKey.has(key)) return reply(200, byKey.get(key));
      let total = 0;
      for (let i = 0; p.has("line_items[" + i + "][quantity]"); i++) {
        const prefix = "line_items[" + i + "]";
        if (p.get(prefix + "[price_data][currency]") !== "eur") return reply(400, {});
        total += Number(p.get(prefix + "[quantity]")) * Number(p.get(prefix + "[price_data][unit_amount]"));
      }
      const id = "cs_test_" + randomUUID();
      const session = {
        id,
        object: "checkout.session",
        livemode: false,
        mode: p.get("mode"),
        client_reference_id: p.get("client_reference_id"),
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
      sessions.set(id, session);
      byKey.set(key, session);
      return reply(200, session);
    }
    const session = sessions.get(url.pathname.split("/").pop());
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
const child = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", "4175"],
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
child.once("exit", (code) => {
  fixture.close();
  process.exit(code ?? 0);
});
