import http from "node:http";
import net from "node:net";

const sessionPattern = /^cs_test_[a-zA-Z0-9_-]{1,160}$/;
const referencePattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hopHeaders = [
  "connection",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];
const demoHeaders = {
  "cache-control": "no-store",
  "referrer-policy": "same-origin",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
};

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { ...demoHeaders, "content-type": type });
  res.end(body);
}

async function readLimited(stream, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) throw fail(413, "Solicitud demasiado grande.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function filteredHeaders(headers) {
  const result = { ...headers };
  const connection = (headers.connection || "").split(",").map((name) => name.trim().toLowerCase());
  for (const key of [...hopHeaders, ...connection]) delete result[key];
  return result;
}

function resultPath(value, ref, cancelled, origins) {
  const path = "/pedido/resultado/" + ref;
  const target = new URL(value);
  if (
    !referencePattern.test(ref) ||
    !origins.some((url) => url.origin === target.origin) ||
    target.username ||
    target.password ||
    target.hash ||
    target.pathname !== path ||
    target.search !== (cancelled ? "?cancelado=1" : "")
  )
    throw fail(502, "Referencia de ensayo incorrecta.");
  return target.pathname + target.search;
}

function paymentPage(amount, id) {
  const route = "/ensayo/pago/" + id;
  return `<!doctype html>
<html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Confirmar pedido de ensayo · DejaVu</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#eaf1ef;color:#193241;font:1rem/1.5 system-ui,sans-serif}
main{max-width:31rem;margin:clamp(1rem,9vh,6rem) auto;padding:clamp(1.3rem,5vw,3rem);background:white;border-top:6px solid #193241}
h1{font-size:clamp(1.65rem,6vw,2.4rem);line-height:1.15;margin:.3rem 0 1.3rem}small{font-weight:bold;letter-spacing:.1em}
strong{display:block;font-size:2rem;margin:.75rem 0 1.5rem}form+form{margin-top:.7rem}button{width:100%;border:1px solid #193241;background:white;color:#193241;padding:.8rem;font:bold 1rem system-ui;cursor:pointer}
form:first-of-type button{background:#193241;color:white}button:focus-visible{outline:3px solid #bd6c00;outline-offset:3px}
</style>
<main><small>DEJAVU · ENSAYO LOCAL</small><h1>Pago de ensayo</h1>
<p>Al confirmar simularás el pago y enviarás la comanda al panel del local. No se realizará ningún cargo.</p>
<p>Total del pedido<strong>${amount}</strong></p>
<form action="${route}/confirmar" method="post"><button>Confirmar pago de ensayo</button></form>
<form action="${route}/cancelar" method="post"><button>Cancelar y volver</button></form></main></html>`;
}

