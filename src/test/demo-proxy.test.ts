import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startDemoProxy } from "../../scripts/demo-proxy.mjs";

const servers: Server[] = [];
const token = randomUUID();
const ref = randomUUID();
const id = "cs_test_" + randomUUID();
const path = "/pedido/resultado/" + ref;
let origin: string, front: string;
let confirmations = 0;
let successURL: string;

function address(server: Server) {
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>((ready, reject) => server.once("error", reject).listen(0, "127.0.0.1", ready));
  return address(server);
}

beforeAll(async () => {
  origin = await listen(
    createServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ref, url: "https://checkout.stripe.com/c/pay/" + id }));
    }),
  );
  successURL = origin + path;
  const provider = await listen(
    createServer((req, res) => {
      if (req.headers["x-fixture-token"] !== token) return void res.writeHead(403).end();
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url === "/confirm/" + id) {
        confirmations++;
        res.end("{}");
      } else if (req.method === "GET" && req.url === "/session/" + id) {
        res.end(
          JSON.stringify({
            id,
            livemode: false,
            currency: "eur",
            amount_total: 1790,
            client_reference_id: ref,
            success_url: successURL,
            cancel_url: origin + path + "?cancelado=1",
          }),
        );
      } else res.writeHead(404).end();
    }),
  );
  const proxy = await startDemoProxy({ origin, provider, control: token, port: 0 });
  servers.push(proxy);
  front = address(proxy);
});

afterAll(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((done) => {
          server.close(() => done());
          server.closeAllConnections();
        }),
    ),
  );
});

it("keeps checkout on loopback and notifies the provider only when the customer confirms", async () => {
  const checkout = await fetch(front + "/api/checkout", { method: "POST", headers: { origin: front } });
  const paymentPage = front + "/ensayo/pago/" + id;
  expect(await checkout.json()).toEqual({ ref, url: paymentPage });
  const html = await (await fetch(paymentPage)).text();
  expect(html).toContain("17,90");
  expect(html).not.toContain(token);
  const submit = (action: string, origin = front) =>
    fetch(paymentPage + "/" + action, {
      method: "POST",
      redirect: "manual",
      headers: { origin, referer: paymentPage },
    });
  const before = confirmations;
  const cancelled = await submit("cancelar");
  expect(cancelled.status).toBe(303);
  expect(cancelled.headers.get("location")).toBe(path + "?cancelado=1");
  expect((await submit("confirmar", "https://example.invalid")).status).toBe(403);
  expect(confirmations).toBe(before);
  const confirmed = await submit("confirmar");
  expect(confirmed.status).toBe(303);
  expect(confirmed.headers.get("location")).toBe(path);
  expect(confirmations).toBe(before + 1);
});

it("rejects an external return URL before notifying the provider", async () => {
  successURL = "https://example.invalid" + path;
  try {
    const before = confirmations;
    const page = front + "/ensayo/pago/" + id;
    const response = await fetch(page + "/confirmar", {
      method: "POST",
      redirect: "manual",
      headers: { origin: front, referer: page },
    });
    expect(response.status).toBe(502);
    expect(response.headers.has("location")).toBe(false);
    expect(confirmations).toBe(before);
  } finally {
    successURL = origin + path;
  }
});
