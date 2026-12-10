import { redirect } from "next/navigation";
import { bindings } from "@/server/env";
import { currentStaff } from "@/server/session";
import { board } from "@/server/staff";
import Kitchen from "@/features/orders/Kitchen";
export const dynamic = "force-dynamic";
export default async function Page() {
  const db = (await bindings()).DB;
  if (!(await currentStaff(db))) redirect("/gestion/acceso");
  return <Kitchen initial={await board(db)} />;
}