export async function startDemoProxy({ control, origin, provider, port }) {
  const front = new URL("http://127.0.0.1:" + port);
  const backend = new URL(origin);
  const fixture = new URL(provider);
  if (
    !control ||
    [backend, fixture].some(
      (u) => u.protocol !== "http:" || u.hostname !== "127.0.0.1" || u.href !== u.origin + "/",
    )
  )
    throw new Error("El ensayo requiere servicios locales en loopback.");
  const allowedOrigins = [backend, front];

  function localURL(req) {
    if (req.headers.host !== front.host || !req.url?.startsWith("/") || req.url.startsWith("//"))
      throw fail(403, "Origen no permitido.");
    const url = new URL(req.url, front);
    if (url.origin !== front.origin) throw fail(403, "Origen no permitido.");
    return url;
  }

  async function fixtureRequest(path, method = "GET") {
    const response = await fetch(new URL(path, fixture), {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { "x-fixture-token": control },
    });
    if (!response.ok)
      throw fail(
        response.status === 404 ? 404 : 502,
        "El simulador no pudo recuperar o confirmar el pedido.",
      );
    return response.json();
  }

  async function simulator(req, res, url) {
    const [, id, action] =
      /^\/ensayo\/pago\/(cs_test_[A-Za-z0-9_-]{1,160})(?:\/(confirmar|cancelar))?$/.exec(url.pathname) ||
      [];
    if (!id || url.search) throw fail(404, "Sesión de ensayo desconocida.");
    if (req.method !== (action ? "POST" : "GET")) throw fail(405, "Método no permitido.");
    if (action && req.headers.referer !== front.origin + "/ensayo/pago/" + id)
      throw fail(403, "Abre primero la página de ensayo.");
    if (action) await readLimited(req, 1024);
    const session = await fixtureRequest("/session/" + id);
    if (
      session.id !== id ||
      session.livemode !== false ||
      session.currency !== "eur" ||
      !Number.isSafeInteger(session.amount_total) ||
      session.amount_total < 0
    )
      throw fail(502, "Datos del pedido incorrectos.");
    const destination = resultPath(
      action === "cancelar" ? session.cancel_url : session.success_url,
      session.client_reference_id,
      action === "cancelar",
      allowedOrigins,
    );
    if (!action) {
      const amount = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(
        session.amount_total / 100,
      );
      return send(res, 200, paymentPage(amount, id), "text/html; charset=utf-8");
    }
    if (action === "confirmar") await fixtureRequest("/confirm/" + id, "POST");
    res.writeHead(303, { ...demoHeaders, location: destination });
    res.end();
  }

  function rewriteCheckout(data) {
    const hosted = new URL(data.url);
    const id = hosted.pathname.slice("/c/pay/".length);
    if (
      hosted.origin === "https://checkout.stripe.com" &&
      hosted.pathname === "/c/pay/" + id &&
      !hosted.search &&
      !hosted.hash &&
      !hosted.username &&
      !hosted.password &&
      sessionPattern.test(id)
    ) {
      return { ref: data.ref, url: front.origin + "/ensayo/pago/" + id };
    }
    // Retrying an already confirmed cart returns its public status instead of a hosted session.
    return { ref: data.ref, url: front.origin + resultPath(data.url, data.ref, false, allowedOrigins) };
  }

  async function forward(req, res, url) {
    const headers = filteredHeaders(req.headers);
    for (const key of Object.keys(headers)) {
      if (key === "forwarded" || key.startsWith("x-forwarded-") || key === "x-fixture-token")
        delete headers[key];
    }
    headers.host = backend.host;
    if (headers.origin === front.origin) headers.origin = backend.origin;
    const checkout = url.pathname === "/api/checkout" && req.method === "POST";
    if (checkout) headers["accept-encoding"] = "identity";
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readLimited(req, 65536);
    const upstream = await new Promise((resolve, reject) => {
      const call = http.request(
        {
          hostname: backend.hostname,
          port: backend.port,
          path: url.pathname + url.search,
          method: req.method,
          headers,
        },
        resolve,
      );
      call.on("error", reject);
      call.end(body);
    });
    const status = upstream.statusCode;
    if (checkout && status >= 200 && status < 300) {
      const data = JSON.parse((await readLimited(upstream, 32768)).toString("utf8"));
      if (!referencePattern.test(data.ref)) throw fail(502, "Referencia de pedido incorrecta.");
      return send(res, status, JSON.stringify(rewriteCheckout(data)), "application/json");
    }
    const responseHeaders = filteredHeaders(upstream.headers);
    if (responseHeaders.location) {
      const target = new URL(responseHeaders.location, backend);
      if (target.origin === backend.origin)
        responseHeaders.location = target.pathname + target.search + target.hash;
    }
    res.writeHead(status, responseHeaders);
    res.on("close", () => upstream.destroy());
    upstream.on("error", () => res.destroy());
    upstream.pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host === "localhost:" + front.port && ["GET", "HEAD"].includes(req.method)) {
        const target = new URL(req.url, front);
        if (target.origin !== front.origin) throw fail(403, "Origen no permitido.");
        res.writeHead(307, { ...demoHeaders, location: target.href });
        res.end();
        return;
      }
      const url = localURL(req);
      if (!["GET", "HEAD", "POST", "DELETE"].includes(req.method)) throw fail(405, "Método no permitido.");
      if (["POST", "DELETE"].includes(req.method) && req.headers.origin !== front.origin)
        throw fail(403, "Origen no permitido.");
      if (url.pathname.startsWith("/ensayo/")) await simulator(req, res, url);
      else await forward(req, res, url);
    } catch (error) {
      if (res.headersSent) res.destroy();
      else
        send(
          res,
          error.status ?? 502,
          error.status ? error.message : "El servicio de ensayo no está disponible.",
        );
    }
  });
  // Next's development client uses a WebSocket for hot reloading.
  server.on("upgrade", (req, socket, head) => {
    let url;
    try {
      url = localURL(req);
    } catch {
      socket.destroy();
      return;
    }
    if (
      !url.pathname.startsWith("/_next/") ||
      req.headers.origin !== front.origin ||
      req.method !== "GET" ||
      req.headers.upgrade?.toLowerCase() !== "websocket"
    ) {
      socket.destroy();
      return;
    }
    const peer = net.connect(Number(backend.port), backend.hostname);
    socket.on("error", () => peer.destroy());
    socket.on("close", () => peer.destroy());
    peer.on("error", () => socket.destroy());
    peer.on("close", () => socket.destroy());
    peer.on("connect", () => {
      let request =
        "GET " +
        url.pathname +
        url.search +
        " HTTP/1.1\r\nHost: " +
        backend.host +
        "\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: " +
        backend.origin +
        "\r\n";
      for (const [k, v] of Object.entries(req.headers))
        if (k.startsWith("sec-websocket-")) request += k + ": " + v + "\r\n";
      peer.write(request + "\r\n");
      if (head.length) peer.write(head);
      peer.pipe(socket);
      socket.pipe(peer);
    });
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(port, front.hostname, resolve),
  );
  front.port = String(server.address().port);
  return server;
}
