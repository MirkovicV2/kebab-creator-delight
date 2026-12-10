"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { listSavedOrders, watchSavedOrders, type SavedOrder } from "./tracking-storage";
import { stageLabels } from "./types";
import { useOrderStatus } from "./useOrderStatus";

const savedDate = new Intl.DateTimeFormat("es-ES", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

function SavedOrderLink({ order }: { order: SavedOrder }) {
  const { data, error, missing } = useOrderStatus(order.ref);
  let status = "Consultando estado…";
  if (missing) status = "Pedido no encontrado";
  else if (data?.stage) status = stageLabels[data.stage];
  else if (data?.payment === "expired") status = "Pago caducado";
  else if (data?.payment === "pending") status = "Pago pendiente de confirmación";
  else if (error) status = "Estado no disponible";
  return (
    <li>
      <Link
        className="service-panel group flex items-center justify-between gap-3 hover:border-primary focus-visible:outline-primary"
        href={"/pedido/resultado/" + order.ref}
        prefetch={false}
      >
        <div className="space-y-1">
          <h2>{data?.number ? "Pedido #" + data.number : "Pedido a domicilio"}</h2>
          <p className="font-semibold">{status}</p>
          {data?.payment === "refunded" && <p>Reembolso confirmado</p>}
          {error && data && <p className="text-sm">Mostrando el último estado conocido.</p>}
          <time className="block text-sm text-muted-foreground" dateTime={new Date(order.savedAt).toISOString()}>
            Guardado el {savedDate.format(order.savedAt)}
          </time>
        </div>
        <span className="flex items-center gap-2 font-semibold">
          <span className="hidden sm:inline">Ver seguimiento</span>
          <ArrowRight aria-hidden="true" size={20} />
        </span>
      </Link>
    </li>
  );
}

export default function SavedOrders() {
  const [orders, setOrders] = useState<SavedOrder[] | null>(null);
  useEffect(() => {
    const refresh = () => setOrders(listSavedOrders());
    const unsubscribe = watchSavedOrders(refresh);
    refresh();
    return unsubscribe;
  }, []);
  return (
    <main className="service-shell max-w-3xl">
      <header className="service-title">
        <p className="editorial-kicker">DejaVu · Reparto</p>
        <h1>Mis pedidos</h1>
      </header>
      {orders === null ? (
        <p role="status">Cargando tus pedidos…</p>
      ) : orders.length ? (
        <ul className="grid gap-3" aria-label="Pedidos guardados en este navegador">
          {orders.map((order) => <SavedOrderLink key={order.ref} order={order} />)}
        </ul>
      ) : (
        <section className="service-panel space-y-3">
          <p>Todavía no hay pedidos guardados en este navegador.</p>
          <p>Si ya hiciste un pedido, abre su enlace de seguimiento para guardarlo aquí.</p>
          <Link className="solid-action" href="/carta">Ver la carta</Link>
        </section>
      )}
    </main>
  );
}
