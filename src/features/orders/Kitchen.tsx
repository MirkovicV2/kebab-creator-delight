"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, message } from "./client";
import PaymentReceipt, { isLocalPayment } from "./PaymentReceipt";
import { money, nextStage, stageLabels, type Board, type Ticket } from "./types";

const actionLabels = {
  waiting: "Aceptar",
  accepted: "En preparación",
  preparing: "En reparto",
  delivering: "Entregado",
} as const;
const receiptKey = "dejavu.kitchen.notified.v1";
function alertNew(orders: Ticket[], sound: AudioContext | null) {
  if (!sound || sound.state !== "running") return;
  const seen = new Set<number>(JSON.parse(localStorage.getItem(receiptKey) || "[]"));
  const fresh = orders.filter((o) => o.payment === "paid" && o.stage === "waiting" && !seen.has(o.number));
  if (!fresh.length) return;
  const gain = sound.createGain(),
    tone = sound.createOscillator(),
    at = sound.currentTime;
  tone.frequency.setValueAtTime(740, at);
  tone.frequency.setValueAtTime(988, at + 0.12);
  gain.gain.setValueAtTime(0.08, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.38);
  tone.connect(gain);
  gain.connect(sound.destination);
  tone.start();
  tone.stop(at + 0.38);
  tone.onended = () => {
    tone.disconnect();
    gain.disconnect();
  };
  for (const order of fresh) seen.add(order.number);
  localStorage.setItem(receiptKey, JSON.stringify([...seen]));
}
export default function Kitchen({ initial }: { initial: Board }) {
  const [data, setData] = useState(initial),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [enabled, setEnabled] = useState(false),
    [section, setSection] = useState("queue");
  const [ready, setReady] = useState(false);
  const [search, setSearch] = useState(""),
    [cancel, setCancel] = useState<number | null>(null);
  const audio = useRef<AudioContext | null>(null),
    generation = useRef(0),
    editing = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++generation.current;
    try {
      const current = await api<Board>("/api/gestion");
      if (id === generation.current) {
        setData(current);
        setError("");
        alertNew(current.orders, audio.current);
      }
    } catch (e) {
      if (id === generation.current) setError(message(e));
    }
  }, []);
  const invalidate = useCallback(() => {
    generation.current += 1;
  }, []);
  useEffect(() => {
    setReady(true);
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!editing.current) await refresh();
      if (active) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      active = false;
      invalidate();
      clearTimeout(timer);
      const ctx = audio.current;
      audio.current = null;
      if (ctx) void ctx.close();
    };
  }, [refresh, invalidate]);
  async function update(cmd: unknown) {
    if (editing.current) return;
    editing.current = true;
    generation.current++;
    setBusy(true);
    setError("");
    try {
      await api("/api/gestion", "POST", cmd);
      setCancel(null);
      await refresh();
    } catch (e) {
      await refresh();
      setError(message(e));
    } finally {
      editing.current = false;
      setBusy(false);
    }
  }
  async function enable() {
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      setEnabled(true);
      alertNew(data.orders, audio.current);
    } catch (e) {
      setError(message(e));
    }
  }
  const queue = data.orders.filter((o) => o.stage !== "delivered" && o.stage !== "cancelled");
  const fresh = queue.filter((o) => o.stage === "waiting" && o.payment === "paid").length;
  return (
    <main className="service-shell">
      <fieldset disabled={!ready} className="min-w-0" aria-label="Gestión de comandas">
        <header className="service-title">
          <p className="editorial-kicker">DejaVu · Panel del local</p>
          <h1>Comandas</h1>
          <div className="action-row">
            <Link href="/gestion/correos" className="outline-action" prefetch={false}>Correos de seguimiento</Link>
            <button className="outline-action" disabled={enabled} onClick={enable}>
              {enabled ? "Sonido activado" : "Activar avisos sonoros"}
            </button>
            <button
              className="outline-action"
              disabled={busy}
              onClick={() => update({ type: "pause", paused: !data.paused })}
            >
              {data.paused ? "Reanudar pedidos" : "Pausar pedidos"}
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
          {data.paused && <p className="notice">Pedidos a domicilio en pausa</p>}
        </header>
        <div className="action-row mb-5">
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
        </div>
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        {!!fresh && (
          <p className="notice mb-4" role="status">
            {fresh} {fresh === 1 ? "pedido pendiente" : "pedidos pendientes"} de aceptación
          </p>
        )}
        {section === "stock" ? (
          <section className="service-panel">
            <h2>Disponibilidad de la carta</h2>
            <label className="service-form">
              Buscar plato
              <input value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            {data.products
              .filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
              .map((p) => (
                <div key={p.id} className="stock-row">
                  <span>
                    {p.name} <small>· {p.id.split("-")[0]}</small>
                  </span>
                  <button
                    className="outline-action"
                    disabled={busy}
                    onClick={() =>
                      update({ type: "availability", productId: p.id, available: !p.available })
                    }
                  >
                    {p.available ? "Marcar agotado" : "Volver a ofrecer"}
                  </button>
                </div>
              ))}
          </section>
        ) : (
          <div className="ticket-grid">
            {(section === "queue"
              ? queue
              : data.orders.filter((o) => o.stage === "delivered" || o.stage === "cancelled")
            ).map((o) => (
              <article
                key={o.number}
                className={"service-panel ticket " + (o.stage === "waiting" ? "waiting" : "")}
              >
                <div className="split">
                  <h2>Pedido #{o.number}</h2>
                  <time>
                    {new Intl.DateTimeFormat("es-ES", {
                      timeZone: "Europe/Madrid",
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(o.created)}
                  </time>
                </div>
                <p className="ticket-stage">
                  {stageLabels[o.stage]} ·{" "}
                  {isLocalPayment(o.paymentIntent)
                    ? o.payment === "refunded"
                      ? "Reembolso simulado"
                      : "Pago de ensayo local"
                    : o.payment === "refunded"
                      ? "Reembolsado"
                      : o.stage === "cancelled"
                        ? "Pagado · devolución pendiente"
                        : "Pagado"}
                </p>
                <ul>
                  {o.lines.map((l, i) => (
                    <li className="cart-line" key={i}>
                      <strong>
                        {l.quantity} × {l.name}
                      </strong>
                      <p>
                        {l.extras
                          .map(
                            (e) => e.group + " · " + e.name + (e.cents ? " (" + money(e.cents) + ")" : ""),
                          )
                          .join(", ")}
                      </p>
                      <small>{money(l.unitCents * l.quantity)}</small>
                    </li>
                  ))}
                </ul>
                <p className="split">
                  <span>Reparto {money(o.fee_cents)}</span>
                  <strong>Total {money(o.total_cents)}</strong>
                </p>
                <p>
                  <strong>{o.name}</strong>
                  <br />
                  {o.address}
                  <br />
                  <a className="underline" href={"tel:" + o.phone}>
                    {o.phone}
                  </a>
                </p>
                <PaymentReceipt order={o} />
                {o.stage in nextStage && (
                  <div className="action-row">
                    {o.payment === "paid" && (
                      <button
                        className="solid-action"
                        disabled={busy}
                        onClick={() =>
                          update({
                            type: "stage",
                            number: o.number,
                            from: o.stage,
                            to: nextStage[o.stage as keyof typeof nextStage],
                          })
                        }
                      >
                        {actionLabels[o.stage as keyof typeof nextStage]}
                      </button>
                    )}
                    {cancel === o.number ? (
                      <div>
                        <p>
                          {isLocalPayment(o.paymentIntent)
                            ? "Se cancelará esta comanda de ensayo."
                            : "La devolución se tramita en Stripe Test."}
                        </p>
                        <button
                          className="outline-action"
                          disabled={busy}
                          onClick={() =>
                            update({ type: "stage", number: o.number, from: o.stage, to: "cancelled" })
                          }
                        >
                          Confirmar cancelación
                        </button>{" "}
                        <button className="text-action" onClick={() => setCancel(null)}>
                          Volver
                        </button>
                      </div>
                    ) : (
                      <button className="text-action" onClick={() => setCancel(o.number)}>
                        Cancelar pedido
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
            {(section === "queue"
              ? queue.length === 0
              : !data.orders.some((o) => o.stage === "delivered" || o.stage === "cancelled")) && (
              <p className="service-panel">
                {section === "queue" ? "No hay comandas en curso." : "Todavía no hay comandas finalizadas."}
              </p>
            )}
          </div>
        )}
      </fieldset>
    </main>
  );
}
