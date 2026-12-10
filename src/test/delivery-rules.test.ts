import { describe, expect, it } from "vitest";
import { readCatalog } from "@/server/catalog";
import { parseDeliveryUpdate, readDeliverySettings, writeDeliverySettings } from "@/server/delivery-rules";
import { isOpen, quote, type CheckoutInput } from "@/server/quote";
import { startCheckout } from "@/server/orders";
import { deliveryHours } from "@/features/orders/delivery";
import { provisionTestDB } from "../../scripts/test-database.mjs";
import { db } from "./catalog-fixture";

const zone = {
  id: "norte",
  name: "Zona norte",
  postcode: "28523",
  streets: ["Calle del Ensayo"],
  minimumCents: 950,
  feeCents: 235,
};
const days = Array.from({ length: 7 }, (_, i) => ({
  weekday: i + 1,
  windows:
    i === 3
      ? [
          { start: 720, cutoff: 860, end: 900 },
          { start: 1080, cutoff: 1290, end: 1320 },
        ]
      : [],
}));
const update = { version: 0, zones: [zone], days, confirm: true };

describe("delivery admission and coverage", () => {
  it("uses the cutoff of each Madrid shift across daylight-saving changes", () => {
    const catalog = { paused: false, hours: days.map(deliveryHours) };
    for (const [timestamp, open] of [
      ["2026-07-02T09:59:00Z", false],
      ["2026-07-02T10:00:00Z", true],
      ["2026-07-02T12:19:59Z", true],
      ["2026-07-02T12:20:00Z", false],
      ["2026-12-10T16:59:00Z", false],
      ["2026-12-10T17:00:00Z", true],
      ["2026-12-10T20:30:00Z", false],
      ["2026-12-11T12:00:00Z", false],
    ] as const) {
      expect(isOpen(catalog, new Date(timestamp)), timestamp).toBe(open);
    }
    expect(isOpen({ ...catalog, paused: true }, new Date("2026-07-02T10:00:00Z"))).toBe(false);
  });
  it("rejects ambiguous streets, duplicate weekdays, invalid cents and overlapping shifts", () => {
    const invalid = (change: object) =>
      expect(() => parseDeliveryUpdate({ ...update, ...change })).toThrow();
    invalid({ zones: [zone, { ...zone, id: "norte2", streets: [" CALLE   DEL ENSAYO "] }] });
    invalid({ zones: [{ ...zone, feeCents: 2.5 }] });
    invalid({ days: days.map((d) => ({ ...d, weekday: 1 })) });
    invalid({ days: days.map((d) => ({ ...d, windows: [{ start: 100, cutoff: 90, end: 120 }] })) });
    invalid({
      days: days.map((d) => ({
        ...d,
        windows: [
          { start: 100, cutoff: 110, end: 120 },
          { start: 115, cutoff: 125, end: 130 },
        ],
      })),
    });
    invalid({ zones: [{ ...zone, streets: ["Calle de Prueba Covibar"] }] });
  });
  it("applies one atomic confirmation, rejects stale edits and preserves it when reseeding or rehearsing", async () => {
    const before = await readCatalog(db);
    expect(before.delivery.confirmedAt).toBeNull();
    const attempts = await Promise.allSettled([
      writeDeliverySettings(db, update, "titular"),
      writeDeliverySettings(db, update, "titular"),
    ]);
    expect(attempts.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const applied = await readCatalog(db);
    expect(applied.revision).toBe(before.revision + 1);
    expect(applied.delivery.confirmedAt).toEqual(expect.any(Number));
    expect(applied.info.openingHours).toEqual(before.info.openingHours);
    expect(await db.prepare("SELECT updated_by FROM delivery_rules WHERE id=1").first("updated_by")).toBe(
      "titular",
    );
    const payload: CheckoutInput = {
      attempt: crypto.randomUUID(),
      expectedTotalCents: 1635,
      items: [
        {
          productId: "turkish-specialties-kebab",
          quantity: 2,
          selections: { "kebab-protein": ["kebab-pollo"] },
        },
      ],
      customer: {
        name: "Test",
        phone: "600000001",
        zoneId: zone.id,
        street: zone.streets[0],
        house: "2",
        postcode: zone.postcode,
        unit: "",
      },
    };
    const now = new Date("2026-12-10T18:00:00Z");
    expect(quote(applied, payload, now)).toMatchObject({
      subtotalCents: 1400,
      feeCents: 235,
      totalCents: 1635,
    });
    expect(() => quote(applied, { ...payload, expectedTotalCents: 1650 }, now)).toThrow(/importe/);
    expect(() =>
      quote(applied, { ...payload, customer: { ...payload.customer, postcode: "28521" } }, now),
    ).toThrow(/zona/);
    expect(() =>
      quote(applied, { ...payload, items: [{ ...payload.items[0], quantity: 1 }] }, now),
    ).toThrow(/mínimo/);
    expect(() => quote(applied, payload, new Date("2026-12-10T20:30:00Z"))).toThrow(/cerrado/);
    await expect(
      writeDeliverySettings(db, { ...update, version: 1, confirm: false }, "tablet"),
    ).rejects.toThrow(/confirmar/);
    await provisionTestDB(db);
    await db.prepare("UPDATE opening_hours SET windows='[[0,1440]]'").run();
    await db.prepare("UPDATE zones SET fee_cents=0").run();
    expect(await readDeliverySettings(db)).toEqual({
      version: 1,
      confirmedAt: applied.delivery.confirmedAt,
      zones: [zone],
      days,
    });
    const savedOrder = await startCheckout(
      db,
      payload,
      () => ({
        configuration: () => ({ mode: "hosted" }),
        async create(ref) {
          return {
            id: "cs_test_delivery",
            livemode: false,
            mode: "payment",
            client_reference_id: ref,
            metadata: { order_ref: ref },
            currency: "eur",
            amount_total: 1635,
            payment_status: "unpaid",
            status: "open",
            payment_intent: null,
            url: "https://checkout.stripe.com/test-delivery",
          };
        },
        async retrieve() {
          throw new Error("Unexpected retry");
        },
        async refundedCents() {
          return 0;
        },
      }),
      "http://localhost:3000",
      now,
    );
    await writeDeliverySettings(
      db,
      {
        ...update,
        version: 1,
        zones: [{ ...zone, feeCents: 400, name: "Nueva zona" }],
      },
      "titular",
    );
    const snapshot = await db
      .prepare("SELECT zone_name,fee_cents,total_cents FROM orders WHERE ref=?")
      .bind(savedOrder.ref)
      .first();
    expect(snapshot).toEqual({ zone_name: "Zona norte", fee_cents: 235, total_cents: 1635 });
  });
});
