import { bindings } from "@/server/env";
import { endpoint, input, json } from "@/server/http";
import { requireStaff } from "@/server/session";
import { readDeliverySettings, writeDeliverySettings } from "@/server/delivery-rules";

export const dynamic = "force-dynamic";
export const GET = () =>
  endpoint(async () => {
    const db = (await bindings()).DB;
    await requireStaff(db);
    return json(await readDeliverySettings(db));
  });
export const PUT = (request: Request) =>
  endpoint(async () => {
    const db = (await bindings()).DB;
    const staff = await requireStaff(db);
    return json(await writeDeliverySettings(db, await input(request, 256000), staff.username));
  });
