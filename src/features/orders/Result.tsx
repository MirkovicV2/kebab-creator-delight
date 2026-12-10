"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, message } from "./client";
import { stageLabels, type PublicStatus } from "./types";
import { cartKey, attemptKey } from "./OrderForm";
export default function Result({
  reference,
  cancelled,
  localSimulation,
}: {
  reference: string;
  cancelled: boolean;
  localSimulation: boolean;
}) {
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
  let heading = "Confirmando pago";
  let description = localSimulation
    ? "Esperamos la confirmación del simulador local."
    : "Esperamos la confirmación de Stripe.";
  if (missing) {
    heading = "Pedido no encontrado";
    description = "Comprueba el enlace del pedido.";
  } else if (paid || refunded) {
    heading = "Pedido #" + data.number;
    if (refunded) {
      description = localSimulation
        ? "Reembolso de ensayo local confirmado."
        : "Reembolso confirmado por Stripe Test.";
    } else {
      const confirmation = localSimulation
        ? "Pago de ensayo local confirmado."
        : "Pago de prueba confirmado.";
      description = confirmation + " " + stageLabels[data.stage!] + ".";
    }
  } else if (data?.payment === "expired") {
    heading = "Pago caducado";
    description = "Puedes iniciar un nuevo pedido.";
  } else if (cancelled) {
    heading = localSimulation ? "Has vuelto del simulador" : "Has vuelto de Stripe";
    description = "El pago está sin confirmar. Puedes volver al carrito para retomarlo.";
  }
  return (
    <main className="service-shell">
      <section className="service-panel mx-auto max-w-lg" aria-live="polite">
        <p className="editorial-kicker">DejaVu · Estado del pedido</p>
        <h1>{heading}</h1>
        <p>{description}</p>
        {error && <p role="alert">{error}</p>}
        <Link className="order-link mt-5" href={paid || refunded ? "/" : "/pedido-online"}>
          {paid || refunded ? "Volver al inicio" : "Volver al carrito"}
        </Link>
      </section>
    </main>
  );
}
