"use client";
import { useEffect, useState } from "react";
import { api, message } from "./client";
export default function Login() {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <main className="service-shell">
      <section className="service-panel mx-auto max-w-md">
        <p className="editorial-kicker">DejaVu · Personal</p>
        <h1>Acceso al local</h1>
        <form
          method="post"
          action="/api/gestion/sesion"
          className="service-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setError("");
            const data = Object.fromEntries(new FormData(e.currentTarget));
            try {
              await api("/api/gestion/sesion", "POST", data);
              window.location.replace("/gestion");
            } catch (err) {
              setError(message(err));
              setBusy(false);
            }
          }}
        >
          <label>
            Usuario
            <input autoComplete="username" required name="username" />
          </label>
          <label>
            Contraseña
            <input autoComplete="current-password" required type="password" name="password" />
          </label>
          <button className="solid-action" disabled={!ready || busy}>
            Entrar
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      </section>
    </main>
  );
}
