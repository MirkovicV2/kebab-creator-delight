import { bindings } from "@/server/env";
import { endpoint, input, json } from "@/server/http";
import { requireStaff } from "@/server/session";
import { board, change } from "@/server/staff";
export const dynamic = "force-dynamic";
export const GET = () =>
  endpoint(async () => {
    const db = (await bindings()).DB;
    await requireStaff(db);
    return json(await board(db));
  });
export const POST = (request: Request) =>
  endpoint(async () => {
    const db = (await bindings()).DB;
    const staff = await requireStaff(db);
    await change(db, await input(request), staff.username);
    return json({ ok: true });
  });
