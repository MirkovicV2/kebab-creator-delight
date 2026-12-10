import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "@/server/env";
import { buildOrderEmail, orderEmailMode, sendOrderEmail } from "@/server/email-transport";

const local = { APP_ORIGIN: "http://127.0.0.1:3035" } as Bindings;
const online: Bindings = {
  ...local,
  ORDER_EMAIL_MODE: "resend",
  ORDER_EMAIL_FROM: "pedidos@dejavu.es",
  ORDER_TRACKING_ORIGIN: "https://pedidos.dejavu.es",
  RESEND_API_KEY: "re_solo_fixture",
};
const order = { ref: "44444444-1111-4111-8111-444444444444", number: 8, email: "cliente@example.org" };
const key = "order-tracking/" + order.ref;

afterEach(() => vi.unstubAllGlobals());

describe("order tracking email", () => {
  it("captures the customer message locally by default, including both versions of the private link", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const mode = orderEmailMode(local);
    expect(mode).toBe("preview");
    const email = buildOrderEmail(local, order, mode);
    expect(email.subject).toContain("pedido n.º 8");
    expect(email.trackingUrl).toBe(local.APP_ORIGIN + "/pedido/resultado/" + order.ref);
    expect(email.text).toContain(email.trackingUrl);
    expect(email.html).toContain('href="' + email.trackingUrl + '"');
    expect(email.text + email.html).not.toContain(order.email);
    expect(await sendOrderEmail(local, mode, email, key)).toEqual({ status: "captured" });
    expect(fetch).not.toHaveBeenCalled();
    const demo = { ...local, ORDER_TRACKING_ORIGIN: "http://127.0.0.1:4195" };
    expect(buildOrderEmail(demo, order, mode).trackingUrl).toBe(demo.ORDER_TRACKING_ORIGIN + "/pedido/resultado/" + order.ref);
  });

  it.each([
    undefined, "http://pedidos.dejavu.es", "https://localhost:3000", "https://127.0.0.1",
    "https://[::1]", "https://192.168.10.1", "https://cocina.local", "https://pedidos.dejavu.es/private",
    "https://usuario@pedidos.dejavu.es",
  ])("rejects an unusable tracking origin for live delivery (%s)", (origin) => {
    expect(() => buildOrderEmail({ ...online, ORDER_TRACKING_ORIGIN: origin }, order, "resend")).toThrow("tracking_origin_invalid");
  });

  it("rejects an unknown mode, a missing preview origin and an invalid address", () => {
    expect(() => orderEmailMode({ ...local, ORDER_EMAIL_MODE: "smtp" })).toThrow("email_mode_invalid");
    expect(() => buildOrderEmail({} as Bindings, order, "preview")).toThrow("tracking_origin_invalid");
    expect(() => buildOrderEmail(local, { ...order, email: "dirección incorrecta" }, "preview")).toThrow("email_recipient_invalid");
    expect(() => buildOrderEmail(online, { ...order, ref: "../otra-pagina" }, "resend")).toThrow("order_reference_invalid");
  });

  it("sends a single recipient and the same payload and key on retry", async () => {
    const fetch = vi.fn(async () => Response.json({ id: "email-fixture" }));
    vi.stubGlobal("fetch", fetch);
    const email = buildOrderEmail(online, order, "resend");
    const { from, to, subject, text, html } = email;
    await expect(sendOrderEmail(online, "resend", email, key)).resolves.toEqual({ status: "sent", providerId: "email-fixture" });
    await sendOrderEmail(online, "resend", email, key);
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url, options] of vi.mocked(globalThis.fetch).mock.calls) {
      expect(url).toBe("https://api.resend.com/emails");
      expect(options?.headers).toMatchObject({ Authorization: "Bearer " + online.RESEND_API_KEY, "Idempotency-Key": key });
      expect(JSON.parse(String(options?.body))).toEqual({ from, to: [to], subject, text, html });
    }
  });

  it("keeps live sending disabled until explicitly enabled with a public origin and key", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const locallyRendered = buildOrderEmail(local, order, "preview");
    await expect(sendOrderEmail(online, "resend", locallyRendered, key)).rejects.toThrow("tracking_origin_invalid");
    const message = buildOrderEmail(online, order, "resend");
    await expect(sendOrderEmail({ ...online, ORDER_EMAIL_MODE: "preview" }, "resend", message, key)).rejects.toThrow("resend_configuration_invalid");
    await expect(sendOrderEmail({ ...online, RESEND_API_KEY: undefined }, "resend", message, key)).rejects.toThrow("resend_configuration_invalid");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [409, "concurrent_idempotent_requests", true],
    [409, "invalid_idempotent_request", false],
    [422, "validation_error", false],
    [429, "rate_limit_exceeded", true],
    [503, "service_unavailable", true],
  ] as const)("classifies provider error %s/%s without exposing its body", async (status, name, retryable) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ name, message: order.email }, { status })));
    const email = buildOrderEmail(online, order, "resend");
    await expect(sendOrderEmail(online, "resend", email, key)).rejects.toMatchObject({
      message: "resend_http_" + status, code: "resend_http_" + status, retryable,
    });
  });

  it("keeps an uncertain result retryable without exposing the recipient", async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new Error("Recipient " + order.email))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", fetch);
    const email = buildOrderEmail(online, order, "resend");
    await expect(sendOrderEmail(online, "resend", email, key)).rejects.toMatchObject({
      message: "resend_connection_failed", retryable: true,
    });
    await expect(sendOrderEmail(online, "resend", email, key)).rejects.toMatchObject({
      message: "resend_response_invalid", retryable: true,
    });
  });
});
