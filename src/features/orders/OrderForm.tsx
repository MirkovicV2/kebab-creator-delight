"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Navbar from "@/features/layout/components/Navbar";
import Footer from "@/features/layout/components/Footer";
import { useCatalog } from "@/features/menu/CatalogContext";
import { getDefaultSelections } from "@/features/menu/lib/menu";
import type { MenuProduct } from "@/features/menu/data";
import { api, message } from "./client";
import EmbeddedPayment, { type EmbeddedSession } from "./EmbeddedPayment";
import { attemptKey, cartKey, storedAttempt, type CartAttempt } from "./cart-storage";
import { rememberOrder } from "./tracking-storage";
import { money, type CartLine, type Customer, type Selection } from "./types";
import { isOpen, normalizeStreet } from "./delivery";

function extras(product: MenuProduct, selections: Selection) {
  return product.modifierGroups.flatMap((g) => g.options.filter((o) => selections[g.id]?.includes(o.id)));
}
function unitPrice(product: MenuProduct, selections: Selection) {
  return product.priceCents + extras(product, selections).reduce((sum, o) => sum + (o.priceCents ?? 0), 0);
}
function storedCart(): CartLine[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(cartKey) || "[]");
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (l) =>
          l &&
          typeof l.productId === "string" &&
          Number.isInteger(l.quantity) &&
          l.quantity >= 1 &&
          l.quantity <= 20 &&
          l.selections &&
          typeof l.selections === "object" &&
          Object.values(l.selections).every(
            (v) => Array.isArray(v) && v.every((id) => typeof id === "string"),
          ),
      )
      .slice(0, 35);
  } catch {
    return [];
  }
}
function Configurator({ product, onAdd }: { product: MenuProduct; onAdd: (line: CartLine) => void }) {
  const [selections, setSelections] = useState<Selection>(() => getDefaultSelections(product));
  const [quantity, setQuantity] = useState(1);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        {product.image && (
          <img className="h-20 w-20 object-cover" src={product.image} alt="" width={80} height={80} />
        )}
        <div>
          <h3>{product.name}</h3>
          <p>{product.description}</p>
        </div>
      </div>
      {product.modifierGroups.map((group) => (
        <fieldset key={group.id} className="option-set">
          <legend>
            {group.name}
            {group.required ? " · obligatorio" : ""}
          </legend>
          {group.options.map((option) => {
            const chosen = selections[group.id] || [],
              checked = chosen.includes(option.id);
            const max =
              group.selectionType === "single" ? 1 : (group.maxSelections ?? group.options.length);
            return (
              <label className="choice" key={option.id}>
                <input
                  type={group.selectionType === "single" ? "radio" : "checkbox"}
                  name={group.id}
                  checked={checked}
                  disabled={group.selectionType !== "single" && !checked && chosen.length >= max}
                  onChange={() =>
                    setSelections({
                      ...selections,
                      [group.id]:
                        group.selectionType === "single"
                          ? [option.id]
                          : checked
                            ? chosen.filter((id) => id !== option.id)
                            : [...chosen, option.id],
                    })
                  }
                />
                <span>{option.name}</span>
                {!!option.priceCents && (
                  <small>
                    {option.priceCents > 0 ? "+" : ""}
                    {money(option.priceCents)}
                  </small>
                )}
              </label>
            );
          })}
        </fieldset>
      ))}
      <div className="flex flex-wrap items-end gap-3">
        <label className="quantity">
          Unidades
          <input
            type="number"
            min={1}
            max={20}
            value={quantity}
            onChange={(e) => setQuantity(Number(e.target.value))}
          />
        </label>
        <button
          className="solid-action"
          type="button"
          disabled={!product.available || !Number.isInteger(quantity) || quantity < 1 || quantity > 20}
          onClick={() => onAdd({ productId: product.id, quantity, selections })}
        >
          {product.available ? "Añadir · " + money(unitPrice(product, selections) * quantity) : "Agotado"}
        </button>
      </div>
    </div>
  );
}
export default function OrderForm({
  requested,
  localSimulation,
  emailPreview,
}: {
  requested: string;
  localSimulation: boolean;
  emailPreview: boolean;
}) {
  const catalog = useCatalog();
  const first =
    catalog.products.find((p) => p.id === requested) ??
    catalog.products.find((p) => p.categoryId === "turkish-specialties") ??
    catalog.products[0];
  const [category, setCategory] = useState(first.categoryId),
    [selected, setSelected] = useState(first.id);
  const product = catalog.products.find((p) => p.id === selected) ?? first;
  const [cart, setCart] = useState<CartLine[]>([]),
    [ready, setReady] = useState(false);
  const [note, setNote] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const activeAttempt = useRef<CartAttempt | null>(null);
  const [checkout, setCheckout] = useState<EmbeddedSession | null>(null);
  const [customer, setCustomer] = useState<Customer>({
    name: "",
    phone: "",
    email: "",
    postcode: "",
    street: "",
    house: "",
    unit: "",
    zoneId: catalog.zones[0]?.id ?? "",
  });
  const zone = catalog.zones.find((z) => z.id === customer.zoneId);
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    const refresh = () => setOpen(isOpen(catalog, new Date()));
    refresh();
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [catalog]);
  useEffect(() => {
    setCart(storedCart());
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(cartKey, JSON.stringify(cart));
    } catch {
      // The cart remains usable in memory if this browser disables storage.
    }
  }, [cart, ready]);
  function saveAttempt(attempt: CartAttempt | null) {
    try {
      if (attempt) sessionStorage.setItem(attemptKey, JSON.stringify(attempt));
      else sessionStorage.removeItem(attemptKey);
      activeAttempt.current = null;
    } catch {
      activeAttempt.current = attempt;
    }
  }
  const lines = cart.map((l) => ({ ...l, product: catalog.products.find((p) => p.id === l.productId) }));
  const subtotal = lines.reduce(
    (s, l) => s + (l.product ? unitPrice(l.product, l.selections) * l.quantity : 0),
    0,
  );
  const total = subtotal + (zone?.feeCents ?? 0);
  const field = (key: keyof Customer, value: string) => setCustomer((prev) => ({ ...prev, [key]: value }));
  function add(line: CartLine) {
    const existing = cart.findIndex(
      (l) =>
        l.productId === line.productId && JSON.stringify(l.selections) === JSON.stringify(line.selections),
    );
    if (
      (existing < 0 && cart.length >= 35) ||
      (existing >= 0 && cart[existing].quantity + line.quantity > 20)
    ) {
      setNote("Límite de 20 unidades por línea y 35 líneas por pedido.");
      return;
    }
    setCart(
      existing < 0
        ? [...cart, line]
        : cart.map((l, i) => (i === existing ? { ...l, quantity: l.quantity + line.quantity } : l)),
    );
    setNote(product.name + " añadido al carrito.");
  }
  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (submitting.current) return;
    if (!isOpen(catalog, new Date())) {
      setOpen(false);
      setError("El reparto está cerrado en este horario.");
      return;
    }
    if (
      !zone || customer.postcode !== zone.postcode ||
      !zone.streets.some((s) => normalizeStreet(s) === normalizeStreet(customer.street))
    ) {
      setError("La dirección está fuera de la zona de reparto.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const body = { items: cart, customer, expectedTotalCents: total };
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(body)));
      const fingerprint = Array.from(new Uint8Array(digest)).join(".");
      const last = activeAttempt.current ?? storedAttempt();
      const attempt = last?.fingerprint === fingerprint ? last.attempt : crypto.randomUUID();
      saveAttempt({ fingerprint, attempt });
      const result = await api<EmbeddedSession | { ref: string; url: string }>("/api/checkout", "POST", {
        ...body,
        attempt,
      });
      rememberOrder(result.ref);
      saveAttempt({ fingerprint, attempt, ref: result.ref, cart: JSON.stringify(cart) });
      if ("url" in result) {
        window.location.assign(result.url);
      } else {
        setCheckout(result);
        submitting.current = false;
        setBusy(false);
      }
    } catch (e) {
      if ((e as { status?: number }).status === 410) saveAttempt(null);
      setError(message(e));
      setBusy(false);
      submitting.current = false;
    }
  }
  if (checkout)
    return (
      <>
        <Navbar />
        <EmbeddedPayment session={checkout} total={total} onBack={() => setCheckout(null)}>
          <ul>
            {lines.map(
              ({ product, quantity, selections }, i) =>
                product && (
                  <li className="cart-line" key={i}>
                    <div className="split">
                      <strong>
                        {quantity} × {product.name}
                      </strong>
                      <span>{money(unitPrice(product, selections) * quantity)}</span>
                    </div>
                    <small>
                      {extras(product, selections)
                        .map((extra) => extra.name)
                        .join(" · ")}
                    </small>
                  </li>
                ),
            )}
          </ul>
          <p className="split">
            <span>Reparto</span>
            <span>{money(zone?.feeCents ?? 0)}</span>
          </p>
          <p>
            <strong>Dirección de entrega</strong>
            <br />
            {customer.street} {customer.house}, {customer.postcode}
            {customer.unit && " · " + customer.unit}
          </p>
        </EmbeddedPayment>
        <Footer />
      </>
    );
  return (
    <>
      <Navbar />
      <main className="service-shell">
        <header className="service-title">
          <p className="editorial-kicker">DejaVu · Reparto</p>
          <h1>Pedido a domicilio</h1>
          <p>
            {localSimulation ? "El pago se simula en este equipo." : "Pago de prueba con tarjeta."}{" "}
            {catalog.delivery.confirmedAt === null && "Las condiciones de reparto son provisionales y están pendientes de confirmación por el local."}
          </p>
          <Link href="/carta" className="underline">
            Ver la carta y los alérgenos
          </Link>
        </header>
        {(catalog.paused || open === false) && (
          <p role="status" className="notice">
            {catalog.paused ? "El local ha pausado los pedidos." : "El reparto está cerrado. Consulta el horario de admisión en los datos de entrega."}
          </p>
        )}
        <fieldset className="service-columns min-w-0" disabled={busy}>
          <section className="service-panel space-y-5">
            <h2>Elige tu plato</h2>
            <div className="service-form">
              <label>
                Categoría
                <select
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setSelected(catalog.products.find((p) => p.categoryId === e.target.value)!.id);
                  }}
                >
                  {catalog.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Plato
                <select value={selected} onChange={(e) => setSelected(e.target.value)}>
                  {catalog.products
                    .filter((p) => p.categoryId === category)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.available ? "" : " · Agotado"}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <Configurator key={product.id} product={product} onAdd={add} />
            <p aria-live="polite">{note}</p>
          </section>
          <div className="space-y-5">
            <section className="service-panel space-y-3">
              <h2>Tu carrito</h2>
              {lines.length === 0 && <p>Añade un plato para empezar.</p>}
              {lines.map((l, i) => (
                <div className="cart-line" key={i}>
                  <strong>
                    {l.product?.name ?? "Producto retirado"}
                    {l.product && !l.product.available ? " · Agotado" : ""}
                  </strong>
                  {l.product && (
                    <p>
                      {extras(l.product, l.selections)
                        .map((o) => o.name)
                        .join(" · ")}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="quantity">
                      Cantidad
                      <input
                        aria-label={"Cantidad de " + l.product?.name}
                        type="number"
                        min={1}
                        max={20}
                        value={l.quantity}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isInteger(n) && n >= 1 && n <= 20)
                            setCart(cart.map((item, k) => (k === i ? { ...item, quantity: n } : item)));
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => setCart(cart.filter((_, k) => k !== i))}
                    >
                      Quitar
                    </button>
                    {l.product && <b>{money(unitPrice(l.product, l.selections) * l.quantity)}</b>}
                  </div>
                </div>
              ))}
              <p className="split">
                <span>Productos</span>
                {money(subtotal)}
              </p>
              <p className="split">
                <span>Reparto</span>
                {money(zone?.feeCents ?? 0)}
              </p>
              <p className="split total">
                <strong>Total</strong>
                <strong>{money(total)}</strong>
              </p>
            </section>
            <section className="service-panel">
              <h2>Datos de entrega</h2>
              <form method="post" action="/api/checkout" className="service-form" onSubmit={pay}>
                <label>
                  Nombre
                  <input
                    autoComplete="name"
                    required
                    minLength={2}
                    maxLength={80}
                    value={customer.name}
                    onChange={(e) => field("name", e.target.value)}
                  />
                </label>
                <label>
                  Correo electrónico
                  <input
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    maxLength={254}
                    aria-describedby="tracking-email-help"
                    value={customer.email}
                    onChange={(e) => field("email", e.target.value)}
                  />
                </label>
                <small id="tracking-email-help">
                  {emailPreview
                    ? "En esta prueba, el correo con tu enlace de seguimiento se guarda en la bandeja del local."
                    : "Cuando se confirme el pago, te enviaremos aquí el enlace de seguimiento."}
                </small>
                <label>
                  Teléfono
                  <input
                    type="tel"
                    autoComplete="tel"
                    required
                    placeholder="600123456"
                    pattern="(\+34)?[6789][0-9]{8}"
                    value={customer.phone}
                    onChange={(e) => field("phone", e.target.value.replace(/\s/g, ""))}
                  />
                </label>
                <label>
                  Zona
                  <select
                    value={customer.zoneId}
                    onChange={(e) => setCustomer({ ...customer, zoneId: e.target.value, street: "" })}
                  >
                    {catalog.zones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} · {z.postcode}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Calle
                  <input
                    autoComplete="address-line1"
                    required
                    list="streets"
                    value={customer.street}
                    onChange={(e) => field("street", e.target.value)}
                  />
                </label>
                <datalist id="streets">
                  {zone?.streets.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </datalist>
                <small>
                  {catalog.delivery.confirmedAt === null ? "Ejemplo de entrega provisional" : "Ejemplo de dirección cubierta"}: {zone?.streets[0]}, 1 · {zone?.postcode}.
                </small>
                <div className="grid grid-cols-2 gap-3">
                  <label>
                    Número
                    <input
                      required
                      pattern="[0-9]{1,4}[a-zA-Z]?"
                      value={customer.house}
                      onChange={(e) => field("house", e.target.value)}
                    />
                  </label>
                  <label>
                    Código postal
                    <input
                      autoComplete="postal-code"
                      inputMode="numeric"
                      pattern="[0-9]{5}"
                      required
                      value={customer.postcode}
                      onChange={(e) => field("postcode", e.target.value)}
                    />
                  </label>
                </div>
                <label>
                  Piso o puerta (opcional)
                  <input
                    autoComplete="address-line2"
                    maxLength={80}
                    value={customer.unit}
                    onChange={(e) => field("unit", e.target.value)}
                  />
                </label>
                <details>
                  <summary>Horario de reparto · Madrid</summary>
                  {catalog.hours.map((h) => (
                    <p key={h.weekday}>
                      {h.day} · {h.time}
                    </p>
                  ))}
                </details>
                <p>Mínimo en productos: {money(zone?.minimumCents ?? 0)}.</p>
                <button
                  className="solid-action"
                  disabled={
                    !ready ||
                    busy ||
                    !cart.length ||
                    !open ||
                    lines.some((l) => !l.product?.available) ||
                    subtotal < (zone?.minimumCents ?? 0)
                  }
                >
                  {busy
                    ? "Preparando el pago…"
                    : localSimulation
                      ? "Pagar " + money(total) + " en el simulador local"
                      : "Pagar " + money(total)}
                </button>
                {error && (
                  <p role="alert" className="notice">
                    {error}
                  </p>
                )}
              </form>
            </section>
          </div>
        </fieldset>
      </main>
      <Footer />
    </>
  );
}
