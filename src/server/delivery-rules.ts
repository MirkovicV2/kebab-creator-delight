import { z } from "zod";
import type { D1Database } from "@cloudflare/workers-types";
import { dayNames, normalizeStreet, type DeliverySettings } from "@/features/orders/delivery";
import { readCatalog } from "./catalog";
import { Problem } from "./http";

const cents = z.int().min(0).max(100000);
const minute = z.int().min(0).max(1440);
const slot = z.strictObject({ start: minute, end: minute, cutoff: minute });
const zone = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  name: z.string().trim().min(2).max(80),
  postcode: z.string().regex(/^\d{5}$/),
  streets: z.array(z.string().trim().min(3).max(100)).min(1).max(500),
  minimumCents: cents,
  feeCents: cents,
});
const schema = z.strictObject({
  version: z.int().min(0),
  confirm: z.boolean(),
  zones: z.array(zone).min(1).max(50),
  days: z
    .array(z.strictObject({ weekday: z.int().min(1).max(7), windows: z.array(slot).max(8) }))
    .length(7),
});
export function parseDeliveryUpdate(raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new Problem(
      422,
      "Revisa las siete jornadas, los códigos postales, las calles y los importes de cada zona.",
    );
  const values = parsed.data;
  const zoneIds = new Set<string>(),
    addresses = new Set<string>();
  for (const zone of values.zones) {
    if (zoneIds.has(zone.id)) throw new Problem(422, "Hay identificadores de zona repetidos.");
    zoneIds.add(zone.id);
    for (const street of zone.streets) {
      const key = zone.postcode + "/" + normalizeStreet(street);
      if (addresses.has(key))
        throw new Problem(
          422,
          "La calle " + street + " se repite en el código postal " + zone.postcode + ".",
        );
      if (values.confirm && normalizeStreet(street).startsWith("calle de prueba "))
        throw new Problem(422, "Sustituye las calles ficticias de ensayo antes de confirmar la cobertura.");
      addresses.add(key);
    }
  }
  values.days.sort((a, b) => a.weekday - b.weekday);
  for (const [index, day] of values.days.entries()) {
    if (day.weekday !== index + 1) throw new Problem(422, "Indica cada día de la semana una sola vez.");
    day.windows.sort((a, b) => a.start - b.start);
    let previousEnd = 0;
    for (const window of day.windows) {
      if (window.start < previousEnd || window.cutoff <= window.start || window.end < window.cutoff)
        throw new Problem(
          422,
          dayNames[index] + " tiene horarios solapados o un cierre de admisión fuera del tramo.",
        );
      previousEnd = window.end;
    }
  }
  return values;
}
export async function readDeliverySettings(db: D1Database): Promise<DeliverySettings> {
  const { zones, delivery } = await readCatalog(db);
  return { ...delivery, zones };
}
export async function writeDeliverySettings(
  db: D1Database,
  raw: unknown,
  username: string,
): Promise<DeliverySettings> {
  const { confirm, version, days, zones } = parseDeliveryUpdate(raw);
  const confirmedAt = confirm ? Date.now() : null;
  const row = await db
    .prepare(
      `UPDATE delivery_rules SET version=version+1,rules=?,confirmed_at=?,updated_by=?
     WHERE id=1 AND version=? AND (confirmed_at IS NULL OR ?=1) RETURNING version`,
    )
    .bind(JSON.stringify({ days, zones }), confirmedAt, username, version, Number(confirm))
    .first<{ version: number }>();
  if (!row) {
    const active = await db
      .prepare("SELECT version FROM delivery_rules WHERE id=1")
      .first<{ version: number }>();
    throw new Problem(
      409,
      active?.version === version
        ? "El titular debe confirmar cualquier cambio en las reglas ya confirmadas."
        : "Otra tablet ha guardado cambios. Recarga las reglas antes de volver a guardar.",
    );
  }
  return { version: row.version, days, zones, confirmedAt };
}
