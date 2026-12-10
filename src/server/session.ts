import { cookies } from "next/headers";
import type { D1Database } from "@cloudflare/workers-types";
import { cookieName, staffSession } from "./staff";
import { Problem } from "./http";

export async function currentStaff(db: D1Database) {
  return staffSession(db, (await cookies()).get(cookieName)?.value);
}
export async function requireStaff(db: D1Database) {
  const staff = await currentStaff(db);
  if (!staff) throw new Problem(401, "Inicia sesión con una cuenta del local.");
  return staff;
}
