import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import PaymentReceipt from "@/features/orders/PaymentReceipt";

it("keeps local receipts on the tablet and links Stripe-issued payments to the sandbox", () => {
  const order = { number: 12, total_cents: 1790, payment: "paid" as const };
  const render = (paymentIntent: string | null) =>
    renderToStaticMarkup(<PaymentReceipt order={{ ...order, paymentIntent }} />);

  const local = render("pi_cs_test_76bd643e-7954-4798-a417-dcab84cf390e");
  expect(local).toContain("Ver pago de ensayo local");
  expect(local).toContain("Pedido #12");
  expect(local).toContain("17,90");
  expect(local).not.toContain("dashboard.stripe.com");
  expect(render("pi_ExampleSandboxIntent")).toContain(
    "https://dashboard.stripe.com/test/payments/pi_ExampleSandboxIntent",
  );
  expect(render(null)).toBe("");
});
