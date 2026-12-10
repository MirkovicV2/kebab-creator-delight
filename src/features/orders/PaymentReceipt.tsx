import { money, type Ticket } from "./types";

// The simulator builds its intent by prefixing the local checkout session ID with "pi_".
export const isLocalPayment = (intent: string | null) => intent?.startsWith("pi_cs_test_") === true;

export default function PaymentReceipt({
  order,
}: {
  order: Pick<Ticket, "paymentIntent" | "number" | "total_cents" | "payment">;
}) {
  if (!order.paymentIntent) return null;
  if (isLocalPayment(order.paymentIntent)) {
    return (
      <details>
        <summary className="text-action cursor-pointer">Ver pago de ensayo local</summary>
        <div className="mt-2 border-l-2 border-current pl-3">
          <strong>
            Pedido #{order.number} · {money(order.total_cents)}
          </strong>
          <p>
            {order.payment === "refunded" ? "Reembolso simulado en este PC." : "Pago simulado en este PC."}
          </p>
        </div>
      </details>
    );
  }
  return (
    <a
      className="text-action justify-self-start"
      href={"https://dashboard.stripe.com/test/payments/" + encodeURIComponent(order.paymentIntent)}
      target="_blank"
      rel="noreferrer"
    >
      Ver pago en Stripe Test
    </a>
  );
}
