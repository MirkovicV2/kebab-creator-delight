"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { OpsPanel } from "@/server/ops-panel";
import { incidentActions, incidentLabels } from "./incident-labels";
import { api } from "./client";

const date = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", dateStyle: "short", timeStyle: "short" });
const errors = {
  stripe_unconfigured: "Falta configurar Stripe Test.",
  stripe_forbidden: "Stripe ha denegado la consulta. Revisa los permisos de la clave de prueba.",
  stripe_unavailable: "La consulta a Stripe no se ha completado. Se volverá a intentar.",
  stripe_session_missing: "Hay sesiones de prueba que esta cuenta no puede consultar. Comprueba el sandbox de Stripe.",
};
const notified: Record<string, string> = {
  captured: "Aviso guardado en la vista previa", sent: "Aviso aceptado por el proveedor de correo",
  pending: "Aviso pendiente de envío", review: "Envío por revisar con el proveedor de correo",
};
export default function OpsAlertStrip({ detail = false, initial = null }: { detail?: boolean; initial?: OpsPanel | null }) {
  const [data, setData] = useState(initial);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
        const value = await api<OpsPanel>("/api/gestion/incidencias", "GET", undefined, signal);
        if (!controller.signal.aborted) { setData(value); setFailed(false); }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(read, 15000);
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  const stale = data && (!data.lastRunAt || Date.now() - data.lastRunAt > 180000);
  const health = failed ? "Sin conexión con las incidencias." : stale ? "Supervisión sin actualizar." :
    data?.error ? errors[data.error] : "";
  if (!detail) {
    if (!data?.openCount && !health) return null;
    return <aside className="notice" role="status"><Link className="font-bold underline" href="/gestion/incidencias">
      {data?.openCount ? `Incidencias abiertas (${data.openCount})` : "Revisar supervisión"}</Link> {health}</aside>;
  }
  return <div className="space-y-4">
    <section className="service-panel space-y-2" aria-label="Estado de supervisión">
      <p><strong>Última comprobación</strong> · {data?.lastRunAt ? date.format(data.lastRunAt) : "Pendiente del primer ciclo"}</p>
      {health && <p className="notice" role="status">{health}</p>}
      <p>{data?.channel === "resend" ? "Canal de respaldo por correo activado." :
        data?.channel === "unconfigured" ? "Falta configurar el buzón o el proveedor de avisos del responsable." :
        "Canal de respaldo en vista previa. Los avisos se guardan en este entorno."}</p>
    </section>
    <section aria-labelledby="open-issues"><h2 id="open-issues" className="mb-3 text-xl font-bold">
      {data?.openCount ? `Incidencias abiertas (${data.openCount})` : "Incidencias abiertas"}</h2>
      {data?.openCount === 0 && <p className="service-panel">Ninguna incidencia abierta.</p>}
      <ul className="space-y-3">{data?.open.map(issue => <li className="service-panel space-y-2" key={issue.id}>
        <strong>Pedido #{issue.orderNumber} · {incidentLabels[issue.kind]}</strong>
        <p>Detectada el {date.format(issue.openedAt)}</p><p>{incidentActions[issue.kind]}</p>
        <small>{notified[data.notifications[issue.id]] ?? "Aviso pendiente"}</small>
      </li>)}</ul>
      {data && data.openCount > data.open.length && <p>Se muestran las {data.open.length} incidencias más antiguas.</p>}
    </section>
  </div>;
}
