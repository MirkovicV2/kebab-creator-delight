"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { StripeEmbeddedCheckout } from "@stripe/stripe-js";
import { money } from "./types";

export interface EmbeddedSession {
  ref: string;
  clientSecret: string;
  publishableKey: string;
}

export default function EmbeddedPayment({
  session,
  total,
  children,
  onBack,
}: {
  session: EmbeddedSession;
  total: number;
  children: ReactNode;
  onBack: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    let active = true;
    let checkout: StripeEmbeddedCheckout | undefined;
    const timeout = window.setTimeout(() => {
      active = false;
      setStatus("error");
    }, 30000);
    async function mount() {
      try {
        const { loadStripe } = await import("@stripe/stripe-js/pure");
        if (!active) return;
        const stripe = await loadStripe(session.publishableKey, { locale: "es" });
        if (!active) return;
        if (!stripe) throw new Error("Stripe.js no está disponible.");
        const instance = await stripe.createEmbeddedCheckoutPage({
          clientSecret: session.clientSecret,
          onComplete: () => {
            if (active) window.location.assign("/pedido/resultado/" + encodeURIComponent(session.ref));
          },
        });
        if (!active || !host.current) {
          instance.destroy();
          return;
        }
        checkout = instance;
        checkout.mount(host.current);
        setStatus("ready");
      } catch {
        if (active) setStatus("error");
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void mount();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      checkout?.destroy();
    };
  }, [retry, session]);

  return (
    <main className="service-shell checkout-shell">
      <header className="service-title">
        <p className="editorial-kicker">DejaVu · Reparto</p>
        <h1 ref={heading} tabIndex={-1}>
          Pago del pedido
        </h1>
      </header>
      <section className="service-panel checkout-recap" aria-label="Resumen del pedido">
        <details>
          <summary>
            Resumen del pedido <strong>{money(total)}</strong>
          </summary>
          {children}
        </details>
        <button type="button" className="text-action" onClick={onBack}>
          Volver al carrito
        </button>
      </section>
      <section className="checkout-form" aria-label="Formulario de pago de Stripe">
        {status === "loading" && (
          <p className="checkout-feedback" role="status">
            Cargando el formulario de Stripe…
          </p>
        )}
        {status === "error" && (
          <div className="checkout-feedback">
            <p role="alert">No se pudo cargar el formulario de Stripe. Comprueba la conexión.</p>
            <button
              type="button"
              className="outline-action"
              onClick={() => {
                setStatus("loading");
                setRetry((previous) => previous + 1);
              }}
            >
              Reintentar
            </button>
          </div>
        )}
        <div ref={host} />
      </section>
    </main>
  );
}
