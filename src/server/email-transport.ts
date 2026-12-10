import { z } from "zod";
import type { Bindings } from "./env";

export type OrderEmailMode = "preview" | "resend";
export interface OrderEmailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  trackingUrl: string;
}

export class EmailDeliveryError extends Error {
  constructor(public readonly code: string, public readonly retryable: boolean) {
    super(code);
    this.name = "EmailDeliveryError";
  }
}

export function orderEmailMode(env: Bindings): OrderEmailMode {
  const mode = env.ORDER_EMAIL_MODE ?? "preview";
  if (mode === "preview" || mode === "resend") return mode;
  throw new EmailDeliveryError("email_mode_invalid", false);
}

export function trackingOrigin(env: Bindings, mode: OrderEmailMode) {
  const configured = env.ORDER_TRACKING_ORIGIN || (mode === "preview" ? env.APP_ORIGIN : undefined);
  const url = configured && URL.canParse(configured) ? new URL(configured) : null;
  if (!url || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new EmailDeliveryError("tracking_origin_invalid", false);

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const loopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  if (mode === "preview" && loopback && (url.protocol === "http:" || url.protocol === "https:"))
    return url.origin;
  const domain = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(hostname);
  const internal = /\.(localhost|local|internal|lan|test|invalid|example|home\.arpa)$/.test(hostname);
  if (url.protocol !== "https:" || !domain || internal)
    throw new EmailDeliveryError("tracking_origin_invalid", false);
  return url.origin;
}

export function buildOrderEmail(
  env: Bindings,
  order: { ref: string; number: number; email: string },
  mode: OrderEmailMode,
): OrderEmailMessage {
  if (!z.uuid().safeParse(order.ref).success || !Number.isSafeInteger(order.number) || order.number < 1)
    throw new EmailDeliveryError("order_reference_invalid", false);
  const to = order.email.trim();
  if (!z.email().max(254).safeParse(to).success)
    throw new EmailDeliveryError("email_recipient_invalid", false);
  const sender = env.ORDER_EMAIL_FROM?.trim() || (mode === "preview" ? "pedidos@dejavu.invalid" : "");
  if (!z.email().max(254).safeParse(sender).success)
    throw new EmailDeliveryError("email_sender_invalid", false);
  const trackingUrl = `${trackingOrigin(env, mode)}/pedido/resultado/${order.ref}`;
  const subject = `Tu pedido n.º ${order.number} · DejaVu Kebab`;
  const introduction = "Guarda este correo para consultar el estado de tu pedido, desde la cocina hasta la entrega.";
  const text = `${subject}\n\n${introduction}\n\nSeguir mi pedido\n${trackingUrl}`;
  const html = `<!doctype html>
<html lang="es"><body style="margin:0;padding:24px;background:#f4f3ed;color:#17313e;font:16px/1.5 Arial,sans-serif">
<main style="max-width:480px;margin:auto;background:#fff;padding:24px;border-top:6px solid #17313e">
<p style="margin:0;font-weight:bold">DejaVu Kebab</p>
<h1 style="font-size:26px">Tu pedido n.º ${order.number}</h1>
<p>${introduction}</p>
<p style="margin:24px 0"><a href="${trackingUrl}" style="display:inline-block;background:#17313e;color:#fff;padding:12px 20px;font-weight:bold">Seguir mi pedido</a></p>
</main></body></html>`;
  return { from: `DejaVu Kebab <${sender}>`, to, subject, text, html, trackingUrl };
}

export async function sendOrderEmail(
  env: Bindings,
  mode: OrderEmailMode,
  message: OrderEmailMessage,
  key: string,
): Promise<{ status: "captured" | "sent"; providerId?: string }> {
  if (mode === "preview") return { status: "captured" };
  const apiKey = env.RESEND_API_KEY || "";
  if (orderEmailMode(env) !== "resend" || !/^re_[A-Za-z0-9_-]+$/.test(apiKey) || apiKey.includes("REEMPLAZAR"))
    throw new EmailDeliveryError("resend_configuration_invalid", false);
  if (!URL.canParse(message.trackingUrl) || new URL(message.trackingUrl).origin !== trackingOrigin(env, mode))
    throw new EmailDeliveryError("tracking_origin_invalid", false);

  const { from, to, subject, text, html } = message;
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // The provider may already have accepted the message. Retry the identical snapshot and key.
    throw new EmailDeliveryError("resend_connection_failed", true);
  }
  const body: { id?: string; name?: string } | null = await response.json().catch(() => null);
  if (!response.ok) {
    const retryable =
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500 ||
      (response.status === 409 && body?.name === "concurrent_idempotent_requests");
    throw new EmailDeliveryError("resend_http_" + response.status, retryable);
  }
  if (typeof body?.id !== "string" || !body.id) throw new EmailDeliveryError("resend_response_invalid", true);
  return { status: "sent", providerId: body.id };
}
