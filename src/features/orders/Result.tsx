"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bike, Check, CheckCircle2, ChefHat, CircleX, ClipboardCheck, Clock, Copy, House, ReceiptText } from "lucide-react";
import BrandLogo from "@/features/layout/components/BrandLogo";
import CheckerDivider from "@/features/layout/components/CheckerDivider";
import { attemptKey, cartKey, storedAttempt } from "./cart-storage";
import { rememberOrder } from "./tracking-storage";
import { stageLabels, type Stage } from "./types";
import { useOrderStatus } from "./useOrderStatus";
import "./tracking.css";

const deliverySteps = ["waiting", "accepted", "preparing", "delivering", "delivered"] as const;
const stageDetails = {
  waiting: { icon: Clock, description: "El local ha recibido tu comanda. Aquí verás cuándo la acepta." },
  accepted: { icon: ClipboardCheck, description: "El local ha aceptado tu pedido. El siguiente paso es la cocina." },
  preparing: { icon: ChefHat, description: "La cocina está preparando tu pedido." },
  delivering: { icon: Bike, description: "Tu pedido ha salido del local y va de camino a tu dirección." },
  delivered: { icon: House, description: "El local ha marcado tu pedido como entregado." },
  cancelled: { icon: CircleX, description: "El local ha cancelado tu pedido." },
} satisfies Record<Stage, { icon: typeof Clock; description: string }>;

function DeliveryProgress({ stage }: { stage: (typeof deliverySteps)[number] }) {
  const current = deliverySteps.indexOf(stage);
  return (
    <section aria-labelledby="tracking-progress-title">
      <h2 id="tracking-progress-title">Progreso del pedido</h2>
      <ol className="tracking-progress" role="list">
        {deliverySteps.map((step, index) => (
          <li key={step} data-step={index < current ? "done" : undefined} aria-current={step === stage ? "step" : undefined}>
            <span className="tracking-mark" aria-hidden="true">{index < current && <Check size={16} />}</span>
            <span>{stageLabels[step]}</span>
            {index < current && <span className="sr-only">Completado</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function CopyTrackingLink({ reference }: { reference: string }) {
  const [copied, setCopied] = useState(false);
  const [manualLink, setManualLink] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (manualLink) {
      input.current?.focus();
      input.current?.select();
    }
  }, [manualLink]);

  async function copy() {
    const link = new URL("/pedido/resultado/" + encodeURIComponent(reference), window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setManualLink("");
    } catch {
      setCopied(false);
      setManualLink(link);
    }
  }

  return (
    <>
      <div className="tracking-actions">
        <button type="button" className="outline-action gap-2" onClick={copy}>
          <Copy size={16} aria-hidden="true" /> Copiar enlace de seguimiento
        </button>
        <span role="status">{copied && "Enlace copiado."}</span>
      </div>
      {manualLink && (
        <label className="tracking-copy">
          Enlace de seguimiento para copiar
          <input ref={input} type="url" readOnly value={manualLink} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </>
  );
}

export default function Result({
  reference, cancelled, localSimulation,
}: {
  reference: string;
  cancelled: boolean;
  localSimulation: boolean;
}) {
  const { data, error, missing, retry } = useOrderStatus(reference);
  const valid = data !== null;
  const paid = data?.payment === "paid";
  const refunded = data?.payment === "refunded";
  const stage = data?.stage;

  useEffect(() => {
    if (valid) rememberOrder(reference);
  }, [valid, reference]);

  useEffect(() => {
    if (!paid && !refunded) return;
    try {
      const attempt = storedAttempt();
      if (attempt?.ref === reference) {
        if (localStorage.getItem(cartKey) === attempt.cart) localStorage.removeItem(cartKey);
        sessionStorage.removeItem(attemptKey);
      }
    } catch {
      // The order can still be tracked if this browser disables storage.
    }
  }, [reference, paid, refunded]);

  let heading = "Consultando tu pedido";
  let description = "";
  let Icon = ReceiptText;
  if (missing) {
    heading = "Pedido no encontrado";
    description = "Comprueba el enlace del pedido.";
  } else if (stage && (paid || refunded)) {
    if (refunded && stage !== "cancelled" && stage !== "delivered") {
      heading = "Pago reembolsado";
      description = "El último estado comunicado por el local fue «" + stageLabels[stage] + "».";
    } else {
      heading = stageLabels[stage];
      description = stageDetails[stage].description;
      if (stage === "cancelled" && paid) description += " Aquí verás si se confirma una devolución.";
      Icon = stageDetails[stage].icon;
    }
  } else if (data?.payment === "expired") {
    heading = "Pago caducado";
    description = "Puedes iniciar un nuevo pedido.";
  } else if (data?.payment === "pending") {
    if (cancelled) {
      heading = localSimulation ? "Has vuelto del simulador" : "Has vuelto de Stripe";
      description = "El pago está sin confirmar. Puedes volver al carrito para retomarlo.";
    } else {
      heading = "Confirmando pago";
      description = localSimulation ? "Esperamos la confirmación del simulador local." : "Esperamos la confirmación de Stripe.";
    }
  }

  let paymentLabel = "";
  if (refunded) {
    paymentLabel = localSimulation ? "Reembolso de ensayo local confirmado." : "Reembolso confirmado por Stripe Test.";
  } else if (paid) {
    paymentLabel = localSimulation ? "Pago de ensayo local confirmado." : "Pago de prueba confirmado.";
  }

  return (
    <main className="service-shell tracking-shell">
      <nav className="tracking-nav" aria-label="Navegación de pedidos">
        <Link href="/" aria-label="DejaVu, volver al inicio"><BrandLogo size="sm" /></Link>
        <Link className="text-action" href="/mis-pedidos">Mis pedidos</Link>
      </nav>
      <header className="service-title tracking-hero" aria-live="polite" aria-atomic="true">
        <div className="tracking-meta">
          <span className="editorial-kicker">{data?.number ? "Pedido #" + data.number : "Seguimiento del pedido"}</span>
          <Icon aria-hidden="true" />
        </div>
        <h1>{heading}</h1>
        {description && <p>{description}</p>}
        {data?.etaAt && <p className="font-semibold">Entrega estimada · <time dateTime={new Date(data.etaAt).toISOString()}>
          {new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(data.etaAt)}
        </time></p>}
      </header>
      <CheckerDivider />
      <div className="service-panel">
        {stage && stage !== "cancelled" && (paid || stage === "delivered") && <DeliveryProgress stage={stage} />}
        {paymentLabel && <p className="tracking-payment" role="status"><CheckCircle2 size={17} aria-hidden="true" />{paymentLabel}</p>}
        {error && (
          <div className="tracking-error notice">
            <p role="status">{error}</p>
            <button type="button" className="text-action" onClick={retry}>Reintentar ahora</button>
          </div>
        )}
        {valid && data.payment !== "expired" && <CopyTrackingLink key={reference} reference={reference} />}
        {!paid && !refunded && (
          <Link className="text-action" href="/pedido-online">Volver al carrito</Link>
        )}
      </div>
    </main>
  );
}
