import { bindings } from "@/server/env";
import { endpoint, input, json } from "@/server/http";
import { startCheckout } from "@/server/orders";
import { stripeGateway, returnOrigin } from "@/server/stripe";
export const POST = (request: Request) =>
  endpoint(async () => {
    const env = await bindings();
    return json(
      await startCheckout(
        env.DB,
        await input(request),
        () => stripeGateway(env),
        returnOrigin(env, request),
      ),
    );
  });
