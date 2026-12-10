import { z } from "zod";
import type { Catalog } from "@/features/menu/data/catalog-types";
import { money, type LineSnapshot } from "@/features/orders/types";
import { Problem } from "./http";

const id = z.string().min(1).max(100);
const line = z.strictObject({
  productId: id,
  quantity: z.number().int().min(1).max(20),
  selections: z.record(id, z.array(id).max(12)),
});
export const checkoutInput = z.strictObject({
  attempt: z.uuid(),
  expectedTotalCents: z.number().int().min(0).max(1000000),
  items: z.array(line).min(1).max(35),
  customer: z.strictObject({
    name: z.string().trim().min(2).max(80),
    phone: z
      .string()
      .trim()
      .regex(/^(?:\+34)?[6789]\d{8}$/),
    postcode: z.string().regex(/^\d{5}$/),
    zoneId: id,
    street: z.string().trim().min(3).max(100),
    house: z
      .string()
      .trim()
      .regex(/^\d{1,4}[a-zA-Z]?$/),
    unit: z.string().trim().max(80),
    email: z.string().trim().pipe(z.email().max(254)).optional(),
  }),
});
export type CheckoutInput = z.infer<typeof checkoutInput>;
const madrid = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Madrid",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function isOpen(catalog: Pick<Catalog, "hours" | "paused">, now: Date) {
  if (catalog.paused) return false;
  const time = Object.fromEntries(madrid.formatToParts(now).map((part) => [part.type, part.value]));
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(time.weekday) + 1;
  const minute = Number(time.hour) * 60 + Number(time.minute);
  return !!catalog.hours
    .find((h) => h.weekday === day)
    ?.windows.some(([start, end]) => minute >= start && minute < end);
}
const normalize = (s: string) => s.normalize("NFC").toLocaleLowerCase("es").replace(/\s+/g, " ").trim();

export function quote(catalog: Catalog, input: CheckoutInput, now: Date) {
  if (!isOpen(catalog, now))
    throw new Problem(
      409,
      catalog.paused ? "El local ha pausado los pedidos." : "El reparto está cerrado en este horario.",
    );
  const customer = input.customer;
  const zone = catalog.zones.find((z) => z.id === customer.zoneId && z.postcode === customer.postcode);
  const street = zone?.streets.find((s) => normalize(s) === normalize(customer.street));
  if (!zone || !street) throw new Problem(422, "La dirección está fuera de la zona de reparto.");
  const lines: LineSnapshot[] = input.items.map(({ productId, quantity, selections }) => {
    const p = catalog.products.find((item) => item.id === productId);
    if (!p?.available)
      throw new Problem(409, p ? p.name + " está agotado." : "El producto ya no está en la carta.");
    if (Object.keys(selections).some((g) => !p.modifierGroups.some((group) => group.id === g)))
      throw new Problem(422, "Extra no disponible para este producto.");
    const extras = p.modifierGroups.flatMap((group) => {
      const ids = selections[group.id] ?? [];
      const min = group.minSelections ?? (group.required ? 1 : 0);
      const max = group.selectionType === "single" ? 1 : (group.maxSelections ?? group.options.length);
      if (ids.length < min || ids.length > max || new Set(ids).size !== ids.length)
        throw new Problem(422, "Revisa las opciones de " + group.name + ".");
      return ids.map((id) => {
        const option = group.options.find((o) => o.id === id);
        if (!option) throw new Problem(422, "Opción desconocida.");
        return { group: group.name, name: option.name, cents: option.priceCents ?? 0 };
      });
    });
    const baseCents = p.priceCents;
    return {
      productId,
      name: p.name,
      quantity,
      baseCents,
      extras,
      unitCents: baseCents + extras.reduce((s, e) => s + e.cents, 0),
    };
  });
  const subtotalCents = lines.reduce((s, l) => s + l.unitCents * l.quantity, 0);
  if (subtotalCents < zone.minimumCents)
    throw new Problem(422, "El pedido mínimo sin portes es " + money(zone.minimumCents) + ".");
  const totalCents = subtotalCents + zone.feeCents;
  if (totalCents !== input.expectedTotalCents)
    throw new Problem(409, "El importe ha cambiado. Actualiza la carta y revisa el total.");
  return {
    lines,
    subtotalCents,
    totalCents,
    feeCents: zone.feeCents,
    zone: zone.name,
    address: [street + " " + customer.house, customer.unit, zone.postcode + " Rivas-Vaciamadrid", zone.name]
      .filter(Boolean)
      .join(", "),
  };
}
