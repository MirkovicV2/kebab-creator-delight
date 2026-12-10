import { bindings } from "@/server/env";
import { endpoint, json, Problem } from "@/server/http";
import { processEvent, verifyEvent } from "@/server/webhook";
import { stripeGateway } from "@/server/stripe";
import { deliverOrderEmail } from "@/server/order-email";
export const POST = (request: Request) =>
  endpoint(async () => {
    const env = await bindings();
    const event = await verifyEvent(env, await request.text(), request.headers.get("stripe-signature"));
    const ref = await processEvent(env.DB, event, stripeGateway(env), env);
    if (ref && (await deliverOrderEmail(env, ref)) === "pending") {
      // Payment is committed. A replay retries only its pending notification.
      throw new Problem(503, "El correo está pendiente de reintento.");
    }
    return json({ received: true });
  });
