"use client";
import { useState } from "react";
import PaymentReceipt, { isLocalPayment } from "./PaymentReceipt";
import { money, nextStage, stageLabels, type Ticket } from "./types";
import { arrival, needsReminder } from "./useKitchenBoard";

const clock = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", timeStyle: "short" });
const receiptDate = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  dateStyle: "short",
  timeStyle: "short",
});
const actions = {
  waiting: "Aceptar",
  accepted: "En preparación",
  preparing: "En reparto",
  delivering: "Entregado",
};
function paymentLabel(order: Ticket) {
  if (isLocalPayment(order.paymentIntent))
    return order.payment === "refunded" ? "Reembolso simulado" : "Pago de ensayo local";
  if (order.payment === "refunded") return "Reembolsado";
  return order.stage === "cancelled" ? "Pagado · devolución pendiente" : "Pagado";
}

export default function KitchenTicket({
  order,
  now,
  disabled,
  update,
}: {
  order: Ticket;
  now: number | null;
  disabled: boolean;
  update: (command: unknown) => Promise<boolean>;
}) {
  const [etaMinutes, setEta] = useState(45);
  const [cancel, setCancel] = useState(false);
  const { number, stage } = order;
  const activeStage = stage !== "delivered" && stage !== "cancelled" ? stage : null;
  const received = arrival(order);
  const overdue = now !== null && needsReminder(order, now);
  return (
    <article
      aria-label={"Pedido #" + number}
      className={[
        "service-panel",
        "ticket",
        "k-ticket",
        stage === "waiting" && "waiting",
        overdue && "overdue",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <header className="k-ticket-head">
        <h3>Pedido #{number}</h3>
        <time dateTime={new Date(received).toISOString()}>
          {activeStage ? clock.format(received) : receiptDate.format(received)}
        </time>
      </header>
      <div className="k-stage">
        <strong>{stageLabels[stage]}</strong>
        {activeStage && now !== null && (
          <span className={overdue ? "k-wait k-wait-late" : "k-wait"}>
            {Math.max(0, Math.floor((now - received) / 60_000))} min desde pago
          </span>
        )}
      </div>
      {overdue && <p className="k-overdue-label">Urge aceptar</p>}
      <ul className="k-lines">
        {order.lines.map((line, i) => (
          <li key={i}>
            <div className="k-line-head">
              <strong>
                {line.quantity} × {line.name}
              </strong>
              <small>{money(line.unitCents * line.quantity)}</small>
            </div>
            {line.extras.length > 0 && (
              <ul className="k-extras" aria-label="Extras">
                {line.extras.map((extra, j) => (
                  <li key={j}>
                    <span>{extra.group}</span> <b>{extra.name}</b>
                    {extra.cents > 0 && " · " + money(extra.cents)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <div className="k-delivery">
        <strong>{order.name}</strong>
        <p>{order.address}</p>
        <a href={"tel:" + order.phone}>{order.phone}</a>
        {order.etaAt != null && activeStage && (
          <p className="k-eta">Entrega estimada · {clock.format(order.etaAt)}</p>
        )}
      </div>
      <div className="k-payment">
        <div className="split">
          <span>Reparto {money(order.fee_cents)}</span>
          <strong>Total {money(order.total_cents)}</strong>
        </div>
        <p>{paymentLabel(order)}</p>
        <PaymentReceipt order={order} />
      </div>
      {activeStage && (
        <footer className="k-ticket-actions">
          {activeStage === "waiting" && order.payment === "paid" && (
            <fieldset className="k-eta-picker" disabled={disabled}>
              <legend>Entrega estimada</legend>
              <div>
                {[30, 45, 60].map((value) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={"eta-" + number}
                      checked={etaMinutes === value}
                      onChange={() => setEta(value)}
                    />
                    <span>{value} min</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {order.payment === "paid" && (
            <button
              className="solid-action k-next"
              disabled={disabled}
              onClick={() =>
                update({
                  type: "stage",
                  number,
                  from: activeStage,
                  to: nextStage[activeStage],
                  ...(activeStage === "waiting" && { etaMinutes }),
                })
              }
            >
              {actions[activeStage]}
            </button>
          )}
          {cancel ? (
            <div className="k-cancel">
              <p>
                {isLocalPayment(order.paymentIntent)
                  ? "Se cancelará esta comanda de ensayo."
                  : "La devolución se tramita en Stripe Test."}
              </p>
              <button
                className="outline-action"
                disabled={disabled}
                onClick={async () => {
                  if (await update({ type: "stage", number, from: activeStage, to: "cancelled" }))
                    setCancel(false);
                }}
              >
                Confirmar cancelación
              </button>
              <button className="text-action" onClick={() => setCancel(false)}>
                Volver
              </button>
            </div>
          ) : (
            <button className="text-action k-cancel-link" disabled={disabled} onClick={() => setCancel(true)}>
              Cancelar pedido
            </button>
          )}
        </footer>
      )}
    </article>
  );
}
