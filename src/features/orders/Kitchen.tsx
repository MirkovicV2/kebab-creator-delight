"use client";
import { useState } from "react";
import Link from "next/link";
import { api, message } from "./client";
import type { Board, Stage } from "./types";
import KitchenTicket from "./KitchenTicket";
import OpsAlertStrip from "@/features/orders/OpsAlertStrip";
import { arrival, needsReminder, useKitchenBoard } from "./useKitchenBoard";
import "./kitchen.css";

const lanes: { name: string; stages: Stage[] }[] = [
  { name: "Nuevos", stages: ["waiting"] },
  { name: "En cocina", stages: ["accepted", "preparing"] },
  { name: "En reparto", stages: ["delivering"] },
];
const syncTime = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", timeStyle: "medium" });

export default function Kitchen({ initial }: { initial: Board }) {
  const {
    board,
    connection,
    lastSync,
    now,
    ready,
    error,
    setError,
    busy,
    sound,
    update,
    refresh,
    toggleSound,
  } = useKitchenBoard(initial);
  const [section, setSection] = useState("queue");
  const [search, setSearch] = useState("");
  const disabled = connection !== "connected" || busy;
  const queue = board.orders
    .filter((o) => o.stage !== "delivered" && o.stage !== "cancelled")
    .sort((a, b) => arrival(a) - arrival(b) || a.number - b.number);
  const history = board.orders.filter((o) => o.stage === "delivered" || o.stage === "cancelled");
  const waiting = queue.filter((order) => order.stage === "waiting" && order.payment === "paid");
  const overdue = now === null ? [] : waiting.filter((order) => needsReminder(order, now));
  const stock = board.products.filter((p) =>
    p.name.toLocaleLowerCase("es").includes(search.trim().toLocaleLowerCase("es")),
  );
  return (
    <main className="service-shell kitchen-shell">
      <fieldset disabled={!ready} className="min-w-0" aria-label="Gestión de comandas">
        <header className="service-title k-header">
          <div className="k-heading">
            <div>
              <p className="editorial-kicker">DejaVu · Panel del local</p>
              <h1>Comandas</h1>
            </div>
            <div className={"k-sync k-sync-" + connection}>
              <strong role="status">
                <i aria-hidden="true" />
                {connection === "connected"
                  ? "Conectada"
                  : connection === "offline"
                    ? "Sin conexión"
                    : "Conectando…"}
              </strong>
              <span>
                Última sincronización{" "}
                {lastSync !== null ? (
                  <time dateTime={new Date(lastSync).toISOString()}>{syncTime.format(lastSync)}</time>
                ) : (
                  "pendiente"
                )}
              </span>
            </div>
          </div>
          <div className="action-row k-controls">
            <button
              className="outline-action"
              disabled={disabled}
              onClick={() => update({ type: "pause", paused: !board.paused })}
            >
              {board.paused ? "Reanudar pedidos" : "Pausar pedidos"}
            </button>
            <button className="outline-action" aria-pressed={sound} onClick={toggleSound}>
              {sound ? "Silenciar avisos" : "Activar avisos sonoros"}
            </button>
            <button
              className="text-action"
              onClick={async () => {
                try {
                  await api("/api/gestion/sesion", "DELETE", {});
                  window.location.replace("/gestion/acceso");
                } catch (e) {
                  setError(message(e));
                }
              }}
            >
              Cerrar sesión
            </button>
          </div>
        </header>
        {connection === "offline" && (
          <div className="k-offline" role="alert">
            <div>
              <strong>Sin conexión con la cocina</strong>
              <p>Ves la última información recibida. Los cambios se habilitarán al sincronizar.</p>
            </div>
            <button className="outline-action" onClick={() => void refresh()}>
              Reintentar
            </button>
          </div>
        )}
        {board.paused && (
          <p className="notice k-banner" role="status">
            Pedidos a domicilio en pausa
          </p>
        )}
        {overdue.length > 0 && (
          <p className="k-urgent k-banner" role="status">
            <strong>{overdue.length === 1 ? "Comanda sin aceptar" : "Comandas sin aceptar"}</strong>
            <span>{overdue.map((o) => "#" + o.number).join(", ")} · 3 minutos o más desde el pago</span>
            {section !== "queue" && (
              <button className="text-action" onClick={() => setSection("queue")}>
                Ver nuevos
              </button>
            )}
          </p>
        )}
        {section !== "queue" && waiting.length > 0 && !overdue.length && (
          <div className="k-urgent k-banner" role="status">
            <strong>
              {waiting.length} {waiting.length === 1 ? "pedido pendiente" : "pedidos pendientes"} de
              aceptación
            </strong>
            <button className="text-action" onClick={() => setSection("queue")}>
              Ver nuevos
            </button>
          </div>
        )}
        <OpsAlertStrip />
        {error && (
          <p className="notice k-banner" role="alert">
            {error}
            <button type="button" className="text-action" onClick={() => setError("")}>
              Cerrar aviso
            </button>
          </p>
        )}
        <div className="k-nav">
          <nav className="action-row" aria-label="Comandas y carta">
            {[
              ["queue", "En curso · " + queue.length],
              ["history", "Historial"],
              ["stock", "Disponibilidad"],
            ].map(([key, title]) => (
              <button
                key={key}
                aria-pressed={section === key}
                className={section === key ? "solid-action" : "outline-action"}
                onClick={() => setSection(key)}
              >
                {title}
              </button>
            ))}
          </nav>
          <nav className="action-row k-links" aria-label="Gestión del local">
            <Link href="/gestion/reparto" prefetch={false}>
              Reparto
            </Link>
            <Link href="/gestion/incidencias" prefetch={false}>
              Incidencias
            </Link>
            <Link href="/gestion/correos" prefetch={false}>
              Correos de seguimiento
            </Link>
          </nav>
        </div>
        {section === "queue" && (
          <>
            {!queue.length && <p className="k-empty-board">No hay comandas en curso.</p>}
            <div className="k-lanes">
              {lanes.map((lane, i) => {
                const orders = queue.filter((o) => lane.stages.includes(o.stage));
                return (
                  <section key={lane.name} className={"k-lane k-lane-" + i} aria-labelledby={"k-lane-" + i}>
                    <header>
                      <h2 id={"k-lane-" + i}>{lane.name}</h2>
                      <span aria-label={orders.length + " comandas"}>{orders.length}</span>
                    </header>
                    {orders.length ? (
                      orders.map((o) => (
                        <KitchenTicket
                          key={o.number}
                          order={o}
                          now={now}
                          disabled={disabled}
                          update={update}
                        />
                      ))
                    ) : (
                      <p className="k-no-tickets">Sin comandas</p>
                    )}
                  </section>
                );
              })}
            </div>
          </>
        )}
        {section === "history" && (
          <section aria-label="Comandas finalizadas" className="ticket-grid">
            {history.length ? (
              history.map((o) => (
                <KitchenTicket key={o.number} order={o} now={now} disabled={disabled} update={update} />
              ))
            ) : (
              <p className="service-panel">Todavía no hay comandas finalizadas.</p>
            )}
          </section>
        )}
        {section === "stock" && (
          <section className="service-panel">
            <h2>Disponibilidad de la carta</h2>
            <label className="service-form">
              Buscar plato
              <input value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            {stock.map((p) => (
              <div key={p.id} className="stock-row">
                <span>
                  {p.name} <small>· {p.id.split("-")[0]}</small>
                </span>
                <button
                  className="outline-action"
                  disabled={disabled}
                  onClick={() => update({ type: "availability", productId: p.id, available: !p.available })}
                >
                  {p.available ? "Marcar agotado" : "Volver a ofrecer"}
                </button>
              </div>
            ))}
            {!stock.length && <p className="k-no-tickets">No hay platos que coincidan con la búsqueda.</p>}
          </section>
        )}
      </fieldset>
    </main>
  );
}
