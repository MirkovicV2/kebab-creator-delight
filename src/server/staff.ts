import type { D1Database } from "@cloudflare/workers-types";
import { z } from "zod";
import { digest, Problem } from "./http";
import { nextStage, type Board, type Ticket } from "@/features/orders/types";
import { lineSnapshot, type LineRow } from "./orders";

export const cookieName = "dejavu_staff";
export const sessionSeconds = 12 * 60 * 60;
export async function staffSession(db: D1Database, token?: string) {
  if (!token || !/^[a-f0-9-]{36}$/.test(token)) return null;
  return db
    .prepare(
      `SELECT s.username FROM staff s JOIN staff_sessions t ON t.username=s.username
    WHERE t.token_hash=? AND t.expires>? AND s.role='staff'`,
    )
    .bind(await digest(token), Date.now())
    .first<{ username: string }>();
}
export async function login(db: D1Database, data: unknown, client: string) {
  const { username, password } = z
    .strictObject({ username: z.string().min(2).max(40), password: z.string().min(1).max(128) })
    .parse(data);
  const now = Date.now();
  const bucket = await digest(client + ":" + username);
  const counter = await db
    .prepare(
      `INSERT INTO login_attempts VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET
    failures=CASE WHEN expires<=? THEN 1 ELSE failures+1 END, expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
    RETURNING failures`,
    )
    .bind(bucket, now + 600000, now, now)
    .first<{ failures: number }>();
  if (counter && counter.failures > 10)
    throw new Problem(429, "Demasiados intentos. Prueba en diez minutos.");
  const user = await db
    .prepare("SELECT salt,verifier FROM staff WHERE username=? AND role='staff'")
    .bind(username)
    .first<{ salt: string; verifier: string }>();
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 100000,
      salt: encoder.encode(user?.salt ?? "0".repeat(32)),
    },
    key,
    256,
  );
  const received = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
  const expected = user?.verifier ?? "0".repeat(64);
  let difference = 0;
  for (let i = 0; i < 64; i++) difference |= received.charCodeAt(i) ^ expected.charCodeAt(i);
  if (!user || difference !== 0) throw new Problem(401, "Usuario o contraseña incorrectos.");
  const token = crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM login_attempts WHERE bucket=? OR expires<=?").bind(bucket, now),
    db.prepare("DELETE FROM staff_sessions WHERE expires<=?").bind(now),
    db
      .prepare("INSERT INTO staff_sessions VALUES(?,?,?)")
      .bind(await digest(token), username, now + sessionSeconds * 1000),
  ]);
  return token;
}

export async function board(db: D1Database): Promise<Board> {
  const selection = `SELECT number FROM orders WHERE payment IN ('paid','refunded') AND stage NOT IN ('delivered','cancelled')
    UNION SELECT number FROM (SELECT number FROM orders WHERE payment IN ('paid','refunded') AND stage IN ('delivered','cancelled') ORDER BY number DESC LIMIT 30)`;
  const [orders, lines, settings, products] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT number,created,paid_at AS paidAt,eta_at AS etaAt,name,phone,address,total_cents,fee_cents,intent AS paymentIntent,stage,payment FROM orders WHERE number IN (${selection}) ORDER BY number DESC`,
    ),
    db.prepare(
      `SELECT o.number,l.* FROM orders o JOIN order_lines l ON o.ref=l.order_ref WHERE o.number IN (${selection}) ORDER BY o.number DESC,l.sort`,
    ),
    db.prepare("SELECT paused FROM restaurant WHERE id=1"),
    db.prepare(
      "SELECT id,json_extract(document,'$.name') AS name,available FROM products ORDER BY name,id",
    ),
  ]);
  return {
    orders: orders.results.map(
      (r) =>
        ({
          ...r,
          lines: lines.results
            .filter((l) => l.number === r.number)
            .map((l) => lineSnapshot(l as unknown as LineRow)),
        }) as Ticket,
    ),
    paused: Boolean(settings.results[0].paused),
    products: products.results.map((p) => ({
      id: String(p.id),
      name: String(p.name),
      available: Boolean(p.available),
    })),
  };
}
const stages = ["waiting", "accepted", "preparing", "delivering", "delivered", "cancelled"] as const;
const action = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("pause"), paused: z.boolean() }),
  z.strictObject({
    type: z.literal("availability"),
    productId: z.string().max(100),
    available: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("stage"),
    number: z.number().int().positive(),
    from: z.enum(stages),
    to: z.enum(stages),
    etaMinutes: z.union([z.literal(30), z.literal(45), z.literal(60)]).optional(),
  }),
]);
export async function change(db: D1Database, raw: unknown, username: string) {
  const cmd = action.parse(raw);
  if (cmd.type === "pause") {
    await db.prepare("UPDATE restaurant SET paused=? WHERE id=1").bind(Number(cmd.paused)).run();
    return;
  }
  if (cmd.type === "availability") {
    const row = await db
      .prepare("UPDATE products SET available=? WHERE id=? RETURNING id")
      .bind(Number(cmd.available), cmd.productId)
      .first();
    if (!row) throw new Problem(404, "Producto desconocido.");
    return;
  }
  if (
    !(cmd.from in nextStage) ||
    (cmd.to !== "cancelled" && nextStage[cmd.from as keyof typeof nextStage] !== cmd.to)
  ) {
    throw new Problem(409, "Cambio de estado no permitido.");
  }
  const accepting = cmd.from === "waiting" && cmd.to === "accepted";
  if (!accepting && cmd.etaMinutes !== undefined) throw new Problem(400, "El plazo se elige al aceptar la comanda.");
  const now = Date.now();
  const eta = accepting ? now + (cmd.etaMinutes ?? 45) * 60000 : null;
  const [update] = await db.batch([
    db
      .prepare(
        `UPDATE orders SET stage=?, eta_at=COALESCE(?,eta_at) WHERE number=? AND stage=? AND (payment='paid' OR (payment='refunded' AND ?='cancelled'))`,
      )
      .bind(cmd.to, eta, cmd.number, cmd.from, cmd.to),
    db
      .prepare(
        `INSERT INTO order_history(order_ref,stage,actor,changed) SELECT ref,?,?,? FROM orders WHERE number=? AND changes()=1`,
      )
      .bind(cmd.to, username, now, cmd.number),
  ]);
  if (!update.meta.changes) throw new Problem(409, "El pedido ha cambiado. Actualiza la comanda.");
}
