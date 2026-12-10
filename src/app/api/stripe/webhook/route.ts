import { bindings } from "@/server/env";
import { endpoint, json } from "@/server/http";
import { processEvent, verifyEvent } from "@/server/webhook";
import { stripeGateway } from "@/server/stripe";
export const POST = (request: Request) =>
  endpoint(async () => {
    const env = await bindings();
    const event = await verifyEvent(env, await request.text(), request.headers.get("stripe-signature"));
    await processEvent(env.DB, event, stripeGateway(env));
    return json({ received: true });
  });
