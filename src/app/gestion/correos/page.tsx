import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { bindings } from "@/server/env";
import { currentStaff, requireStaff } from "@/server/session";
import { retryOrderEmails } from "@/server/order-email";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Correos de seguimiento | DejaVu Kebab",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

interface Preview {
  order_number: number;
  recipient: string;
  sender: string;
  subject: string;
  text_body: string;
  tracking_url: string;
}

async function retryPending() {
  "use server";
  const env = await bindings();
  await requireStaff(env.DB);
  await retryOrderEmails(env);
  revalidatePath("/gestion/correos");
}

export default async function MailboxPage() {
  const env = await bindings();
  if (!(await currentStaff(env.DB))) redirect("/gestion/acceso");
  const mode = env.ORDER_EMAIL_MODE === "resend" ? "resend" : "preview";
  const counts = await env.DB.prepare(
    "SELECT status, COUNT(*) AS count FROM order_email_outbox GROUP BY status",
  ).all<{ status: string; count: number }>();
  const summary = Object.fromEntries(counts.results.map((row) => [row.status, row.count]));
  const messages = mode === "preview"
    ? (await env.DB.prepare(
        `SELECT o.number AS order_number, m.recipient, m.sender, m.subject, m.text_body, m.tracking_url
         FROM order_email_outbox m JOIN orders o ON o.ref=m.order_ref
         WHERE m.mode='preview' AND m.status='captured' ORDER BY m.finished_at DESC, o.number DESC LIMIT 25`,
      ).all<Preview>()).results
    : [];

  return (
    <main className="service-shell max-w-3xl">
      <Link href="/gestion" className="text-action mb-3">Volver a comandas</Link>
      <header className="service-title">
        <p className="editorial-kicker">DejaVu · Panel del local</p>
        <h1>Correos de seguimiento</h1>
        {mode === "preview"
          ? <p>Bandeja de prueba. Los mensajes de los últimos 25 pedidos se pueden leer en este PC.</p>
          : <p>{summary.sent ?? 0} aceptados por el proveedor de correo.</p>}
      </header>
      {!!summary.pending && (
        <form action={retryPending} className="service-panel space-y-3">
          <p>Mensajes en cola ({summary.pending}). Puedes reintentar los que hayan terminado su plazo de espera.</p>
          <button type="submit" className="outline-action">Reintentar pendientes</button>
        </form>
      )}
      {!!summary.review && <p className="service-panel" role="status">Mensajes por revisar ({summary.review}). Consulta la entrega con el proveedor antes de volver a enviar.</p>}
      {mode === "preview" && (messages.length ? (
        <div className="space-y-3">
          {messages.map((m) => (
            <details key={m.order_number} className="service-panel">
              <summary className="cursor-pointer break-words font-semibold">{m.subject} · {m.recipient}</summary>
              <p className="mt-4 break-words text-sm">De {m.sender} para {m.recipient}</p>
              <div className="mt-3 whitespace-pre-line break-words border-t pt-3">
                {m.text_body.split(m.tracking_url).map((part, i) => <span key={i}>
                  {i > 0 && <a className="underline" href={m.tracking_url} aria-label="Seguir mi pedido">{m.tracking_url}</a>}{part}
                </span>)}
              </div>
            </details>
          ))}
        </div>
      ) : <p className="service-panel">Todavía no hay correos de prueba. Aparecerán cuando se confirme el pago de un pedido con correo electrónico.</p>)}
    </main>
  );
}
