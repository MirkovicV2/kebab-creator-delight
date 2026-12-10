import type { D1Database } from "@cloudflare/workers-types";
import {
  menuImageMap,
  type MenuModifierGroup,
  type MenuOption,
  type MenuProductDocument,
} from "@/features/menu/data";
import type { Catalog, Hours, Zone } from "@/features/menu/data/catalog-types";
import { deliveryHours, type DeliveryRules } from "@/features/orders/delivery";

type Row = Record<string, string | number>;
function document<T>(row: Row): T {
  return JSON.parse(String(row.document)) as T;
}

export async function readCatalog(db: D1Database): Promise<Catalog> {
  const queries = [
    "SELECT document FROM categories ORDER BY sort",
    "SELECT p.document,p.id,p.category_id,p.price_cents,p.available FROM products p JOIN categories c ON c.id=p.category_id ORDER BY c.sort,p.sort",
    "SELECT id,document FROM modifier_groups",
    "SELECT group_id,document,price_cents FROM options ORDER BY group_id,sort",
    "SELECT product_id,group_id FROM product_groups ORDER BY product_id,sort",
    "SELECT document FROM allergens ORDER BY sort",
    "SELECT document,paused FROM restaurant WHERE id=1",
    "SELECT weekday,label,display,windows FROM opening_hours ORDER BY weekday",
    "SELECT * FROM zones ORDER BY id",
    "SELECT revision FROM catalog_revision WHERE id=1",
    "SELECT version,rules,confirmed_at FROM delivery_rules WHERE id=1",
  ];
  const [categories, products, groups, options, links, allergens, info, hours, zones, revision, policy] = (
    await db.batch<Row>(queries.map((q) => db.prepare(q)))
  ).map((r) => r.results);
  if (!info.length) throw new Error("Falta inicializar D1 local con db:migrate y db:seed");
  const groupMap = new Map(
    groups.map((row) => {
      const group = document<MenuModifierGroup>(row);
      group.options = options
        .filter((o) => o.group_id === group.id)
        .map((o) => ({
          ...document<MenuOption>(o),
          priceCents: Number(o.price_cents),
          price: Number(o.price_cents) / 100,
        }));
      return [group.id, group];
    }),
  );
  const schedule = hours.map(
    (h): Hours => ({
      weekday: Number(h.weekday),
      day: String(h.label),
      time: String(h.display),
      windows: JSON.parse(String(h.windows)),
    }),
  );
  const savedRules: DeliveryRules | null = policy[0].rules ? JSON.parse(String(policy[0].rules)) : null;
  const days =
    savedRules?.days ??
    schedule.map(({ weekday, windows }) => ({
      weekday,
      windows: windows.map(([start, end]) => ({ start, cutoff: end, end })),
    }));
  const deliveryZones =
    savedRules?.zones ??
    zones.map(
      (z): Zone => ({
        id: String(z.id),
        name: String(z.name),
        postcode: String(z.postcode),
        streets: JSON.parse(String(z.streets)),
        minimumCents: Number(z.minimum_cents),
        feeCents: Number(z.fee_cents),
      }),
    );
  return {
    revision: Number(revision[0].revision),
    delivery: {
      version: Number(policy[0].version),
      confirmedAt: policy[0].confirmed_at == null ? null : Number(policy[0].confirmed_at),
      days,
    },
    paused: Boolean(info[0].paused),
    info: {
      ...document<Catalog["info"]>(info[0]),
      openingHours: schedule.map(({ day, time }) => ({ day, time })),
      serviceAreas: deliveryZones.map((z) => z.name),
    },
    hours: days.map(deliveryHours),
    zones: deliveryZones,
    categories: categories.map((r) => document(r)),
    allergens: allergens.map((r) => document(r)),
    products: products.map((r) => {
      const { imageKey, ...p } = document<MenuProductDocument>(r);
      return {
        ...p,
        price: Number(r.price_cents) / 100,
        priceCents: Number(r.price_cents),
        available: Boolean(r.available),
        image: imageKey ? menuImageMap[imageKey] : null,
        categoryId: String(r.category_id),
        longDescription: p.longDescription ?? p.description,
        tags: p.tags ?? [],
        allergens: p.allergens ?? [],
        modifierGroups: links
          .filter((l) => l.product_id === p.id)
          .map((l) => groupMap.get(String(l.group_id))!),
      };
    }),
  };
}
