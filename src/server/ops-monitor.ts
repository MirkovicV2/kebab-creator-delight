import type { D1Database } from "@cloudflare/workers-types";
import type { Bindings } from "./env";
import { sessionMatches } from "./orders";
import { stripeTest, type SessionData } from "./stripe";

export interface OpsIssue {
  id: number;
  kind: "unattended" | "unrecorded_payment" | "refund_overdue";
  orderNumber: number;
  openedAt: number;
}
type MonitorError = "stripe_unconfigured" | "stripe_forbidden" | "stripe_unavailable";
export interface OpsStatus {
  lastRunAt: number | null;
  lastSuccessfulAt: number | null;
  error: MonitorError | "stripe_session_missing" | null;
  openCount: number;
  open: OpsIssue[];
}

const minute = 60_000;
const maxChecks = 8;
const requestOptions = { timeout: 4_000, maxNetworkRetries: 0 };
const inaccessiblePending = `EXISTS(SELECT 1 FROM ops_checkout_checks c JOIN orders o ON o.ref=c.order_ref
  WHERE c.inaccessible=1 AND o.payment='pending')`;
type Candidate = {
  ref: string;
  total_cents: number;
  session_id: string | null;
  created: number;
  page_after: string | null;
};
interface SessionReader {
  retrieve(id: string): Promise<SessionData>;
  list(created: { gte: number; lte: number }, after: string | null): Promise<{ data: SessionData[]; has_more: boolean }>;
}

function sessionReader(env: Bindings): SessionReader {
  const sessions = stripeTest(env).checkout.sessions;
  return {
    retrieve: (id) => sessions.retrieve(id, {}, requestOptions),
    list: (created, after) => sessions.list({
      created, status: "complete", limit: 50, ...(after ? { starting_after: after } : {}),
    }, requestOptions),
  };
}

async function checkLocalOrders(db: D1Database, now: number) {
  // The WHERE clause is evaluated in the write itself, even if an acceptance races this scan.
  await db.batch([
    // Historic rows sometimes lack a payment timestamp or cancellation history.
    // Start their grace period when first observed in this stage. Placing an order can precede payment by an hour.
    db.prepare(`INSERT OR IGNORE INTO ops_stage_observations(order_ref,stage,first_seen_at)
      SELECT o.ref,o.stage,? FROM orders o WHERE o.payment='paid' AND (
        (o.stage='waiting' AND o.paid_at IS NULL) OR
        (o.stage='cancelled' AND NOT EXISTS(SELECT 1 FROM order_history h WHERE h.order_ref=o.ref AND h.stage='cancelled')))
        AND NOT EXISTS(SELECT 1 FROM ops_stage_observations s WHERE s.order_ref=o.ref AND s.stage=o.stage)
      ORDER BY o.number LIMIT 100`).bind(now),
    db.prepare(`INSERT OR IGNORE INTO ops_incidents(order_ref, kind, opened_at)
      SELECT ref,'unattended',? FROM orders WHERE payment='paid' AND stage='waiting'
        AND COALESCE(paid_at,(SELECT first_seen_at FROM ops_stage_observations WHERE order_ref=orders.ref AND stage='waiting'))<=?
        AND NOT EXISTS (SELECT 1 FROM ops_incidents WHERE order_ref=orders.ref AND kind='unattended')
      ORDER BY paid_at,number LIMIT 100`).bind(now, now - 3 * minute),
    db.prepare(`INSERT OR IGNORE INTO ops_incidents(order_ref, kind, opened_at)
      SELECT ref,'refund_overdue',? FROM orders WHERE payment='paid' AND stage='cancelled'
        AND COALESCE((SELECT MAX(changed) FROM order_history WHERE order_ref=orders.ref AND stage='cancelled'),
          (SELECT first_seen_at FROM ops_stage_observations WHERE order_ref=orders.ref AND stage='cancelled'))<=?
        AND NOT EXISTS (SELECT 1 FROM ops_incidents WHERE order_ref=orders.ref AND kind='refund_overdue')
      ORDER BY number LIMIT 100`).bind(now, now - 15 * minute),
  ]);
}

async function inspect(reader: SessionReader, order: Candidate) {
  // Checkout can be created on retry until 28 minutes after the order is saved.
  // Search only this order's creation window; a full page advances durably on the next run.
  const created = Math.floor(order.created / 1000);
  const page = order.session_id
    ? { data: [await reader.retrieve(order.session_id)], has_more: false }
    : await reader.list({ gte: Math.max(0, created - 60), lte: created + 30 * 60 }, order.page_after);
  const valid = page.data.filter(s => (!order.session_id || s.id === order.session_id) && sessionMatches(order, s));
  const paid = valid.find(s => s.status === "complete" && s.payment_status === "paid" && !!s.payment_intent);
  const after = !paid && page.has_more ? page.data.at(-1)?.id : null;
  if (page.has_more && !paid && (!after || after === order.page_after)) throw new Error("Cursor sin avance");
  return { paid, after: after ?? null, expired: valid.some(s => s.status === "expired" && s.payment_status !== "paid") };
}

async function saveCheck(
  db: D1Database, order: Candidate, token: string, next: number, after: string | null, inaccessible: 0 | 1 | null,
) {
  await db.prepare(`INSERT INTO ops_checkout_checks(order_ref,next_check_at,page_after,inaccessible)
    SELECT ?,?,?,COALESCE(?,0) FROM ops_monitor_state WHERE id=1 AND lease_token=?
    ON CONFLICT(order_ref) DO UPDATE SET next_check_at=excluded.next_check_at,page_after=excluded.page_after,
      inaccessible=COALESCE(?,ops_checkout_checks.inaccessible)`)
    .bind(order.ref, next, after, inaccessible, token, inaccessible).run();
}

