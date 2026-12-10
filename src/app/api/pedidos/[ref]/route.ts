import { bindings } from "@/server/env";
import { endpoint, json } from "@/server/http";
import { publicStatus } from "@/server/orders";
export const dynamic = "force-dynamic";
export const GET = (_request: Request, ctx: { params: Promise<{ ref: string }> }) =>
  endpoint(async () => {
    return json(await publicStatus((await bindings()).DB, (await ctx.params).ref));
  });
