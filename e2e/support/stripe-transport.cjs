// Loaded only into the local rehearsal's Next and monitor processes.
const nativeFetch = globalThis.fetch;
globalThis.fetch = async function (input, init) {
  const url = new URL(typeof input === "string" ? input : input.url || input.toString());
  if (url.hostname !== "api.stripe.com") return nativeFetch(input, init);
  const request = new Request(input, { ...init, duplex: "half" });
  if (request.headers.get("authorization") !== "Bearer sk_test_localfixture") {
    throw new Error("The Stripe fixture accepts only its generated test configuration.");
  }
  return nativeFetch("http://127.0.0.1:4186" + url.pathname + url.search, {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
    body: request.method === "GET" ? undefined : await request.text(),
  });
};
