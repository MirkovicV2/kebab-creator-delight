import Link from "next/link";
import { redirect } from "next/navigation";
import { currentStaff } from "@/server/session";
import { bindings } from "@/server/env";
import { readOpsPanel } from "@/server/ops-panel";
import OpsAlertStrip from "@/features/orders/OpsAlertStrip";

export const dynamic = "force-dynamic";
export const metadata = { title: "Incidencias | DejaVu Kebab", robots: { index: false, follow: false } };
export default async function IncidentsPage() {
  const env = await bindings();
  if (!(await currentStaff(env.DB))) redirect("/gestion/acceso");
  return <main className="service-shell max-w-3xl">
    <Link href="/gestion" className="text-action mb-3">Volver a comandas</Link>
    <header className="service-title"><h1>Incidencias</h1></header>
    <OpsAlertStrip detail initial={await readOpsPanel(env)} />
  </main>;
}