function httpStatus(error: unknown) {
  return typeof error === "object" && error !== null && "statusCode" in error ? error.statusCode : null;
}

async function checkPendingPayments(
  db: D1Database, reader: SessionReader, token: string, now: number, lastError: MonitorError | null,
): Promise<MonitorError | null> {
  // Oldest due check first. Abandoned carts and large account listings cannot hide later orders.
  const { results } = await db.prepare(`SELECT o.ref,o.total_cents,o.created,o.session_id,c.page_after
    FROM orders o LEFT JOIN ops_checkout_checks c ON c.order_ref=o.ref
    WHERE o.payment='pending' AND COALESCE(c.next_check_at,o.created+60000)<=?
      AND NOT EXISTS (SELECT 1 FROM ops_incidents i WHERE i.order_ref=o.ref AND i.kind='unrecorded_payment' AND i.resolved_at IS NULL)
    ORDER BY COALESCE(c.next_check_at,o.created+60000),o.number LIMIT ?`).bind(now, maxChecks).all<Candidate>();
  if (!results.length) return lastError === "stripe_unconfigured" ? null : lastError;
  let error: MonitorError | null = null;
  for (const order of results) {
    let result;
    try {
      result = await inspect(reader, order);
    } catch (failure) {
      const status = httpStatus(failure);
      if (status === 401 || status === 403) {
        error = "stripe_forbidden";
        break;
      }
      // Another sandbox may be configured. Keep the affected rows visible while checking other orders.
      // An invalid listing cursor (e.g. after changing sandbox) restarts this order's scan.
      const missing = status === 404 && !!order.session_id;
      await saveCheck(db, order, token, now + (missing ? 15 : 1) * minute,
        status === 400 || status === 404 ? null : order.page_after, missing ? 1 : null);
      if (status === 404 && order.session_id) continue;
      error = "stripe_unavailable";
      if (status === 429 || !status || typeof status === "number" && status >= 500) break;
      continue;
    }
    if (result.paid) {
      await db.prepare(`INSERT OR IGNORE INTO ops_incidents(order_ref,kind,opened_at)
        SELECT ref,'unrecorded_payment',? FROM orders WHERE ref=? AND payment IN ('pending','expired')
          AND (session_id IS NULL OR session_id=?) AND total_cents=? AND currency='eur'
          AND EXISTS(SELECT 1 FROM ops_monitor_state WHERE id=1 AND lease_token=?)`)
        .bind(now, order.ref, result.paid.id, result.paid.amount_total, token).run();
    }
    // Terminal expired sessions cannot receive a later payment. An unlinked old order is
    // revisited daily so a delayed provider event can still be noticed after a restart.
    const next = result.expired ? Number.MAX_SAFE_INTEGER
      : now + (result.after || now - order.created < 2 * 60 * minute ? 1 : 1440) * minute;
    await saveCheck(db, order, token, next, result.after, 0);
  }
  return error;
}

export async function runOpsMonitor(env: Bindings, options: { now?: number; reader?: SessionReader } = {}): Promise<void> {
  const db = env.DB, now = options.now ?? Date.now(), token = crypto.randomUUID();
  const lease = await db.prepare(`UPDATE ops_monitor_state SET lease_token=?,lease_until=?,last_run_at=?
    WHERE id=1 AND lease_until<=? RETURNING error`)
    .bind(token, now + 55_000, now, now).first<{error: MonitorError | null}>();
  if (!lease) return;
  try {
    await checkLocalOrders(db, now);
    let error: MonitorError | null = null;
    let reader: SessionReader | undefined;
    try {
      reader = options.reader ?? sessionReader(env);
    } catch {
      error = "stripe_unconfigured";
    }
    if (reader) error = await checkPendingPayments(db, reader, token, now, lease.error);
    await db.prepare(`UPDATE ops_monitor_state SET error=?,last_successful_at=CASE WHEN ? IS NULL AND NOT ${inaccessiblePending} THEN ? ELSE last_successful_at END
      WHERE id=1 AND lease_token=?`).bind(error, error, now, token).run();
  } finally {
    await db.prepare("UPDATE ops_monitor_state SET lease_token=NULL,lease_until=0 WHERE id=1 AND lease_token=?").bind(token).run();
  }
}

export async function readOpsStatus(db: D1Database): Promise<OpsStatus> {
  const [state, count, issues] = await db.batch([
    db.prepare(`SELECT last_run_at AS lastRunAt,last_successful_at AS lastSuccessfulAt,
      COALESCE(error,CASE WHEN ${inaccessiblePending} THEN 'stripe_session_missing' END) AS error FROM ops_monitor_state WHERE id=1`),
    db.prepare("SELECT COUNT(*) AS n FROM ops_incidents WHERE resolved_at IS NULL"),
    db.prepare(`SELECT i.id,i.kind,o.number AS orderNumber,i.opened_at AS openedAt FROM ops_incidents i JOIN orders o ON o.ref=i.order_ref
      WHERE i.resolved_at IS NULL ORDER BY i.opened_at,i.id LIMIT 100`),
  ]);
  return {
    ...(state.results[0] as Pick<OpsStatus, "lastRunAt" | "lastSuccessfulAt" | "error">),
    openCount: (count.results[0] as { n: number }).n,
    open: issues.results as unknown as OpsIssue[],
  };
}
