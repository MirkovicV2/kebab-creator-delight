import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { bindings } from "@/server/env";
import { currentStaff } from "@/server/session";
import { readDeliverySettings } from "@/server/delivery-rules";
import DeliveryEditor from "@/features/orders/DeliveryEditor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Reglas de reparto | DejaVu Kebab",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function Page() {
  const db = (await bindings()).DB;
  if (!(await currentStaff(db))) redirect("/gestion/acceso");
  return <DeliveryEditor initial={await readDeliverySettings(db)} />;
}
