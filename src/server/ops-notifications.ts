import { z } from "zod";
import type { Bindings } from "./env";
import { EmailDeliveryError, sendOrderEmail, trackingOrigin, type OrderEmailMessage, type OrderEmailMode } from "./email-transport";
import { incidentLabels, incidentActions } from "@/features/orders/incident-labels";

type Candidate = {
  id: number;
  kind: keyof typeof incidentLabels;
  ref: string;
  number: number;
};

export function staffAlertChannel(env: Bindings): OrderEmailMode | "unconfigured" {
  if ((env.OPS_ALERT_MODE ?? "preview") === "preview") return "preview";
  if (env.OPS_ALERT_MODE !== "resend" || !z.email().safeParse(env.OPS_ALERT_EMAIL).success ||
      !z.email().safeParse(env.ORDER_EMAIL_FROM).success || !/^re_[\w-]+$/.test(env.RESEND_API_KEY || "") ||
      env.RESEND_API_KEY?.includes("REEMPLAZAR")) return "unconfigured";
  try { trackingOrigin(env, "resend"); } catch { return "unconfigured"; }
  return "resend";
}

function buildAlert(env: Bindings, mode: OrderEmailMode, issue: Candidate): OrderEmailMessage {
  const subject = `Pedido #${issue.number} · ${incidentLabels[issue.kind]}`;
  const trackingUrl = trackingOrigin(env, mode) + "/gestion/incidencias";
  const instruction = incidentActions[issue.kind];
  return {
    subject, trackingUrl,
    from: `DejaVu Kebab <${mode === "preview" ? "avisos@dejavu.invalid" : env.ORDER_EMAIL_FROM}>`,
    to: mode === "preview" ? "responsable@dejavu.invalid" : env.OPS_ALERT_EMAIL!,
    text: `${subject}\n\n${instruction}\n\nPanel del local\n${trackingUrl}`,
    html: `<h1>${subject}</h1><p>${instruction}</p><p><a href="${trackingUrl}">Abrir el panel del local</a></p>`,
  };
}

export async function notifyOpenIncidents(env: Bindings) {
  const mode = staffAlertChannel(env);
  if (mode === "unconfigured") return;
  const db = env.DB;
  const candidates = await db.prepare(`
    SELECT i.id,i.kind,o.ref,o.number FROM ops_incidents i JOIN orders o ON o.ref=i.order_ref
    LEFT JOIN ops_notifications n ON n.incident_id=i.id AND n.mode=?
    WHERE i.resolved_at IS NULL AND (n.status IS NULL OR (n.status='pending' AND n.retry_at<=?))
    ORDER BY i.opened_at,i.id LIMIT 4`).bind(mode, Date.now()).all<Candidate>();
  for (const issue of candidates.results) {
    const now = Date.now(), lease = crypto.randomUUID();
    // Freeze sender, destination and payload before the first provider call.
    await db.prepare(`INSERT INTO ops_notifications(incident_id,mode,status,message)
      VALUES(?,?,'pending',?) ON CONFLICT DO NOTHING`)
      .bind(issue.id, mode, JSON.stringify(buildAlert(env, mode, issue))).run();
    const item = await db.prepare(`UPDATE ops_notifications
      SET lease=?, retry_at=?, attempts=attempts+1, first_attempt=COALESCE(first_attempt,?)
      WHERE incident_id=? AND mode=? AND status='pending' AND retry_at<=?
        AND EXISTS(SELECT 1 FROM ops_incidents WHERE id=? AND resolved_at IS NULL)
      RETURNING message,first_attempt,attempts`)
      .bind(lease, now + 60000, now, issue.id, mode, now, issue.id)
      .first<{ message: string; first_attempt: number; attempts: number }>();
    if (!item) continue;
    let status = "review";
    // Resend guarantees idempotency for 24 hours. An ambiguous older send needs review.
    if (now - item.first_attempt < 23 * 3600000) {
      try {
        const result = await sendOrderEmail({ ...env, ORDER_EMAIL_MODE: mode }, mode, JSON.parse(item.message),
          `ops-${issue.ref}-${issue.kind}`);
        status = result.status;
      } catch (error) {
        if (error instanceof EmailDeliveryError && error.retryable) status = "pending";
      }
    }
    await db.prepare(`UPDATE ops_notifications SET status=?,retry_at=?,lease=NULL
      WHERE incident_id=? AND mode=? AND lease=?`)
      .bind(status, now + Math.min(60, 2 ** Math.min(item.attempts, 6)) * 60000, issue.id, mode, lease).run();
  }
}
