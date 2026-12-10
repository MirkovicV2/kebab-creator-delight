import { bindings } from "@/server/env";
import { endpoint, json } from "@/server/http";
import { readOpsPanel } from "@/server/ops-panel";
import { requireStaff } from "@/server/session";

export const dynamic = "force-dynamic";
export const GET = () => endpoint(async () => {
  const env = await bindings();
  await requireStaff(env.DB);
  return json(await readOpsPanel(env));
});
