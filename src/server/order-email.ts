import { z } from "zod";
import type { Bindings } from "./env";
import {
  buildOrderEmail, EmailDeliveryError, orderEmailMode, sendOrderEmail,
  type OrderEmailMessage, type OrderEmailMode,
} from "./email-transport";

type Status = "pending" | "captured" | "sent" | "review" | "skipped";
type Outcome = Status | "absent";

interface Job {
  order_ref: string;
  order_number: number;
  recipient: string;
  mode: OrderEmailMode;
  sender: string | null;
  subject: string;
  text_body: string;
  html_body: string;
  tracking_url: string;
  first_send_at: number | null;
  attempts: number;
}

const address = z.email().max(254);
export function validOrderEmail(value: unknown) {
  const parsed = address.safeParse(typeof value === "string" ? value.trim() : value);
  return parsed.success ? parsed.data : null;
}

// Run immediately before the pending-to-paid transition in the same D1 batch.
export function enqueueOrderEmail(env: Bindings, ref: string, to: string) {
  let mode: OrderEmailMode | null = null;
  try {
    mode = orderEmailMode(env);
  } catch {
    // A bad mail setting must not prevent a verified payment reaching the kitchen.
  }
  return env.DB.prepare(
    `INSERT INTO order_email_outbox(order_ref,order_number,recipient,mode,status,created_at,last_error)
     SELECT ref,number,?,?,?,?,? FROM orders WHERE ref=? AND payment='pending' AND stage<>'cancelled'
     ON CONFLICT(order_ref) DO NOTHING`,
  ).bind(to, mode, mode ? "pending" : "review", Date.now(), mode ? null : "invalid_email_mode", ref);
}

// Leave a margin inside Resend's 24-hour idempotency window for requests of uncertain outcome.
const safeReplayMs = 23 * 60 * 60 * 1000;

export async function deliverOrderEmail(env: Bindings, ref: string): Promise<Outcome> {
  const db = env.DB;
  const now = Date.now();
  const token = crypto.randomUUID();
  const [, claimed] = await db.batch<Job>([
    db.prepare(
      `UPDATE order_email_outbox SET status='skipped',finished_at=?,lease_token=NULL,lease_until=0
       WHERE order_ref=? AND status='pending' AND lease_until<=?
       AND EXISTS (SELECT 1 FROM orders WHERE ref=? AND (payment<>'paid' OR stage='cancelled'))`,
    ).bind(now, ref, now, ref),
    db.prepare(
      `UPDATE order_email_outbox SET lease_token=?,lease_until=?,attempts=attempts+1
       WHERE order_ref=? AND status='pending' AND next_attempt_at<=? AND lease_until<=? RETURNING *`,
    ).bind(token, now + 90_000, ref, now, now),
  ]);
  const job = claimed.results[0];
  if (!job) {
    const status = await db.prepare("SELECT status FROM order_email_outbox WHERE order_ref=?")
      .bind(ref).first<Status>("status");
    return status ?? "absent";
  }
  if (job.mode === "resend" && job.first_send_at !== null && now - job.first_send_at >= safeReplayMs) {
    await db.prepare(
      "UPDATE order_email_outbox SET status='review',last_error='check_provider',lease_token=NULL,lease_until=0 WHERE order_ref=? AND lease_token=?",
    ).bind(ref, token).run();
    return "review";
  }

  try {
    let message: OrderEmailMessage;
    if (job.sender !== null) {
      message = {
        from: job.sender,
        to: job.recipient,
        subject: job.subject,
        text: job.text_body,
        html: job.html_body,
        trackingUrl: job.tracking_url,
      };
    } else {
      message = buildOrderEmail(env, { ref, number: job.order_number, email: job.recipient }, job.mode);
      // Persist the precise provider payload BEFORE I/O. Replays use identical bytes after a restart.
      const saved = await db.prepare(
        `UPDATE order_email_outbox SET sender=?,subject=?,text_body=?,html_body=?,tracking_url=?,
         first_send_at=? WHERE order_ref=? AND lease_token=?`,
      ).bind(message.from, message.subject, message.text, message.html, message.trackingUrl, now, ref, token).run();
      if (!saved.meta.changes) return "pending";
    }
    const sent = await sendOrderEmail(env, job.mode, message, "dejavu-order-confirmation-" + ref);
    await db.prepare(
      `UPDATE order_email_outbox SET status=?,provider_id=?,finished_at=?,last_error=NULL,lease_token=NULL,lease_until=0
       WHERE order_ref=? AND lease_token=?`,
    ).bind(sent.status, sent.providerId ?? null, Date.now(), ref, token).run();
    return sent.status;
  } catch (error) {
    const status = error instanceof EmailDeliveryError && !error.retryable ? "review" : "pending";
    const code = error instanceof EmailDeliveryError ? error.code : "delivery_unavailable";
    const delay = Math.min(60 * 60, 15 * 2 ** Math.min(job.attempts - 1, 8)) * 1000;
    await db.prepare(
      `UPDATE order_email_outbox SET status=?,last_error=?,next_attempt_at=?,lease_token=NULL,lease_until=0
       WHERE order_ref=? AND lease_token=?`,
    ).bind(status, code, Date.now() + delay, ref, token).run();
    return status;
  }
}

export async function retryOrderEmails(env: Bindings) {
  const now = Date.now();
  const due = await env.DB.prepare(
    `SELECT order_ref FROM order_email_outbox WHERE status='pending' AND next_attempt_at<=? AND lease_until<=?
     ORDER BY next_attempt_at,created_at LIMIT 10`,
  ).bind(now, now).all<{ order_ref: string }>();
  for (const { order_ref } of due.results) await deliverOrderEmail(env, order_ref);
  return { processed: due.results.length };
}
