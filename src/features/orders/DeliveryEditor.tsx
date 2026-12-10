"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { api, message } from "./client";
import { dayNames, timeLabel, type DeliverySettings } from "./delivery";

const endpoint = "/api/gestion/reparto";
function editor(settings: DeliverySettings) {
  return {
    zones: settings.zones.map((zone) => ({
      id: zone.id,
      name: zone.name,
      postcode: zone.postcode,
      streets: zone.streets.join("\n"),
      minimum: (zone.minimumCents / 100).toFixed(2),
      fee: (zone.feeCents / 100).toFixed(2),
    })),
    days: settings.days.map((day) => ({
      ...day,
      windows: day.windows.map((w) => ({
        start: timeLabel(w.start),
        cutoff: timeLabel(w.cutoff),
        end: timeLabel(w.end),
      })),
    })),
  };
}
const newWindow = () => ({ start: "", cutoff: "", end: "" });
function minute(text: string) {
  const [hour, min] = text.split(":").map(Number);
  return hour * 60 + min;
}
function cents(text: string) {
  const [euro, fraction = ""] = text.replace(",", ".").split(".");
  return Number(euro) * 100 + Number(fraction.padEnd(2, "0"));
}
export default function DeliveryEditor({ initial }: { initial: DeliverySettings }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(() => editor(initial));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const setZones = (zones: typeof draft.zones) => setDraft({ ...draft, zones });
  const setWindows = (index: number, windows: (typeof draft.days)[number]["windows"]) =>
    setDraft({ ...draft, days: draft.days.map((d, i) => (i === index ? { ...d, windows } : d)) });
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const settings = await api<DeliverySettings>(endpoint, "PUT", {
        version: saved.version,
        confirm,
        zones: draft.zones.map(({ id, name, postcode, streets, minimum, fee }) => ({
          id,
          name,
          postcode,
          streets: streets
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean),
          minimumCents: cents(minimum),
          feeCents: cents(fee),
        })),
        days: draft.days.map(({ weekday, windows }) => ({
          weekday,
          windows: windows.map((w) => ({
            start: minute(w.start),
            cutoff: minute(w.cutoff),
            end: minute(w.end),
          })),
        })),
      });
      setSaved(settings);
      setDraft(editor(settings));
      setConfirm(false);
      setConflict(false);
      setNotice("Reglas guardadas y aplicadas a los nuevos pedidos.");
    } catch (e) {
      setError(message(e));
      setConflict((e as { status?: number }).status === 409);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="service-shell max-w-4xl space-y-6">
      <header className="service-title space-y-2">
        <Link href="/gestion" className="text-action">
          Volver a comandas
        </Link>
        <h1>Reglas de reparto</h1>
        <p>
          {saved.confirmedAt
            ? "Condiciones confirmadas el " +
              new Intl.DateTimeFormat("es-ES", {
                timeZone: "Europe/Madrid",
                dateStyle: "long",
                timeStyle: "short",
              }).format(saved.confirmedAt) +
              "."
            : "Condiciones provisionales. El ensayo admite pedidos con estas reglas hasta que el titular confirme la cobertura y los horarios."}
        </p>
      </header>
      <form onSubmit={save} className="space-y-6">
        <fieldset disabled={busy} className="min-w-0 space-y-6">
          <section className="service-panel space-y-5">
            <h2>Zonas y tarifas</h2>
            <p>
              Indica un código postal por zona y una calle por línea. El mínimo se calcula sobre los
              productos.
            </p>
            {draft.zones.map((z, i) => {
              const edit = (field: "name" | "postcode" | "streets" | "minimum" | "fee", value: string) =>
                setZones(draft.zones.map((zone, j) => (i === j ? { ...zone, [field]: value } : zone)));
              return (
                <fieldset key={z.id} className="service-form rounded-lg border border-border p-3">
                  <legend>{z.name || "Nueva zona"}</legend>
                  <label>
                    Nombre de la zona
                    <input
                      required
                      minLength={2}
                      maxLength={80}
                      value={z.name}
                      onChange={(e) => edit("name", e.target.value)}
                    />
                  </label>
                  <label>
                    Código postal
                    <input
                      required
                      inputMode="numeric"
                      pattern="[0-9]{5}"
                      value={z.postcode}
                      onChange={(e) => edit("postcode", e.target.value)}
                    />
                  </label>
                  <label>
                    Calles cubiertas
                    <textarea
                      required
                      rows={3}
                      className="rounded border bg-background p-2"
                      value={z.streets}
                      onChange={(e) => edit("streets", e.target.value)}
                    />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {(["minimum", "fee"] as const).map((k) => (
                      <label key={k}>
                        {k === "minimum" ? "Pedido mínimo (€)" : "Portes (€)"}
                        <input
                          required
                          inputMode="decimal"
                          pattern="[0-9]{1,4}([.,][0-9]{1,2})?"
                          value={z[k]}
                          onChange={(e) => edit(k, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={draft.zones.length === 1}
                    className="text-action"
                    onClick={() => setZones(draft.zones.filter((zone) => zone.id !== z.id))}
                  >
                    Quitar zona
                  </button>
                </fieldset>
              );
            })}
            <button
              type="button"
              className="text-action"
              onClick={() =>
                setZones([
                  ...draft.zones,
                  {
                    id: crypto.randomUUID(),
                    name: "",
                    postcode: "",
                    streets: "",
                    minimum: "",
                    fee: "",
                  },
                ])
              }
            >
              Añadir zona
            </button>
          </section>
          <section className="service-panel space-y-4">
            <h2>Horario de reparto</h2>
            <p>
              Usa la hora de Madrid. A la hora de cierre de admisión dejamos de aceptar pedidos. Para turnos
              que cruzan medianoche, divide el horario entre ambos días usando 24:00 como fin del primero.
            </p>
            {draft.days.map((day, i) => (
              <fieldset key={day.weekday} className="space-y-3 rounded-lg border border-border p-3">
                <legend>{dayNames[day.weekday - 1]}</legend>
                {!day.windows.length && <p>Cerrado</p>}
                {day.windows.map((w, j) => (
                  <div key={j} className="service-form">
                    <div className="grid gap-2 sm:grid-cols-3">
                      {(["start", "cutoff", "end"] as const).map((k) => (
                        <label key={k}>
                          {{ start: "Inicio", cutoff: "Cierre de admisión", end: "Fin de reparto" }[k]}
                          <input
                            required
                            pattern="([01][0-9]|2[0-3]):[0-5][0-9]|24:00"
                            placeholder="HH:MM"
                            value={w[k]}
                            onChange={(e) =>
                              setWindows(
                                i,
                                day.windows.map((v, n) => (n === j ? { ...v, [k]: e.target.value } : v)),
                              )
                            }
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="text-action"
                      onClick={() =>
                        setWindows(
                          i,
                          day.windows.filter((_, n) => n !== j),
                        )
                      }
                    >
                      Quitar tramo
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="text-action"
                  onClick={() => setWindows(i, [...day.windows, newWindow()])}
                >
                  Añadir tramo
                </button>
              </fieldset>
            ))}
          </section>
          <section className="service-panel space-y-4">
            <label className="choice">
              <input
                type="checkbox"
                checked={confirm}
                required={saved.confirmedAt !== null}
                onChange={(e) => setConfirm(e.target.checked)}
              />
              <span>
                Confirmo con el titular las calles, los portes, los mínimos y los horarios indicados.
              </span>
            </label>
            <button className="solid-action" disabled={busy || conflict}>
              {busy
                ? "Guardando…"
                : confirm
                  ? "Guardar condiciones confirmadas"
                  : "Guardar reglas provisionales"}
            </button>
            {error && <p role="alert">{error}</p>}
            {conflict && (
              <button className="text-action" type="button" onClick={() => window.location.reload()}>
                Descartar mis cambios y cargar la versión actual
              </button>
            )}
            <p role="status">{notice}</p>
          </section>
        </fieldset>
      </form>
    </main>
  );
}
