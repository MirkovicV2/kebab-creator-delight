"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, message } from "./client";
import { stageLabels, type PublicStatus } from "./types";
import { cartKey, attemptKey } from "./OrderForm";
export default function Result({ reference, cancelled }: { reference: string; cancelled: boolean }) {
  const [data, setData] = useState<PublicStatus | null>(null),
    [error, setError] = useState(""),
    [missing, setMissing] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      let repeat = true;
      try {
        const status = await api<PublicStatus>("/api/pedidos/" + encodeURIComponent(reference));
        if (!active) return;
        setData(status);
        setError("");
        if (status.payment === "paid" || status.payment === "refunded") {
          const attempt = JSON.parse(sessionStorage.getItem(attemptKey) || "null");
          if (attempt?.ref === reference) {
            if (localStorage.getItem(cartKey) === attempt.cart) localStorage.removeItem(cartKey);
            sessionStorage.removeItem(attemptKey);
          }
        }
        repeat =
          status.payment !== "expired" &&
          status.payment !== "refunded" &&
          status.stage !== "delivered" &&
          status.stage !== "cancelled";
      } catch (e) {
        if (active) setError(message(e));
        repeat = (e as { status?: number }).status !== 404;
        if (active) setMissing(!repeat);
      }
      if (active && repeat) timer = setTimeout(refresh, 3000);
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [reference]);
  const paid = data?.payment === "paid",
    refunded = data?.payment === "refunded";
  const heading = missing
    ? "Pedido no encontrado"
    : paid || refunded
      ? "Pedido #" + data.number
      : data?.payment === "expired"
        ? "Pago caducado"
        : cancelled
          ? "Has vuelto de Stripe"
          : "Confirmando pago";
  return (
    <main className="service-shell">
      <section className="service-panel mx-auto max-w-lg" aria-live="polite">
        <p className="editorial-kicker">DejaVu · Estado del pedido</p>
        <h1>{heading}</h1>
        <p>
          {missing
            ? "Comprueba el enlace del pedido."
            : refunded
              ? "Reembolso confirmado por Stripe Test."
              : paid
                ? "Pago de prueba confirmado. " + stageLabels[data.stage!] + "."
                : data?.payment === "expired"
                  ? "Puedes iniciar un nuevo pedido."
                  : cancelled
                    ? "El pago está sin confirmar. Puedes volver al carrito para retomarlo."
                    : "Esperamos la confirmación de Stripe."}
        </p>
        {error && <p role="alert">{error}</p>}
        <Link className="order-link mt-5" href={paid || refunded ? "/" : "/pedido-online"}>
          {paid || refunded ? "Volver al inicio" : "Volver al carrito"}
        </Link>
      </section>
    </main>
  );
}
