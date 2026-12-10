import { cookies } from "next/headers";
import { bindings } from "@/server/env";
import { digest, endpoint, input, json } from "@/server/http";
import { cookieName, login, sessionSeconds } from "@/server/staff";
import { requireStaff } from "@/server/session";
export const POST = (request: Request) =>
  endpoint(async () => {
    const db = (await bindings()).DB;
    const token = await login(db, await input(request), request.headers.get("cf-connecting-ip") || "local");
    (await cookies()).set(cookieName, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: new URL(request.url).protocol === "https:",
      maxAge: sessionSeconds,
      path: "/",
    });
    return json({ ok: true });
  });
export const DELETE = (request: Request) =>
  endpoint(async () => {
    const db = (await bindings()).DB;
    await requireStaff(db);
    await input(request);
    const jar = await cookies();
    await db
      .prepare("DELETE FROM staff_sessions WHERE token_hash=?")
      .bind(await digest(jar.get(cookieName)!.value))
      .run();
    jar.delete(cookieName);
    return json({ ok: true });
  });
